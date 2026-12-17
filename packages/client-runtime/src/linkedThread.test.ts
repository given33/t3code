import {
  EnvironmentId,
  EventId,
  MessageId,
  OrchestrationV2ThreadProjection,
  ThreadId,
  TurnItemId,
  type UnifiedMirrorThreadRecord,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2ThreadHistoryPage,
  type OrchestrationV2ThreadStreamItem,
  type PeerLinkClientPairingResult,
  RunId,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";

import {
  connectLinkedEnvironment,
  dedupeMirroredCatalogEntries,
  projectMirroredThreadToProjection,
  restoreHandoffTimeline,
  followLinkedThread,
  LINKED_THREAD_RETRY_MS,
  type LinkedThreadView,
} from "./linkedThread.ts";
import { v2Now, v2Projection } from "./state/orchestrationV2TestFixtures.ts";
import { buildThreadFeed, deriveThreadFeedPresentation } from "./work-log/threadFeed.ts";

const isProjection = Schema.is(OrchestrationV2ThreadProjection);

describe("unified mirror", () => {
  const source = EnvironmentId.make("workstation");
  const cloud = EnvironmentId.make("cloud");
  const at = DateTime.formatIso(v2Now);
  const approval = {
    id: "approve",
    kind: "approval",
    summary: "Approve changes",
    createdAt: at,
  } as const;
  const messageId = MessageId.make("question");
  const record: UnifiedMirrorThreadRecord = {
    canonicalThreadId: "workstation/original",
    sourceEnvironmentId: source,
    sourceEnvironmentLabel: "Local",
    sourceThreadId: v2Projection.thread.id,
    ownerEnvironmentId: source,
    ownershipEpoch: 2,
    project: { id: v2Projection.thread.projectId, title: "Project", workspaceRoot: "/project" },
    title: "Review",
    status: "idle",
    branch: "main",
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
        text: "Review this",
        streaming: false,
        runId: null,
        createdAt: at,
        updatedAt: at,
        attachments: [
          { id: "photo", type: "image", name: "image.png", mimeType: "image/png", sizeBytes: 100 },
        ],
      },
    ],
    turnItems: [
      { type: "user_message", messageId },
      { type: "dynamic_tool", toolName: "review", input: "args", output: "result" },
      { type: "command_execution", input: "test", output: "failure", exitCode: 1 },
      {
        type: "file_change",
        fileName: "a.ts",
        additions: 2,
        deletions: 1,
        output: "diff",
        files: ["a.ts"],
      },
      { type: "todo_list", steps: [{ title: "Verify", status: "in_progress" as const }] },
      { type: "approval_request", requestId: approval.id, output: approval.summary },
      { type: "future_item", output: "kept" },
    ].map((item, ordinal) => ({
      ...item,
      id: TurnItemId.make(`row-${ordinal}`),
      ordinal,
      runId: null,
      parentItemId: null,
      title: null,
      status: "completed",
      startedAt: at,
      completedAt: at,
      updatedAt: at,
    })),
    pendingApprovals: [approval],
    executionState: {
      completedSteps: [],
      modifiedFiles: ["a.ts"],
      activeCommandStatus: "stopped_at_safe_boundary",
      activeCommandSummary: "test",
      pendingApprovals: [approval],
      pendingUserInputs: [{ ...approval, id: "ask", kind: "user_input" }],
      nextStep: "Verify",
      workspaceSyncRevision: null,
      capturedAt: at,
    },
    handoffHistory: [
      {
        handoffId: "return",
        fromEnvironmentId: cloud,
        toEnvironmentId: source,
        threadId: v2Projection.thread.id,
        transferredAt: at,
      },
    ],
  };
  const mirror = { viaEnvironmentId: cloud, entry: record };
  it("folds imported commands and approvals into the original mobile turn before the handoff", () => {
    const prompt = projectMirroredThreadToProjection(record).visibleTurnItems[0]!;
    const originalPrompt = prompt.item;
    if (originalPrompt.type !== "user_message") throw new Error("Missing prompt fixture");
    const history = (position: number, item: typeof prompt.item) => ({
      ...prompt,
      position,
      sourceItemId: item.id,
      item,
    });
    const message = (position: number, second: number, role: "user" | "assistant") => {
      const timestamp = DateTime.makeUnsafe(DateTime.toEpochMillis(v2Now) + second * 1000);
      const common = {
        ...originalPrompt,
        id: TurnItemId.make(`thread-import:v1:turn-item:test:${position}`),
        messageId: MessageId.make(`message-${position}`),
        text: role,
        startedAt: timestamp,
        updatedAt: timestamp,
        completedAt: timestamp,
      };
      return history(
        position,
        role === "user"
          ? {
              ...common,
              type: "user_message",
              createdBy: "user",
              creationSource: "server",
              inputIntent: "turn_start",
              attachments: [],
            }
          : { ...common, type: "assistant_message", streaming: false },
      );
    };
    const work = (position: number, type: string, exitCode?: number) =>
      history(position, {
        ...originalPrompt,
        id: TurnItemId.make(`thread-import:history:test:${position}`),
        type: "system_notice",
        message: `${type} (completed)`,
        importedItem: {
          ...record.turnItems[0]!,
          type,
          ordinal: position,
          runId: RunId.make("old"),
          startedAt: DateTime.formatIso(
            DateTime.makeUnsafe(DateTime.toEpochMillis(v2Now) + position * 1000),
          ),
          input: "echo example",
          output: "example",
          ...(exitCode === undefined ? {} : { exitCode }),
        },
      });
    const rows = [
      message(0, 0, "user"),
      message(1, 8, "assistant"),
      message(2, 9, "user"),
      work(3, "approval_request"),
      work(4, "command_execution", 0),
      work(5, "checkpoint"),
      work(6, "reasoning"),
      work(7, "dynamic_tool"),
      work(10, "command_execution", 1),
      prompt,
    ];
    const restored = restoreHandoffTimeline(rows);
    expect(restored.at(-1)).toBe(prompt);
    expect(restored.map(({ item }) => item.type)).toEqual([
      "user_message",
      "approval_request",
      "command_execution",
      "reasoning",
      "dynamic_tool",
      "assistant_message",
      "user_message",
      "command_execution",
      "user_message",
    ]);
    const feed = buildThreadFeed(restored);
    const activities = feed.flatMap((entry) =>
      entry.type === "activity-group" ? entry.activities : [],
    );
    expect(activities).toMatchObject([
      { icon: "lock", status: "success" },
      {
        icon: "command",
        status: "success",
        runId: null,
        projectedItem: { item: { exitCode: 0, output: "example" } },
      },
      { projectedItem: { item: { type: "reasoning", text: "example" } } },
      { projectedItem: { item: { type: "dynamic_tool", output: "example" } } },
      { icon: "command", status: "failure" },
    ]);
    const folded = deriveThreadFeedPresentation(feed, null, new Set());
    expect(folded.some((entry) => entry.type === "run-fold")).toBe(true);
    expect(restoreHandoffTimeline([prompt])[0]).toBe(prompt);
    expect(restoreHandoffTimeline(rows)[2]).toBe(restored[2]);
  });
  it("rejects tombstones, live source pairs and equal or newer owners, then ranks epochs before sequences", () => {
    const older = {
      viaEnvironmentId: source,
      entry: { ...record, ownershipEpoch: 1, sourceSequence: 50 },
    };
    const latest = { viaEnvironmentId: source, entry: { ...record, sourceSequence: 8 } };
    const deleted = { ...mirror, entry: { ...record, deletedAt: at, sourceSequence: 100 } };
    const live = {
      environmentId: cloud,
      id: ThreadId.make("different"),
      canonicalThreadId: record.canonicalThreadId,
    };
    expect(dedupeMirroredCatalogEntries([], [older, mirror, latest, deleted])).toEqual([latest]);
    expect(
      dedupeMirroredCatalogEntries(
        [{ environmentId: source, id: record.sourceThreadId }],
        [mirror],
      ),
    ).toEqual([]);
    expect(dedupeMirroredCatalogEntries([{ ...live, ownershipEpoch: 2 }], [mirror])).toEqual([]);
    expect(dedupeMirroredCatalogEntries([{ ...live, ownershipEpoch: 3 }], [mirror])).toEqual([]);
    expect(
      dedupeMirroredCatalogEntries([{ ...live, ownershipEpoch: 1 }], [latest, mirror, older]),
    ).toEqual([latest]);
  });
  it("restores a schema-valid read-only timeline, including files, tools, requests and continuity", () => {
    const projection = projectMirroredThreadToProjection(record);
    expect(isProjection(projection)).toBe(true);
    expect(projection.thread).toMatchObject({
      canonicalThreadId: record.canonicalThreadId,
      ownershipEpoch: 2,
      handoffHistory: record.handoffHistory,
      resumableExecutionState: record.executionState,
    });
    expect(projection.visibleTurnItems.map((row) => row.item)).toEqual(projection.turnItems);
    expect(projection.turnItems).toMatchObject([
      { type: "user_message", text: "Review this", attachments: record.messages[0]!.attachments },
      { type: "dynamic_tool", toolName: "review", input: "args", output: "result" },
      { type: "command_execution", output: "failure", exitCode: 1 },
      { type: "file_change", diffStr: "diff", fileName: "a.ts", additions: 2, deletions: 1 },
      { type: "todo_list", steps: [{ text: "Verify", status: "running" }] },
      { type: "approval_request", requestId: "approve" },
      { type: "system_notice", importedItem: record.turnItems[6] },
    ]);
    expect(projection.runtimeRequests.map((request) => request.id)).toEqual(["approve", "ask"]);
    expect(
      projectMirroredThreadToProjection({ ...record, turnItems: [] }).visibleTurnItems,
    ).toHaveLength(1);
  });
});

