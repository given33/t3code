import {
  dedupeMirroredCatalogEntries,
  projectMirroredThreadToProjection,
} from "@t3tools/client-runtime/linked-thread";
import { buildThreadFeed } from "@t3tools/client-runtime/work-log/thread-feed";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
  isThreadMoveMessage,
  threadMoveMessageId,
  type UnifiedMirrorThreadRecord,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { act, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { makeThreadShellFixture } from "../../test-fixtures";
import { linkedThreadRouteParams } from "./linkedThreadRoute";

export const mirrorHarness = {
  catalog: vi.fn(),
  mirror: vi.fn(),
  item: vi.fn(),
  stream: vi.fn(),
  shell: vi.fn(),
  connect: vi.fn(),
  dispatch: vi.fn(),
  drawer: vi.fn(),
  warm: vi.fn(),
  start: vi.fn(async () => ({ _tag: "Success" })),
  host: (environmentId: string) => ({
    environmentId,
    label: "Cloud",
    connection: { phase: environmentId === "desktop" ? "offline" : "connected" },
    serverConfig: {
      environment: {
        platform: { machine: "server" },
        capabilities: { peerLinks: true, linkUnifiedMirror: environmentId !== "legacy" },
      },
    },
  }),
};

const desktop = EnvironmentId.make("desktop");
const cloud = EnvironmentId.make("cloud");
const laptop = EnvironmentId.make("laptop");
const threadId = ThreadId.make("original");
const target = {
  viaEnvironmentId: cloud,
  environmentId: desktop,
  threadId,
  label: "Windows",
  title: "Review",
};
const at = "2026-01-01T00:00:00.000Z";
const messageId = MessageId.make("request");
const record: UnifiedMirrorThreadRecord = {
  canonicalThreadId: "desktop/original",
  sourceEnvironmentId: desktop,
  sourceEnvironmentLabel: "Windows",
  sourceThreadId: threadId,
  ownerEnvironmentId: laptop,
  ownershipEpoch: 2,
  project: { id: ProjectId.make("app"), title: "App", workspaceRoot: "/app" },
  title: "Review",
  status: "idle",
  branch: null,
  worktreePath: null,
  sourceSequence: 7,
  archivedAt: null,
  deletedAt: null,
  updatedAt: at,
  mirroredAt: at,
  messages: [
    {
      id: messageId,
      role: "user",
      text: "Check the tests",
      streaming: false,
      runId: null,
      createdAt: at,
      updatedAt: at,
      attachments: [],
    },
  ],
  turnItems: [
    { type: "user_message", messageId },
    { type: "command_execution", input: "run checks", output: "all checks passed" },
    { type: "dynamic_tool", toolName: "inspect", input: "package", output: "tool response" },
    { type: "file_change", fileName: "main.ts", output: "+new line" },
  ].map((item, ordinal) => ({
    ...item,
    ordinal,
    id: TurnItemId.make(`item-${ordinal}`),
    runId: null,
    parentItemId: null,
    title: null,
    status: "completed",
    startedAt: at,
    completedAt: at,
    updatedAt: at,
  })),
  pendingApprovals: [{ id: "approve", kind: "approval", summary: "Review changes", createdAt: at }],
  executionState: {
    completedSteps: [{ title: "Verified build", status: "completed" }],
    modifiedFiles: ["main.ts"],
    activeCommandStatus: "stopped_at_safe_boundary",
    activeCommandSummary: "run checks",
    pendingApprovals: [],
    pendingUserInputs: [{ id: "ask", kind: "user_input", summary: "Pick a branch", createdAt: at }],
    nextStep: "Check release",
    workspaceSyncRevision: null,
    capturedAt: at,
  },
  handoffHistory: [
    {
      handoffId: "first",
      fromEnvironmentId: desktop,
      fromLabel: "Windows",
      toEnvironmentId: cloud,
      toLabel: "Build server",
      threadId: ThreadId.make("thread:import:ab"),
      transferredAt: at,
    },
    {
      handoffId: "second",
      fromEnvironmentId: cloud,
      fromLabel: "Build server",
      toEnvironmentId: laptop,
      toLabel: "MacBook",
      threadId,
      toThreadId: ThreadId.make("thread:import:cd"),
      transferredAt: at,
    },
  ],
};

it("routes the freshest copy through its own host until the live owner catches up", () => {
  const catalog = [
    { viaEnvironmentId: laptop, entry: { ...record, sourceSequence: 6 } },
    { viaEnvironmentId: cloud, entry: record },
    { viaEnvironmentId: laptop, entry: { ...record, sourceSequence: 8, deletedAt: at } },
  ];
  const mirrors = dedupeMirroredCatalogEntries([], catalog);
  expect(mirrors).toHaveLength(1);
  const { viaEnvironmentId, entry } = mirrors[0]!;
  expect(
    linkedThreadRouteParams(
      { environmentId: entry.sourceEnvironmentId, threadId: entry.sourceThreadId },
      { viaEnvironmentId, label: entry.sourceEnvironmentLabel },
      entry.title,
    ),
  ).toEqual(target);
  const owner = makeThreadShellFixture({
    environmentId: laptop,
    id: ThreadId.make("moved"),
    canonicalThreadId: entry.canonicalThreadId,
    ownershipEpoch: entry.ownershipEpoch,
  });
  expect(dedupeMirroredCatalogEntries([owner], catalog)).toEqual([]);
});

it("preserves move senders, saved progress and read-only requests in the offline feed", () => {
  const moves = record.handoffHistory.map((hop) => ({
    ...record.messages[0]!,
    id: threadMoveMessageId(hop.toThreadId ?? hop.threadId),
    text: "Continue",
  }));
  const projection = projectMirroredThreadToProjection({
    ...record,
    messages: [...record.messages, ...moves],
  });
  const feed = buildThreadFeed(projection.visibleTurnItems);
  expect(
    feed.flatMap((entry) =>
      entry.type === "message" && isThreadMoveMessage(entry.message)
        ? [entry.message.linkedSender?.environmentId]
        : [],
    ),
  ).toEqual([desktop, cloud]);
  expect(projection.thread.handoffHistory).toEqual(record.handoffHistory);
  expect(projection.thread.resumableExecutionState).toEqual(record.executionState);
  expect(projection.runtimeRequests.map((request) => request.responseCapability)).toEqual([
    { type: "not_resumable", reason: "Review changes" },
    { type: "not_resumable", reason: "Pick a branch" },
  ]);
});

function render(content: ReactNode) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  const container = document.createElement("div");
  const root = createRoot(container);
  const draw = (next: ReactNode) => act(() => root.render(next));
  draw(content);
  return {
    container,
    draw,
    [Symbol.dispose]() {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

export async function testUnifiedMirrorMobile() {
  const mocks = mirrorHarness;
  const { useMirroredSidebarThreads } = await import("../../state/peerLinks");
  const { LinkedThreadSheet, LinkedThreadView } = await import("./LinkedThreadSheet");
  const { MirroredThreadsSection } = await import("./MirroredThreadsSection");
  const { ThreadHandoffCard } = await import("./ThreadHandoffCard");
  const { ThreadHandoffSheet } = await import("./ThreadHandoffSheet");
  const { ThreadMovedDivider } = await import("./thread-handoff-row");

  it("shows only the best offline copy and opens it through the capable host without warming or moving it", () => {
    mocks.catalog.mockReturnValue(
      Atom.make(
        AsyncResult.success({
          threads: [
            { ...record, ownershipEpoch: 1, title: "Obsolete" },
            record,
            { ...record, canonicalThreadId: "archived", archivedAt: at },
          ],
        }),
      ),
    );
    const cached = makeThreadShellFixture({
      environmentId: desktop,
      id: threadId,
      title: "Cached copy",
    });
    const owner = makeThreadShellFixture({
      environmentId: cloud,
      id: ThreadId.make("current"),
      title: "Current thread",
      canonicalThreadId: record.canonicalThreadId,
      ownershipEpoch: 3,
    });
    function Sidebar({ online }: { online: boolean }) {
      const { threads, mirrors } = useMirroredSidebarThreads(online ? [owner] : [cached]);
      return (
        <>
          {threads.map((thread) => thread.title)}
          {mirrors.length ? <MirroredThreadsSection entries={mirrors} /> : null}
        </>
      );
    }
    using screen = render(<Sidebar online={false} />);
    expect(mocks.catalog).toHaveBeenCalledExactlyOnceWith({ environmentId: cloud, input: {} });
    expect(screen.container.textContent).toContain("Offline mirrors");
    expect(screen.container.textContent).not.toContain(cached.title);
    expect(screen.container.querySelectorAll("button")).toHaveLength(1);
    const button = screen.container.querySelector("button")!;
    expect(button.textContent).toContain("Offline mirror");
    expect(button.textContent).toContain("Review");
    expect(button.textContent).toContain("App · Windows");
    act(() => button.click());
    expect(mocks.drawer).toHaveBeenCalledWith(false);
    expect(mocks.drawer.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.dispatch.mock.invocationCallOrder[0]!,
    );
    expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith({
      name: "LinkedThread",
      params: target,
    });
    expect(mocks.warm).not.toHaveBeenCalled();
    expect(mocks.connect).not.toHaveBeenCalled();
    expect(mocks.start).not.toHaveBeenCalled();
    screen.draw(<Sidebar online />);
    expect(screen.container.querySelector("button")).toBeNull();
    expect(screen.container.textContent).toBe(owner.title);
  });

  it("reads saved output, changes and pending requests locally, then gives live history priority", () => {
    const projection = projectMirroredThreadToProjection({
      ...record,
      title: "Live review",
      messages: record.messages.map((message) => ({ ...message, text: "Live message" })),
    });
    const live = { thread: { projection, historyCursor: null }, history: {} };
    let reconnect!: () => void;
    mocks.stream.mockImplementation(function useStream() {
      const [online, setOnline] = useState(false);
      reconnect = () => setOnline(true);
      return online ? { view: live, error: null } : { view: null, error: new Error("offline") };
    });
    mocks.mirror.mockReturnValue({ thread: record });
    const route = { params: target };
    using screen = render(<LinkedThreadSheet route={route} />);
    expect(mocks.stream).toHaveBeenCalledWith(target, true);
    expect(mocks.mirror).toHaveBeenCalledWith({
      environmentId: cloud,
      input: { environmentId: desktop, threadId },
    });
    expect(screen.container.querySelector("footer")?.textContent).toContain(
      "Offline mirror · Read-only",
    );
    expect(screen.container.textContent).toContain("Execution machine: MacBook");
    expect(screen.container.textContent).toContain("Saved progress");
    expect(screen.container.textContent).not.toContain("Connect to interact");
    const opened = new Set<HTMLButtonElement>();
    for (let depth = 0; depth < 3; depth++) {
      act(() =>
        screen.container.querySelectorAll("button").forEach((button) => {
          if (opened.has(button)) return;
          opened.add(button);
          button.click();
        }),
      );
    }
    for (const text of [
      "Check the tests",
      "all checks passed",
      "tool response",
      "+new line",
      "Verified build",
      "main.ts",
      "Stopped at a safe boundary",
      "Review changes",
      "Pick a branch",
      "Check release",
    ]) {
      expect(screen.container.textContent).toContain(text);
    }
    expect(mocks.item).not.toHaveBeenCalled();
    expect(mocks.connect).not.toHaveBeenCalled();
    expect(mocks.start).not.toHaveBeenCalled();
    mocks.mirror.mockClear();
    act(reconnect);
    expect(screen.container.textContent).toContain("Live review");
    expect(screen.container.textContent).toContain("Live message");
    expect(screen.container.textContent).not.toContain("Check the tests");
    expect(screen.container.textContent).toContain("Connect to interact");
    expect(screen.container.textContent).not.toContain("Saved progress");
    expect(screen.container.querySelector("footer")?.textContent).not.toContain("Offline mirror");
    expect(mocks.mirror).not.toHaveBeenCalled();
  });

  it("skips unsupported and disconnected hosts and never displays a deleted snapshot", () => {
    mocks.stream.mockReturnValue({ view: null, error: new Error("unreachable") });
    mocks.mirror.mockReturnValue({ thread: { ...record, deletedAt: at } });
    using screen = render(
      <LinkedThreadView target={{ ...target, viaEnvironmentId: EnvironmentId.make("legacy") }} />,
    );
    screen.draw(<LinkedThreadView target={{ ...target, viaEnvironmentId: desktop }} />);
    expect(mocks.mirror).not.toHaveBeenCalled();
    screen.draw(<LinkedThreadView target={target} />);
    expect(mocks.mirror).toHaveBeenCalledOnce();
    expect(screen.container.textContent).toContain("unreachable");
    expect(screen.container.textContent).not.toContain("Check the tests");
  });

  it.each(["active", "queued", "idle"])(
    "requests safe stop only for unfinished work (%s)",
    async (phase) => {
      const runId = RunId.make("run");
      const shell = makeThreadShellFixture({
        environmentId: desktop,
        id: threadId,
        hasPendingApprovals: phase === "active",
        runtime:
          phase === "active"
            ? {
                status: "running",
                activeRunId: runId,
                providerInstanceId: makeThreadShellFixture().providerInstanceId,
                providerName: null,
                lastError: null,
                updatedAt: at,
              }
            : null,
        latestRun:
          phase === "queued"
            ? {
                status: "queued",
                runId,
                requestedAt: at,
                startedAt: null,
                completedAt: null,
                assistantMessageId: null,
              }
            : null,
      });
      mocks.shell.mockReturnValue(shell);
      using screen = render(
        <ThreadHandoffSheet
          route={{
            params: { environmentId: desktop, threadId },
          }}
        />,
      );
      expect(mocks.start).not.toHaveBeenCalled();
      expect(screen.container.textContent?.includes("safe boundary")).toBe(phase !== "idle");
      await act(async () => screen.container.querySelector("button")!.click());
      expect(mocks.start).toHaveBeenCalledExactlyOnceWith({
        environmentId: desktop,
        input: {
          environmentId: cloud,
          threadId,
          ...(phase === "idle" ? {} : { stopActiveRun: true }),
        },
      });
      if (phase === "active") {
        screen.draw(
          <ThreadHandoffCard
            thread={{
              ...shell,
              handoff: {
                state: "departing",
                handoffId: "move",
                label: "Cloud",
                environmentId: cloud,
                stopActiveRun: true,
              },
            }}
          />,
        );
        expect(screen.container.textContent).toContain(
          "Stopping the run safely and moving to Cloud",
        );
      }
    },
  );

  it("uses the message's own hop and shows the full historical chain only on the last move", () => {
    const divider = (id: string) => (
      <ThreadMovedDivider
        messageId={threadMoveMessageId(ThreadId.make(id))}
        fromEnvironmentId={desktop}
        toEnvironmentId={laptop}
        handoffHistory={record.handoffHistory}
        iconColor="gray"
      />
    );
    using screen = render(divider("thread:import:ab"));
    expect(screen.container.textContent).toBe("Windows→Build server");
    screen.draw(divider("thread:import:cd"));
    expect(screen.container.textContent).toBe("Windows→Build server→MacBook");
  });
}
