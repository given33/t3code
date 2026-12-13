import { useEffect, useMemo, useRef } from "react";
import * as DateTime from "effect/DateTime";
import { type EnvironmentId, type OrchestrationV2Subagent, ThreadId } from "@t3tools/contracts";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreads } from "../../state/threads";

type PrewarmSubagent = Pick<OrchestrationV2Subagent, "childThreadId" | "status" | "updatedAt"> &
  Partial<Pick<OrchestrationV2Subagent, "workflow">>;

export function usePrewarmThreadSubagents(props: {
  readonly environmentId: EnvironmentId | null;
  readonly parentThreadId: ThreadId | null;
  readonly subagents: ReadonlyArray<PrewarmSubagent>;
  readonly enabled: boolean;
  readonly deferMs?: number;
}) {
  const { environmentId, parentThreadId, subagents, enabled, deferMs = 200 } = props;
  const targets = useMemo(() => {
    if (!enabled || environmentId === null || parentThreadId === null) return "[]";
    const recent: { id: ThreadId; active: boolean; updated: number }[] = [];
    const consider = (id: ThreadId | null | undefined, status: string, updated: number) => {
      if (!id || id === parentThreadId) return;
      const active = status === "running" || status === "pending" || status === "waiting";
      const position = recent.findIndex((other) =>
        other.active === active ? updated > other.updated : active,
      );
      const duplicate = recent.findIndex((other) => other.id === id);
      if (duplicate !== -1) {
        if (position === -1 || position > duplicate) return;
        recent.splice(duplicate, 1);
      }
      recent.splice(position === -1 ? recent.length : position, 0, { id, active, updated });
      if (recent.length > 3) recent.pop();
    };
    for (const agent of subagents) {
      const updated = DateTime.toEpochMillis(agent.updatedAt);
      consider(agent.childThreadId, agent.status, updated);
      for (const member of agent.workflow?.agents ?? []) {
        consider(member.childThreadId, member.state, updated);
      }
    }
    return JSON.stringify(recent.map((agent) => agent.id));
  }, [enabled, environmentId, parentThreadId, subagents]);
  const parentKey = JSON.stringify([environmentId, parentThreadId]);
  const mounted = useRef({ parentKey: "", holds: new Map<string, () => void>() });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release every atom subscription owned by this mounted parent on exit
  useEffect(() => {
    const holds = mounted.current.holds;
    return () => {
      for (const release of holds.values()) release();
      holds.clear();
    };
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconcile bounded warm subscriptions without restarting unchanged atoms on streamed updates
  useEffect(() => {
    const current = mounted.current;
    const holds = current.holds;
    if (current.parentKey !== parentKey) {
      for (const release of holds.values()) release();
      holds.clear();
      current.parentKey = parentKey;
    }
    const wanted = new Set(JSON.parse(targets) as string[]);
    for (const [id, release] of holds) {
      if (!wanted.has(id)) {
        release();
        holds.delete(id);
      }
    }
    if (environmentId === null) return;
    const pending = [...wanted].filter((id) => !holds.has(id));
    const timers = pending.map((id, position) =>
      setTimeout(
        () => {
          holds.set(
            id,
            appAtomRegistry.mount(environmentThreads.stateAtom(environmentId, ThreadId.make(id))),
          );
        },
        deferMs + position * 120,
      ),
    );
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [deferMs, environmentId, parentKey, targets]);
}