const snapshot = (
  snapshotSequence: number,
  historyCursor: string | null = null,
): OrchestrationV2ThreadStreamItem => ({
  kind: "snapshot",
  snapshotSequence,
  projection: v2Projection,
  historyCursor,
  hasMoreHistory: historyCursor !== null,
});

const retitled = (sequence: number, title: string): OrchestrationV2ThreadStreamItem => ({
  kind: "event",
  sequence,
  event: {
    id: EventId.make(`event:${sequence}`),
    type: "thread.metadata-updated",
    threadId: v2Projection.thread.id,
    occurredAt: v2Now,
    payload: { ...v2Projection.thread, title },
  },
});

const failure = (reason: string) => ({ _tag: "PeerLinkThreadReadError", reason });
const titleOf = (view: LinkedThreadView) => view.thread.projection?.thread.title ?? null;

it.effect("keeps what it read while a linked environment is out of reach, and asks it again", () =>
  Effect.gen(function* () {
    const attempts = [
      Stream.make(snapshot(1), retitled(2, "Renamed")).pipe(
        Stream.concat(Stream.fail(failure("unreachable"))),
      ),
      Stream.make(snapshot(5)).pipe(Stream.concat(Stream.fail(failure("expired")))),
    ];
    let opened = 0;
    const views = yield* Queue.unbounded<LinkedThreadView>();
    const following = yield* followLinkedThread({
      items: Stream.suspend(() => attempts[opened++]!),
      historyPage: () => Effect.die("unused"),
    }).pipe(
      Stream.runForEach((view) => Queue.offer(views, view)),
      Effect.flip,
      Effect.forkChild,
    );

    expect(titleOf(yield* Queue.take(views))).toBe(v2Projection.thread.title);
    expect(titleOf(yield* Queue.take(views))).toBe("Renamed");
    // Out of reach: the thread stays as read, with the reason beside it.
    const waiting = yield* Queue.take(views);
    expect([titleOf(waiting), waiting.error]).toEqual(["Renamed", failure("unreachable")]);
    expect(opened).toBe(1);

    yield* TestClock.adjust(LINKED_THREAD_RETRY_MS);
    // It answers again: its snapshot replaces the thread and clears the reason.
    const back = yield* Queue.take(views);
    expect([titleOf(back), back.error, back.thread.sequence]).toEqual([
      v2Projection.thread.title,
      null,
      5,
    ]);
    // A link that expired cannot come back by waiting, so the stream ends with it.
    expect(yield* Fiber.join(following)).toEqual(failure("expired"));
    expect(opened).toBe(2);
  }),
);

