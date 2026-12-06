import { ProviderThreadId, ProviderTurnId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { messageRevertCheckpoint } from "./threadCheckpoint";
function projection() {
  return {
    thread: {
      activeProviderThreadId: "provider-thread",
      modelSelection: { instanceId: "provider" },
    },
    runs: [
      { id: "run-1", ordinal: 1, status: "completed", activeAttemptId: "attempt-1" },
      { id: "run-2", ordinal: 2, status: "completed", activeAttemptId: "attempt-2" },
    ],
    attempts: [],
    providerThreads: [
      { id: "provider-thread", providerSessionId: "session", providerInstanceId: "provider" },
    ],
    providerSessions: [
      { id: "session", capabilities: { checkpointing: { providerCanRollbackConversation: true } } },
    ],
    providerTurns: [{ runAttemptId: "attempt-1", providerThreadId: "provider-thread" }],
    checkpointScopes: [{ id: "root" }, { id: "repository", repositoryPath: "/repo" }],
    checkpoints: [
      { id: "start", scopeId: "root", status: "ready", appRunOrdinal: null, ordinalWithinScope: 0 },
      { id: "after-1", scopeId: "root", status: "ready", appRunOrdinal: 1, ordinalWithinScope: 1 },
      {
        id: "repo",
        scopeId: "repository",
        status: "ready",
        appRunOrdinal: 1,
        ordinalWithinScope: 1,
      },
    ],
  } as unknown as NonNullable<Parameters<typeof messageRevertCheckpoint>[0]>;
}
describe("message checkpoint targets", () => {
  it("targets the preceding completed turn and excludes repository snapshots", () => {
    expect(messageRevertCheckpoint(projection(), "run-2", "turn_start")).toEqual({
      checkpointId: "after-1",
      scopeId: "root",
      turnCount: 1,
      canRestoreFiles: true,
    });
    expect(messageRevertCheckpoint(projection(), "run-1", "queued_turn")?.turnCount).toBe(0);
  });
  it("never offers rewind during work, across a provider switch or for a steer", () => {
    const working = projection();
    const runs = working.runs.map((run) =>
      run.id === "run-2" ? { ...run, status: "running" as const } : run,
    );
    expect(messageRevertCheckpoint({ ...working, runs }, "run-2", "turn_start")).toBeNull();
    const changed = { ...working, thread: { ...working.thread, activeProviderThreadId: null } };
    expect(messageRevertCheckpoint(changed, "run-2", "turn_start")).toBeNull();
    expect(messageRevertCheckpoint(working, "run-2", "steer")).toBeNull();
    expect(messageRevertCheckpoint(null, "run-2", "turn_start")).toBeNull();
  });
  it("keeps conversation-only rollback when file snapshots are missing", () => {
    const value = projection();
    const missing = {
      ...value,
      checkpoints: value.checkpoints.map((checkpoint) =>
        checkpoint.id === "after-1" ? { ...checkpoint, status: "missing" as const } : checkpoint,
      ),
    };
    expect(messageRevertCheckpoint(missing, "run-2", "turn_start")?.canRestoreFiles).toBe(false);
    expect(messageRevertCheckpoint({ ...missing, checkpoints: [] }, "run-2", "turn_start")).toEqual(
      { turnCount: 1, canRestoreFiles: false },
    );
  });
  it("requires provider conversation rollback capability", () => {
    const value = projection();
    expect(
      messageRevertCheckpoint({ ...value, providerSessions: [] }, "run-2", "turn_start"),
    ).toBeNull();
  });
});

it("uses the latest provider turn and supports attempt-linked imported history", () => {
  const value = projection();
  const original = value.providerTurns[0]!;
  const fallback = {
    ...value,
    attempts: [{ id: "attempt-1", providerTurnId: "turn-1" }] as unknown as typeof value.attempts,
    providerTurns: [
      { ...original, id: ProviderTurnId.make("turn-1"), runAttemptId: null },
    ] as typeof value.providerTurns,
  };
  expect(messageRevertCheckpoint(fallback, "run-2", "turn_start")?.turnCount).toBe(1);
  const switched = {
    ...value,
    providerTurns: [
      { ...original, ordinal: 1 },
      {
        ...original,
        ordinal: 2,
        providerThreadId: ProviderThreadId.make("another-provider-thread"),
      },
    ] as typeof value.providerTurns,
  };
  expect(messageRevertCheckpoint(switched, "run-2", "turn_start")).toBeNull();
});
