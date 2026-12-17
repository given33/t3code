import type {
  ThreadStructure,
  ThreadStructureTurnItem,
} from "@t3tools/client-runtime/state/models";
import {
  runOutcomeText,
  THREAD_STATUS_TEXT,
} from "@t3tools/client-runtime/state/thread-activity-announcement";
import {
  isListedThreadLineage,
  orchestrationV2RunWorkStartedAt,
  type EnvironmentId,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadShell,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import { splitsSurrogatePair } from "@t3tools/shared/assistantCitations";
import { formatModelSlugName } from "@t3tools/shared/model";
import * as DateTime from "effect/DateTime";
import { msg, type M } from "gt-react-native";
import { Component, createContext, use, useEffect } from "react";
import { getMagpieSessionTransport } from "../../connection/magpieSession";
import type { MagpieOmniBridge } from "../../native/magpieBridge";
import { useMagpieEmbed, type MagpieEmbedConfig } from "./MagpieEmbedContext";

type TaskActivity = Parameters<NonNullable<MagpieOmniBridge["updateTaskActivity"]>>[0];

function shortText(text: string, limit: number) {
  return text.slice(0, splitsSurrogatePair(text, limit) ? limit - 1 : limit).trimEnd();
}

const sensitive =
  /(?:\b(?:account|password|passwd|token|secret|bearer|api[-_ ]?key|sk-|ghp_|github_pat_|ssh-|[\w-]{32,}|\d{7,})|账号|帐号|口令|密码|密钥|令牌)/iu;

function taskTitle({ thread, messages, turnItems }: ThreadStructure) {
  const title = thread.title.trim();
  const prefix = title.replace(/(?:\.{3}|…)$/u, "").trimEnd();
  const matchesTitle = (text: string) => text.trimStart().replace(/\s+/gu, " ").startsWith(prefix);
  if (
    !prefix ||
    !/^[\p{L}\p{M}\p{N} ,，。！？、()（）…–—-]+$/u.test(title) ||
    sensitive.test(title) ||
    /(?:^| )(?:git|npm|pnpm|yarn|bash|sh|sudo|curl|node|python\d*|pwsh|powershell|cmd|docker|rm|ls|cat|echo|--\w+) /i.test(
      title,
    ) ||
    messages.some((message) => message.role === "user" && matchesTitle(message.text)) ||
    turnItems.some((item) =>
      item.type === "user_message"
        ? matchesTitle(item.text)
        : item.type === "command_execution" && matchesTitle(item.input),
    )
  ) {
    return "T3 Code";
  }
  return shortText(title, 80);
}

function taskModel(model: string) {
  const slug = model.trim().split("/").at(-1);
  if (!slug || !/^(?:[\w.-]+\/)?[\w][\w. -]*$/.test(model) || sensitive.test(slug)) return "";
  return shortText(formatModelSlugName(slug), 48);
}

function workingStage(
  run: OrchestrationV2Run,
  item: ThreadStructureTurnItem | undefined,
  resolve: M,
) {
  if (run.status === "starting" || run.status === "preparing") {
    return resolve(msg({ context: "a provider is launching" })`Starting`);
  }
  switch (item?.type) {
    case "command_execution":
      return resolve(msg("Running command"));
    case "reasoning":
      return resolve(msg("Thinking"));
    case "file_search":
    case "web_search":
      return resolve(msg("Searching…"));
    case "compaction":
      return resolve(msg("Compacting…"));
    default:
      return resolve(THREAD_STATUS_TEXT.working);
  }
}

function projectRun(
  projection: ThreadStructure,
  run: OrchestrationV2Run,
  waiting: boolean,
  resolve: M,
): Pick<
  TaskActivity,
  "title" | "model" | "startedAtMs" | "endedAtMs" | "completed" | "total" | "phase" | "detail"
> & { knownSteps: boolean } {
  const outcome = runOutcomeText(run.status, resolve);
  const phase =
    run.status === "completed"
      ? "completed"
      : run.status === "interrupted" || run.status === "cancelled"
        ? "cancelled"
        : outcome !== null
          ? "failed"
          : run.status === "waiting" || waiting
            ? "waiting"
            : "running";
  let tools = 0;
  let working: ThreadStructureTurnItem | undefined;
  let todo: Extract<ThreadStructureTurnItem, { type: "todo_list" }> | undefined;
  for (const item of projection.turnItems) {
    if (item.runId !== run.id || item.threadId !== run.threadId) continue;
    if (item.type === "todo_list") todo = item;
    if (item.status === "running") working = item;
    if (
      item.type === "command_execution" ||
      item.type === "dynamic_tool" ||
      item.type === "file_change" ||
      item.type === "file_search" ||
      item.type === "web_search"
    )
      tools++;
  }
  const plan = projection.plans.findLast(
    (entry) =>
      entry.threadId === run.threadId && entry.runId === run.id && entry.kind === "todo_list",
  );
  const matchingTodo =
    plan && todo?.planId !== plan.id
      ? projection.turnItems.findLast(
          (item) =>
            item.threadId === run.threadId &&
            item.runId === run.id &&
            item.type === "todo_list" &&
            item.planId === plan.id,
        )
      : todo;
  const steps =
    plan?.kind !== "todo_list"
      ? todo?.steps
      : plan.status === "superseded"
        ? []
        : plan.detailInTurnItem && matchingTodo?.type === "todo_list"
          ? matchingTodo.steps
          : plan.steps.length || !plan.detailInTurnItem
            ? plan.steps
            : undefined;
  const agents = projection.subagents.filter(
    (agent) => agent.threadId === run.threadId && agent.runId === run.id,
  ).length;
  const stage =
    outcome ??
    (phase === "waiting"
      ? resolve(msg({ context: "thread status" })`Waiting`)
      : workingStage(run, working, resolve));
  const parts = [stage];
  if (tools > 0)
    parts.push(`${resolve(msg({ context: "noun, an agent tool call" })`Tool`)} ${tools}`);
  if (agents > 0) parts.push(`${resolve(msg("Agents"))} ${agents}`);
  return {
    phase,
    title: taskTitle(projection),
    model: taskModel(run.modelSelection.model),
    startedAtMs: DateTime.toEpochMillis(orchestrationV2RunWorkStartedAt(run)),
    ...(outcome && run.completedAt ? { endedAtMs: DateTime.toEpochMillis(run.completedAt) } : {}),
    detail: shortText(parts.join(" · "), 64),
    completed: steps?.filter((step) => step.status === "completed").length ?? 0,
    total: steps?.length ?? 0,
    knownSteps: steps !== undefined,
  };
}

interface TaskObservation {
  readonly runId: RunId;
  readonly ordinal: number;
  readonly settled: boolean;
  readonly input: TaskActivity;
  readonly sentAt: number;
  signature: string | null;
}

interface TaskActivityProps {
  readonly environmentId: string;
  readonly shell: OrchestrationV2ThreadShell;
  readonly projection: ThreadStructure | null;
  readonly runId: RunId | null;
  readonly syncLost?: boolean;
}

interface ActivityTransport {
  readonly directOnly: boolean;
  isActive(): boolean;
  getHostState(): Pick<TaskActivity, "hostId" | "generation" | "environmentId">;
}

export function createMagpieTaskActivityPublisher(now = Date.now) {
  let observed: TaskObservation | null = null;
  return (
    { environmentId, shell, projection, runId, syncLost }: TaskActivityProps,
    embed: MagpieEmbedConfig,
    transport: ActivityTransport,
    bridge: Pick<MagpieOmniBridge, "updateTaskActivity"> | null,
    resolve: M,
  ) => {
    if (
      !bridge?.updateTaskActivity ||
      !transport.isActive() ||
      transport.directOnly ||
      embed.embeddedMode !== "magpie-omni" ||
      embed.environmentId !== environmentId ||
      shell.archivedAt ||
      shell.deletedAt ||
      shell.delegatedFrom ||
      !isListedThreadLineage(shell.lineage)
    )
      return;
    const host = transport.getHostState();
    if (
      host.hostId !== embed.hostId ||
      host.generation !== embed.generation ||
      host.environmentId !== environmentId
    )
      return;
    if (
      observed &&
      (observed.input.hostId !== host.hostId ||
        observed.input.environmentId !== environmentId ||
        observed.input.generation !== host.generation ||
        observed.input.threadId !== shell.id)
    )
      observed = null;
    if (!projection) {
      if (syncLost && observed && !observed.settled && observed.signature !== null) {
        observed.signature = null;
        void bridge.updateTaskActivity({ ...observed.input, syncLost: true }).catch(() => {});
      }
      return;
    }
    if (
      shell.id !== projection.thread.id ||
      projection.thread.archivedAt ||
      projection.thread.deletedAt ||
      projection.thread.delegatedFrom ||
      !isListedThreadLineage(projection.thread.lineage)
    )
      return;
    const publish = (run: OrchestrationV2Run) => {
      const previous = observed;
      if (
        run.threadId !== shell.id ||
        run.status === "queued" ||
        run.status === "rolled_back" ||
        (previous && run.ordinal < previous.ordinal)
      )
        return;
      const settled = runOutcomeText(run.status) !== null;
      if (settled && previous?.runId !== run.id) return;
      if (!settled && shell.activeRunId !== null && shell.activeRunId !== run.id) return;
      if (previous?.runId === run.id && previous.settled && (!settled || previous.signature))
        return;
      const request = shell.pendingRuntimeRequest;
      const { knownSteps, ...state } = projectRun(
        projection,
        run,
        request !== null && request.blocking !== false,
        resolve,
      );
      const input: TaskActivity = {
        hostId: host.hostId,
        generation: host.generation,
        environmentId,
        threadId: shell.id,
        runId: run.id,
        ...state,
        ...(!knownSteps && previous?.runId === run.id
          ? { completed: previous.input.completed, total: previous.input.total }
          : {}),
      };
      const signature = JSON.stringify(input);
      const sentAt = now();
      if (previous?.signature === signature && sentAt - previous.sentAt < 90_000) return;
      const next: TaskObservation = {
        runId: run.id,
        ordinal: run.ordinal,
        settled,
        signature,
        input,
        sentAt,
      };
      observed = next;
      void bridge.updateTaskActivity?.(input).catch(() => {
        next.signature = null;
      });
    };
    const previous = observed;
    if (previous && !previous.settled && previous.runId !== runId) {
      const prior = projection.runs.findLast((run) => run.id === previous.runId);
      if (prior && runOutcomeText(prior.status) !== null) publish(prior);
    }
    const current = projection.runs.findLast((run) => run.id === runId);
    if (current) publish(current);
  };
}

export interface TaskTarget {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly runId: RunId;
}

export interface TaskMonitorProps {
  target: TaskTarget;
  finish: (target: TaskTarget) => void;
}

export class TaskActivitySubscription extends Component<
  TaskMonitorProps & {
    shell: OrchestrationV2ThreadShell;
    projection: ThreadStructure | null;
    syncLost: boolean;
    foreground: boolean;
    embed: MagpieEmbedConfig;
    resolve: M;
    getTransport: () => ActivityTransport | null;
    bridge: Pick<MagpieOmniBridge, "updateTaskActivity"> | null;
  }
> {
  private readonly publish = createMagpieTaskActivityPublisher();
  private timer: ReturnType<typeof setInterval> | undefined;

  private sync() {
    const {
      target,
      shell,
      projection,
      embed,
      resolve,
      getTransport,
      bridge,
      syncLost,
      foreground,
      finish,
    } = this.props;
    const transport = getTransport();
    if (!transport) return;
    const send = () => {
      if (transport === getTransport()) {
        this.publish({ ...target, shell, projection, syncLost }, embed, transport, bridge, resolve);
      }
    };
    send();
    const run = projection?.runs.findLast((entry) => entry.id === target.runId);
    if (
      shell.archivedAt ||
      shell.deletedAt ||
      (run && (runOutcomeText(run.status) || run.status === "rolled_back"))
    ) {
      finish(target);
    } else if (foreground && projection) {
      this.timer = setInterval(send, 45_000);
    }
  }

  override componentDidMount() {
    this.sync();
  }

  override componentDidUpdate() {
    clearInterval(this.timer);
    this.sync();
  }

  override componentWillUnmount() {
    clearInterval(this.timer);
  }

  override render() {
    return null;
  }
}

export const MagpieTaskSelection = createContext<((target: TaskTarget) => void) | null>(null);

export function MagpieTaskActivity({
  environmentId,
  shell,
  projection,
  runId,
  getTransport = getMagpieSessionTransport,
}: TaskActivityProps & { getTransport?: () => ActivityTransport | null }) {
  const embed = useMagpieEmbed();
  const select = use(MagpieTaskSelection);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Sync the focused thread's committed run with the native lock-screen activity.
  useEffect(() => {
    const transport = getTransport();
    if (!select || !runId || !projection || !transport?.isActive() || transport.directOnly) return;
    const host = transport.getHostState();
    const run = projection.runs.findLast((entry) => entry.id === runId);
    if (
      !run ||
      run.status === "queued" ||
      run.status === "rolled_back" ||
      runOutcomeText(run.status) ||
      host.hostId !== embed.hostId ||
      host.generation !== embed.generation ||
      host.environmentId !== environmentId ||
      shell.id !== run.threadId ||
      shell.id !== projection.thread.id ||
      shell.deletedAt ||
      shell.archivedAt ||
      shell.delegatedFrom ||
      !isListedThreadLineage(shell.lineage) ||
      !isListedThreadLineage(projection.thread.lineage) ||
      (shell.activeRunId && shell.activeRunId !== runId)
    )
      return;
    select({ environmentId: host.environmentId as EnvironmentId, threadId: shell.id, runId });
  }, [embed, environmentId, shell, projection, runId, select, getTransport]);
  return null;
}