it.effect("loads the turns before a snapshot's window once per request", () =>
  Effect.gen(function* () {
    const asked: string[] = [];
    const page: OrchestrationV2ThreadHistoryPage = {
      snapshotSequence: 1,
      items: [],
      nextCursor: null,
      hasMoreHistory: false,
    };
    const views = yield* Queue.unbounded<LinkedThreadView>();
    yield* followLinkedThread({
      items: Stream.make(snapshot(1, "cursor-1")).pipe(Stream.concat(Stream.never)),
      historyPage: (cursor) =>
        Effect.sync(() => {
          asked.push(cursor);
          return page;
        }),
    }).pipe(
      Stream.runForEach((view) => Queue.offer(views, view)),
      Effect.forkScoped,
    );

    const shown = yield* Queue.take(views);
    expect(shown.thread.historyCursor).toBe("cursor-1");
    shown.loadEarlier();
    // A second tap while the page loads asks for nothing more.
    shown.loadEarlier();
    expect((yield* Queue.take(views)).history).toEqual({ loading: true, failed: false });
    const loaded = yield* Queue.take(views);
    expect([loaded.history.loading, loaded.thread.historyCursor]).toEqual([false, null]);
    // Nothing is left to load.
    loaded.loadEarlier();
    expect(asked).toEqual(["cursor-1"]);
  }).pipe(Effect.scoped),
);

