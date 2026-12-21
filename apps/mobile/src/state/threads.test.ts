import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { appAtomRegistry } from "./atom-registry";
import { pendingThreadCreationOutcomesAtom } from "./pending-thread-creation";
import { threadOutboxManager } from "./thread-outbox";
import type { QueuedThreadMessage } from "./thread-outbox-model";
import {
  environmentThreads,
  retainPrewarmedEnvironmentThreads,
  startOpeningEnvironmentThread,
} from "./threads";

const loads = vi.hoisted(() => [] as string[]);

vi.mock("../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../connection/catalog", () => ({ environmentCatalog: {} }));
vi.mock("./shell", () => ({ environmentShell: {} }));
vi.mock("@t3tools/client-runtime/state/threads", async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  const stateAtom = Atom.family((key: string) =>
    Atom.make(() => {
      loads.push(key);
      return null;
    }),
  );
  return {
    ...(await importOriginal<object>()),
    createThreadFamilyAtoms: () => ({}),
    createOlderSettledThreadAtoms: () => ({}),
    createThreadEnvironmentAtoms: () => ({}),
    createEnvironmentThreadDetailAtoms: () => ({}),
    createEnvironmentThreadShellAtoms: () => ({}),
    createEnvironmentThreadStateAtoms: () => ({
      stateAtom: (environmentId: string, threadId: string) =>
        stateAtom(`${environmentId}:${threadId}`),
    }),
  };
});

const environmentId = EnvironmentId.make("environment-1");
const threadId = ThreadId.make("thread-1");
const threadKey = `${environmentId}:${threadId}`;
const creation: QueuedThreadMessage = {
  environmentId,
  threadId,
  messageId: MessageId.make("message-1"),
  commandId: CommandId.make("command-1"),
  text: "Fix the flaky login test",
  attachments: [],
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.6-sol" },
  creation: {
    projectId: ProjectId.make("project-1"),
    workspaceMode: "local",
    branch: "main",
    worktreePath: null,
  },
  createdAt: "2026-08-24T12:00:00.000Z",
};

describe("startOpeningEnvironmentThread", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
    loads.length = 0;
    appAtomRegistry.set(threadOutboxManager.queuedMessagesByThreadKeyAtom, {});
    appAtomRegistry.set(pendingThreadCreationOutcomesAtom, {});
  });

  it("keeps eight subscriptions past the click hold, reuses overlap and releases evictions and the owner", () => {
    const release = Array.from({ length: 9 }, () => vi.fn());
    let n = 0;
    const mount = vi.spyOn(appAtomRegistry, "mount").mockImplementation(() => release[n++]!);
    try {
      const ids = Array.from({ length: 9 }, (_, i) => ThreadId.make(`recent-${i}`));
      const old = retainPrewarmedEnvironmentThreads(environmentId, ids);
      vi.advanceTimersByTime(10_000);
      expect(mount).toHaveBeenCalledTimes(8);
      for (const stop of release) expect(stop).not.toHaveBeenCalled();
      const current = retainPrewarmedEnvironmentThreads(environmentId, ids.slice(1));
      old();
      expect(mount).toHaveBeenCalledTimes(9);
      expect(release[0]).toHaveBeenCalledOnce();
      for (const stop of release.slice(1)) expect(stop).not.toHaveBeenCalled();
      current();
      current();
      for (const stop of release) expect(stop).toHaveBeenCalledOnce();
    } finally {
      mount.mockRestore();
    }
  });

  it("waits for a queued thread creation to be delivered before loading the thread", () => {
    appAtomRegistry.set(threadOutboxManager.queuedMessagesByThreadKeyAtom, {
      [threadKey]: [creation],
    });
    startOpeningEnvironmentThread(environmentId, threadId);
    expect(loads).toEqual([]);

    appAtomRegistry.set(threadOutboxManager.queuedMessagesByThreadKeyAtom, {});
    appAtomRegistry.set(pendingThreadCreationOutcomesAtom, {
      [threadKey]: { kind: "delivered", message: creation },
    });
    startOpeningEnvironmentThread(environmentId, threadId);
    expect(loads).toEqual([threadKey]);
  });

  it("shares an opening hold across press-in, selection and a quick return, scoped to the host", () => {
    const { creation: _creation, ...followUp } = creation;
    const otherThreadId = ThreadId.make("thread-2");
    const otherEnvironment = EnvironmentId.make("environment-2");
    using mount = vi.spyOn(appAtomRegistry, "mount");
    appAtomRegistry.set(threadOutboxManager.queuedMessagesByThreadKeyAtom, {
      [threadKey]: [followUp],
    });
    startOpeningEnvironmentThread(environmentId, threadId);
    startOpeningEnvironmentThread(environmentId, threadId);
    startOpeningEnvironmentThread(environmentId, otherThreadId);
    vi.advanceTimersByTime(2_000);
    startOpeningEnvironmentThread(environmentId, threadId);
    startOpeningEnvironmentThread(otherEnvironment, threadId);
    expect(loads).toEqual([
      threadKey,
      `${environmentId}:${otherThreadId}`,
      `${otherEnvironment}:${threadId}`,
    ]);
    expect(mount).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(2_500);
    const nodes = appAtomRegistry.getNodes();
    expect(nodes.has(environmentThreads.stateAtom(environmentId, otherThreadId))).toBe(false);
    expect(nodes.has(environmentThreads.stateAtom(environmentId, threadId))).toBe(true);
    vi.runAllTimers();
    expect(nodes.has(environmentThreads.stateAtom(environmentId, threadId))).toBe(false);
    expect(nodes.has(environmentThreads.stateAtom(otherEnvironment, threadId))).toBe(false);
  });
});
