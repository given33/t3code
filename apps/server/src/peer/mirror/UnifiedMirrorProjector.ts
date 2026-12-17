import type {
  ExecutionEnvironmentDescriptor,
  OrchestrationV2PlanStep,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
  ResumableExecutionStep,
  ResumablePendingRequest,
  UnifiedMirrorProjectRecord,
  UnifiedMirrorThreadRecord,
  UnifiedMirrorTurnItemRecord,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

const iso = (value: DateTime.Utc | null) => (value === null ? null : DateTime.formatIso(value));
const limit = 64 * 1024;
const textOf = (value: unknown) =>
  typeof value === "string" ? value : (JSON.stringify(value) ?? "");
const toolBody = (input: unknown, output: unknown) => {
  const request = textOf(input);
  const result = textOf(output);
  return {
    ...(input === undefined ? {} : { input: request.slice(0, limit) }),
    ...(output === undefined
      ? {}
      : {
          output:
            result.length <= limit
              ? result
              : `${result.slice(0, limit / 2)}…${result.slice(1 - limit / 2)}`,
        }),
    ...(request.length > limit || result.length > limit ? { truncated: true } : {}),
  };
};

const planStep = (step: OrchestrationV2PlanStep): ResumableExecutionStep => ({
  title: step.text,
  status: step.status === "running" ? "in_progress" : step.status,
});

function itemDetails(item: OrchestrationV2TurnItem) {
  switch (item.type) {
    case "reasoning":
      return toolBody(undefined, item.text);
    case "command_execution":
      return {
        ...toolBody(item.input, item.output),
        ...(item.exitCode === undefined ? {} : { exitCode: item.exitCode }),
      };
    case "dynamic_tool":
      return { toolName: item.toolName, ...toolBody(item.input, item.output) };
    case "file_change":
      return {
        fileName: item.fileName,
        files: item.changes?.length ? item.changes.map((file) => file.path) : [item.fileName],
        ...(item.additions === undefined ? {} : { additions: item.additions }),
        ...(item.deletions === undefined ? {} : { deletions: item.deletions }),
        ...toolBody(
          undefined,
          item.diffStr ??
            (item.oldStr !== undefined || item.newStr !== undefined
              ? { before: item.oldStr, after: item.newStr }
              : item.changes),
        ),
      };
    case "checkpoint":
      return { files: item.files.map((file) => file.path), ...toolBody(undefined, item.files) };
    case "todo_list":
      return { steps: item.steps.map(planStep) };
    case "proposed_plan":
      return toolBody(undefined, item.markdown);
    case "user_input_request":
      return {
        requestId: item.requestId,
        ...toolBody(undefined, item.questions.map((question) => question.question).join("\n")),
      };
    case "approval_request":
      return {
        requestId: item.requestId,
        ...toolBody(undefined, item.prompt ?? item.reason ?? item.requestKind),
      };
    case "user_message":
    case "assistant_message":
      return { messageId: item.messageId };
    case "file_search":
      return toolBody(item.pattern, item.results);
    case "web_search":
      return toolBody(item.patterns, item.results);
    case "subagent":
      return toolBody(item.prompt, item.result ?? item.progress);
    case "error":
      return toolBody(undefined, item.failure.message);
    case "system_notice":
      return toolBody(undefined, item.message);
    default:
      return {};
  }
}

const projectItem = (item: OrchestrationV2TurnItem): UnifiedMirrorTurnItemRecord =>
  item.type === "system_notice" && item.importedItem
    ? item.importedItem
    : {
        id: item.id,
        runId: item.runId,
        parentItemId: item.parentItemId,
        type: item.type,
        ordinal: item.ordinal,
        status: item.status,
        title: item.title,
        startedAt: iso(item.startedAt),
        completedAt: iso(item.completedAt),
        updatedAt: DateTime.formatIso(item.updatedAt),
        ...itemDetails(item),
      };

const executionStep = (item: UnifiedMirrorTurnItemRecord): ResumableExecutionStep => ({
  title: (item.title ?? item.toolName ?? item.fileName ?? item.input ?? item.type).slice(0, 512),
  status:
    item.status === "completed" || item.status === "failed"
      ? item.status
      : item.status === "cancelled" || item.status === "interrupted"
        ? "stopped"
        : item.status === "running" || item.status === "waiting"
          ? "in_progress"
          : "pending",
});

export function projectUnifiedMirror(
  self: Pick<ExecutionEnvironmentDescriptor, "environmentId" | "label">,
  project: UnifiedMirrorProjectRecord,
  projection: OrchestrationV2ThreadProjection,
  sourceSequence: number,
  capturedAt: string,
  revision?: string | null,
): UnifiedMirrorThreadRecord {
  const { thread } = projection;
  const turnItems = projection.turnItems.map(projectItem);
  const summaries = new Map(
    turnItems.flatMap((item) =>
      item.requestId ? [[item.requestId, item.output ?? item.title] as const] : [],
    ),
  );
  const requests: ResumablePendingRequest[] = projection.runtimeRequests.flatMap((request) =>
    request.status !== "pending" ||
    request.kind === "auth_refresh" ||
    request.kind === "dynamic_tool_call"
      ? []
      : [
          {
            id: request.id,
            kind: request.kind === "user_input" ? "user_input" : "approval",
            summary: (summaries.get(request.id) ?? request.kind).slice(0, 2048),
            createdAt: DateTime.formatIso(request.createdAt),
          },
        ],
  );
  const previous = thread.resumableExecutionState;
  const pendingApprovals = [
    ...(previous?.pendingApprovals ?? []),
    ...requests.filter((request) => request.kind === "approval"),
  ];
  const pendingUserInputs = [
    ...(previous?.pendingUserInputs ?? []),
    ...requests.filter((request) => request.kind === "user_input"),
  ];
  const plan = projection.plans.findLast(
    (artifact) => artifact.kind === "todo_list" && artifact.status !== "superseded",
  );
  const steps =
    plan?.kind === "todo_list" && plan.steps.length
      ? plan.steps.map(planStep)
      : (turnItems.findLast((item) => item.steps)?.steps ?? []);
  const actions = turnItems.filter((item) =>
    ["command_execution", "file_change", "dynamic_tool", "subagent"].includes(item.type),
  );
  const commands = projection.turnItems.filter((item) => item.type === "command_execution");
  const command =
    commands.findLast(
      (item) => item.type === "command_execution" && ["running", "waiting"].includes(item.status),
    ) ?? commands.at(-1);
  const modifiedFiles = new Set(
    turnItems.flatMap((item) => (item.status === "completed" ? (item.files ?? []) : [])),
  );
  const checkpoint = projection.checkpoints.findLast(
    (entry) => entry.status === "ready" && !entry.conversationOnly,
  );
  for (const file of checkpoint?.files ?? []) modifiedFiles.add(file.path);
  for (const file of previous?.modifiedFiles ?? []) modifiedFiles.add(file);
  const handoff = thread.handoff?.state === "departed" ? thread.handoff : undefined;
  const history = thread.handoffHistory ?? [];
  const append = handoff && history.at(-1)?.handoffId !== handoff.handoffId;
  const updatedAt = DateTime.formatIso(projection.updatedAt);
  return {
    canonicalThreadId:
      thread.canonicalThreadId ??
      `${encodeURIComponent(self.environmentId)}/${encodeURIComponent(thread.id)}`,
    sourceEnvironmentId: self.environmentId,
    sourceEnvironmentLabel: self.label,
    sourceThreadId: thread.id,
    ownerEnvironmentId: handoff?.environmentId ?? self.environmentId,
    ownershipEpoch: (thread.ownershipEpoch ?? 0) + (append ? 1 : 0),
    project,
    title: thread.title,
    status: projection.runs.at(-1)?.status ?? "idle",
    branch: thread.branch,
    worktreePath: thread.worktreePath,
    sourceSequence,
    messages: projection.messages.map((message) => ({
      id: message.id,
      runId: message.runId,
      role: message.role,
      text: message.text,
      streaming: message.streaming,
      attachments: message.attachments.map(({ id, type, name, mimeType, sizeBytes }) => ({
        id,
        type,
        name,
        mimeType,
        sizeBytes,
      })),
      createdAt: DateTime.formatIso(message.createdAt),
      updatedAt: DateTime.formatIso(message.updatedAt),
    })),
    turnItems,
    pendingApprovals,
    executionState:
      handoff && previous
        ? previous
        : {
            completedSteps: [...steps, ...actions.map(executionStep)],
            modifiedFiles: [...modifiedFiles],
            activeCommandStatus: !command
              ? (previous?.activeCommandStatus ?? "idle")
              : command.status === "completed"
                ? "completed"
                : "unknown",
            activeCommandSummary: command
              ? textOf(command.input ?? command.title ?? command.status).slice(0, 1024)
              : (previous?.activeCommandSummary ?? null),
            pendingApprovals,
            pendingUserInputs,
            nextStep:
              requests[0]?.summary ??
              steps.find((step) => step.status === "in_progress")?.title ??
              steps.find((step) => step.status === "pending")?.title ??
              previous?.nextStep ??
              null,
            workspaceSyncRevision: revision === undefined ? (checkpoint?.ref ?? null) : revision,
            capturedAt,
          },
    handoffHistory: append
      ? [
          ...history,
          {
            handoffId: handoff.handoffId,
            fromThreadId: thread.id,
            fromLabel: self.label,
            toLabel: handoff.label,
            toThreadId: handoff.threadId,
            fromEnvironmentId: self.environmentId,
            toEnvironmentId: handoff.environmentId,
            threadId: handoff.threadId,
            transferredAt: updatedAt,
          },
        ]
      : history,
    archivedAt: iso(thread.archivedAt),
    deletedAt: iso(thread.deletedAt),
    updatedAt,
    mirroredAt: capturedAt,
  };
}