it.effect("preserves older loaded messages across a same-sequence linked snapshot refresh", () =>
  Effect.gen(function* () {
    const olderMessage: OrchestrationV2ConversationMessage = {
      id: MessageId.make("msg-older"),
      threadId: v2Projection.thread.id,
      runId: RunId.make("run-older"),
      nodeId: null,
      role: "assistant",
      text: "Earlier reply",
      streaming: false,
      attachments: [],
      createdBy: "agent",
      creationSource: "provider",
      createdAt: v2Now,
      updatedAt: v2Now,
    };
    const page: OrchestrationV2ThreadHistoryPage = {
      snapshotSequence: 1,
      items: [],
      messages: [olderMessage],
      nextCursor: null,
      hasMoreHistory: false,
    };
    const items = yield* Queue.unbounded<OrchestrationV2ThreadStreamItem>();
    const views = yield* Queue.unbounded<LinkedThreadView>();
    yield* followLinkedThread({
      items: Stream.fromQueue(items),
      historyPage: () => Effect.succeed(page),
    }).pipe(
      Stream.runForEach((view) => Queue.offer(views, view)),
      Effect.forkScoped,
    );

    yield* Queue.offer(items, snapshot(1, "cursor-1"));
    const first = yield* Queue.take(views);
    first.loadEarlier();
    yield* Queue.take(views); // loading: true
    const loaded = yield* Queue.take(views);
    expect(loaded.thread.projection?.messages.some((m) => m.id === olderMessage.id)).toBe(true);

    // Same-sequence snapshot refresh merges previously loaded history including messages.
    yield* Queue.offer(items, snapshot(1, "cursor-1"));
    const refreshed = yield* Queue.take(views);
    expect(refreshed.thread.projection?.messages.some((m) => m.id === olderMessage.id)).toBe(true);
  }).pipe(Effect.scoped),
);

describe("connectLinkedEnvironment", () => {
  const lan = "http://192.168.1.20:3773";
  const tailnet = "https://vm.tail.ts.net";
  const target = {
    environmentId: EnvironmentId.make("environment-vm"),
    label: "VM",
    urls: [lan, tailnet],
  };
  const credential: PeerLinkClientPairingResult = {
    type: "credential",
    ...target,
    credential: "ONE-TIME",
    expiresAt: DateTime.makeUnsafe(0),
  };
  const unsupported: PeerLinkClientPairingResult = {
    type: "unsupported",
    reason: "link_access",
    ...target,
  };
  const connect = (
    pairing: PeerLinkClientPairingResult | null,
    reachable: ReadonlyArray<string> | ((host: string) => Promise<boolean>),
    paired = true,
  ) => {
    const pairs: Array<{ host: string; pairingCode: string }> = [];
    return connectLinkedEnvironment({
      label: "vm (saved name)",
      requestPairing: async () => pairing,
      reaches:
        typeof reachable === "function" ? reachable : async (host) => reachable.includes(host),
      pair: async (input) => {
        pairs.push(input);
        return paired;
      },
    }).then((outcome) => ({ outcome, pairs }));
  };

  it("redeems the pairing at the first address this device reaches", async () => {
    expect(await connect(credential, [tailnet])).toEqual({
      outcome: { type: "connected" },
      pairs: [{ host: tailnet, pairingCode: "ONE-TIME" }],
    });
    expect((await connect(credential, [tailnet, lan])).pairs[0]?.host).toBe(lan);
  });

  it("says the machine is out of reach, and spends nothing, when no address answers", async () => {
    expect(await connect(credential, [])).toEqual({
      outcome: { type: "unreachable", label: "VM" },
      pairs: [],
    });
  });

  it("leaves pairing to the user when the link cannot do it, with an address filled in", async () => {
    const manual = (host: string | null) => ({
      outcome: { type: "manual", label: "VM", host },
      pairs: [],
    });
    expect(await connect(unsupported, [tailnet])).toEqual(manual(tailnet));
    // An address the user can correct beats an empty field.
    expect(await connect(unsupported, [])).toEqual(manual(lan));
    expect(await connect({ ...unsupported, urls: [] }, [])).toEqual(manual(null));
    // The linking environment never answered, so only the client's own name is known.
    expect((await connect(null, [lan])).outcome).toEqual({
      type: "manual",
      label: "vm (saved name)",
      host: null,
    });
    // The one-time pairing was refused where it was redeemed.
    expect((await connect(credential, [lan], false)).outcome).toEqual({
      type: "manual",
      label: "VM",
      host: lan,
    });
  });
});
