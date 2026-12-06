import type { ThreadStructure } from "@t3tools/client-runtime/state/models";

type Projection = Pick<
  ThreadStructure,
  | "thread"
  | "runs"
  | "attempts"
  | "providerThreads"
  | "providerSessions"
  | "providerTurns"
  | "checkpoints"
  | "checkpointScopes"
>;
export function messageRevertCheckpoint(
  projection: Projection | null,
  runId: string | null | undefined,
  intent: string | null | undefined,
) {
  if (!projection || !runId || (intent !== "turn_start" && intent !== "queued_turn")) return null;
  const provider = projection.providerThreads.find(
    (candidate) => candidate.id === projection.thread.activeProviderThreadId,
  );
  const session = projection.providerSessions.find(
    (candidate) => candidate.id === provider?.providerSessionId,
  );
  if (
    !provider ||
    !session?.capabilities.checkpointing.providerCanRollbackConversation ||
    provider.providerInstanceId !== projection.thread.modelSelection.instanceId
  )
    return null;
  if (
    projection.runs.some((run) =>
      ["preparing", "starting", "running", "waiting"].includes(run.status),
    )
  )
    return null;
  const run = projection.runs.find((candidate) => candidate.id === runId);
  if (!run || run.status === "queued") return null;
  const previous = projection.runs
    .filter((candidate) => candidate.ordinal < run.ordinal)
    .sort((a, b) => b.ordinal - a.ordinal)[0];
  if (previous) {
    const attempt = projection.attempts.find(
      (candidate) => candidate.id === previous.activeAttemptId,
    );
    const providerTurn =
      projection.providerTurns
        .filter(
          (turn) => turn.runAttemptId !== null && turn.runAttemptId === previous.activeAttemptId,
        )
        .sort((a, b) => b.ordinal - a.ordinal)[0] ??
      projection.providerTurns.find((turn) => turn.id === attempt?.providerTurnId);
    if (providerTurn?.providerThreadId !== provider.id) return null;
  }
  const repositoryScopes = new Set(
    projection.checkpointScopes
      .filter((scope) => scope.repositoryPath !== undefined)
      .map((scope) => scope.id),
  );
  const turnCount = previous?.ordinal ?? 0;
  const checkpoint = projection.checkpoints.findLast(
    (candidate) =>
      !repositoryScopes.has(candidate.scopeId) &&
      candidate.status !== "stale" &&
      (turnCount === 0
        ? candidate.ordinalWithinScope === 0 && candidate.appRunOrdinal === null
        : candidate.appRunOrdinal === turnCount),
  );
  // Conversation rollback remains available without a file snapshot, as on Web.
  return {
    ...(checkpoint ? { checkpointId: checkpoint.id, scopeId: checkpoint.scopeId } : {}),
    turnCount,
    canRestoreFiles: checkpoint?.status === "ready",
  };
}
