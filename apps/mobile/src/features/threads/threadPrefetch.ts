import {
  isProviderNativeSubagentThread,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import {
  enabledEnvironmentIds,
  type EnvironmentCatalogState,
} from "@t3tools/client-runtime/state/connections";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentShellStatus } from "@t3tools/client-runtime/state/shell";
import {
  effectiveSnoozed,
  hasUnseenRunFailure,
} from "@t3tools/client-runtime/state/thread-settled";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { createContext } from "react";

export const ThreadPrefetchContext = createContext(false);
const WARM_TTL = 240_000;
const RUNNING_INTERVAL = 45_000;
const CONCURRENCY = 2;
type Network = { readonly type?: string; readonly isConnected?: boolean };
type Candidate = {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly priority: number;
  readonly updated: number;
  readonly running: boolean;
  readonly fingerprint: string;
};
type History = { readonly fingerprint: string; readonly time: number };

export function liveEnvironmentIdsKey(
  catalog: EnvironmentCatalogState,
  status: (id: EnvironmentId) => EnvironmentShellStatus,
) {
  return Array.from(enabledEnvironmentIds(catalog))
    .filter((id) => status(id) === "live")
    .sort()
    .join(",");
}

export function prefetchBudget(network: Network) {
  if (network.isConnected === false || network.type === "NONE") return 0;
  return network.type === "WIFI" || network.type === "ETHERNET" ? 8 : 4;
}

export function selectThreadsToPrefetch(
  threads: readonly EnvironmentThreadShell[],
  budget: number,
  now: number,
  history: ReadonlyMap<string, History>,
) {
  if (budget <= 0) return [];
  const options = { now: new Date(now).toISOString() };
  const ranked: Candidate[] = [];
  for (const thread of threads) {
    if (thread.archivedAt !== null || isProviderNativeSubagentThread(thread.source)) continue;
    const running = threadRuntimeIsActive(thread.runtime);
    if (!running && (thread.settledOverride === "settled" || effectiveSnoozed(thread, options)))
      continue;
    const priority =
      thread.hasPendingApprovals ||
      thread.hasPendingUserInput ||
      thread.pendingSubagentRequest != null
        ? 0
        : running
          ? 2
          : hasUnseenRunFailure(thread) || hasUnseenCompletion(thread)
            ? 1
            : 3;
    const updated =
      Date.parse((priority === 1 ? thread.latestRun?.completedAt : null) ?? thread.updatedAt) || 0;
    const key = threadKey({ environmentId: thread.environmentId, threadId: thread.id });
    const fingerprint = [
      thread.updatedAt,
      thread.latestRun?.runId,
      thread.latestRun?.status,
      thread.latestRun?.completedAt,
      thread.hasPendingApprovals,
      thread.hasPendingUserInput,
      thread.pendingSubagentRequest,
      thread.runtime?.status,
    ].join("|");
    const candidate = {
      key,
      environmentId: thread.environmentId,
      threadId: thread.id,
      priority,
      updated,
      running,
      fingerprint,
    };
    const index = ranked.findIndex(
      (other) =>
        priority < other.priority ||
        (priority === other.priority &&
          (updated > other.updated || (updated === other.updated && key < other.key))),
    );
    if (index >= 0) ranked.splice(index, 0, candidate);
    else if (ranked.length < budget) ranked.push(candidate);
    if (ranked.length > budget) ranked.pop();
  }
  return ranked.filter(({ key, fingerprint, running }) => {
    const previous = history.get(key);
    if (!previous) return true;
    const age = now - previous.time;
    return running
      ? age >= RUNNING_INTERVAL
      : previous.fingerprint !== fingerprint || age >= WARM_TTL;
  });
}

export function installThreadPrefetch(input: {
  readonly active: boolean;
  readonly threads: () => readonly EnvironmentThreadShell[];
  readonly subscribe: (schedule: () => void) => () => void;
  readonly warm: (candidate: Candidate, done: () => void) => () => void;
  readonly onNetwork: (update: (network: Network) => void) => () => void;
  readonly onActivity: (update: (active: boolean) => void, lowMemory: () => void) => () => void;
}) {
  let active = input.active;
  let budget = 0;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let scheduledAt: number | undefined;
  const history = new Map<string, History>();
  const running = new Map<string, () => void>();
  let queue: Candidate[] = [];
  const cancel = () => {
    clearTimeout(timer);
    scheduledAt = undefined;
    queue = [];
    for (const release of running.values()) release();
    running.clear();
  };
  const drain = () => {
    while (active && !disposed && budget > 0 && running.size < CONCURRENCY && queue.length) {
      const next = queue.shift()!;
      if (running.has(next.key)) continue;
      let finished = false;
      let release: (() => void) | undefined;
      const finish = (record: boolean) => {
        if (finished) return;
        finished = true;
        clearTimeout(timeout);
        running.delete(next.key);
        release?.();
        if (record) {
          history.set(next.key, { fingerprint: next.fingerprint, time: Date.now() });
          queueMicrotask(drain);
        }
      };
      const timeout = setTimeout(() => finish(true), 8_000);
      running.set(next.key, () => finish(false));
      try {
        release = input.warm(next, () => finish(true));
      } catch {
        finish(true);
        continue;
      }
      if (finished) release();
    }
  };
  const schedule = () => {
    if (!active || !budget || disposed) return;
    const now = Date.now();
    scheduledAt ??= now;
    clearTimeout(timer);
    timer = setTimeout(
      () => {
        scheduledAt = undefined;
        const time = Date.now();
        for (const [key, entry] of history) if (time - entry.time >= WARM_TTL) history.delete(key);
        const candidates = selectThreadsToPrefetch(input.threads(), budget, time, history);
        for (const [key, abort] of running)
          if (!candidates.some((candidate) => candidate.key === key)) abort();
        queue = candidates.filter((candidate) => !running.has(candidate.key));
        drain();
      },
      Math.max(0, Math.min(1_200, scheduledAt + 5_000 - now)),
    );
  };
  const unsubscribe = input.subscribe(schedule);
  const stopActivity = input.onActivity(
    (foreground) => {
      active = foreground;
      if (active) schedule();
      else cancel();
    },
    () => {
      cancel();
      history.clear();
    },
  );
  const stopNetwork = input.onNetwork((network) => {
    const nextBudget = prefetchBudget(network);
    if (nextBudget < budget) queue = [];
    budget = nextBudget;
    if (!budget) cancel();
    else schedule();
  });
  return () => {
    disposed = true;
    cancel();
    unsubscribe();
    stopActivity();
    stopNetwork();
    history.clear();
  };
}
