import {
  MessageId,
  NodeId,
  PlanId,
  ProviderDriverKind,
  RunId,
  RuntimeRequestId,
  ThreadId,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { mFallback } from "gt-react-native";
import { expect, it, vi } from "vite-plus/test";
import {
  v2MessageRow,
  v2Now,
  v2Projection,
  v2ThreadId,
  v2ThreadShell,
} from "../../../../../packages/client-runtime/src/state/orchestrationV2TestFixtures";
import type { MagpieOmniBridge } from "../../native/magpieBridge";
import type { MagpieEmbedConfig } from "./MagpieEmbedContext";
import { createMagpieTaskActivityPublisher } from "./MagpieTaskActivity";

const host = { hostId: "host-1", environmentId: "env-1", generation: 2 };
const embed: MagpieEmbedConfig = { ...host, embeddedMode: "magpie-omni", bottomTabInset: 0 };
const run: OrchestrationV2Run = {
  id: RunId.make("run-2"),
  threadId: v2ThreadId,
  ordinal: 2,
  providerInstanceId: v2ThreadShell.providerInstanceId,
  modelSelection: { ...v2ThreadShell.modelSelection, model: "provider/gpt-5.4" },
  providerThreadId: null,
  userMessageId: MessageId.make("question"),
  rootNodeId: null,
  activeAttemptId: null,
  status: "running",
  requestedAt: v2Now,
  startedAt: DateTime.add(v2Now, { seconds: 1 }),
  completedAt: null,
  checkpointId: null,
  contextHandoffId: null,
};
const live = { ...v2Projection, runs: [run] };
const shell = { ...v2ThreadShell, activeRunId: run.id, latestRunId: run.id, status: run.status };

function setup(now?: () => number) {
  const publish = createMagpieTaskActivityPublisher(now);
  const update = vi.fn<NonNullable<MagpieOmniBridge["updateTaskActivity"]>>().mockResolvedValue();
  const transport = { directOnly: false, isActive: () => true, getHostState: () => host };
  const bridge: Pick<MagpieOmniBridge, "updateTaskActivity"> = { updateTaskActivity: update };
  function show(
    projection: OrchestrationV2ThreadProjection | null,
    source: OrchestrationV2ThreadShell = shell,
    config = embed,
    syncLost = false,
  ) {
    publish(
      {
        environmentId: host.environmentId,
        shell: source,
        projection,
        syncLost,
        runId: projection?.runs.at(-1)?.id ?? null,
      },
      config,
      transport,
      bridge,
      mFallback,
    );
  }
  return { show, update, transport, bridge };
}

it("renews a confirmed unchanged run, marks a disconnect once and restores the same snapshot", () => {
  let time = 0;
  const screen = setup(() => time);
  screen.show(live);
  time = 89_999;
  screen.show(live);
  expect(screen.update).toHaveBeenCalledTimes(1);
  time++;
  screen.show(live);
  expect(screen.update).toHaveBeenCalledTimes(2);
  screen.show(null, shell, embed, true);
  screen.show(null, shell, embed, true);
  expect(screen.update.mock.calls.at(-1)?.[0]).toMatchObject({ syncLost: true });
  time += 180_000;
  screen.show(null);
  expect(screen.update).toHaveBeenCalledTimes(3);
  screen.show(live);
  expect(screen.update.mock.calls[3]?.[0]).toEqual(screen.update.mock.calls[0]?.[0]);
});

it("keeps the last known plan across partial snapshots and records the server cancellation time", () => {
  const screen = setup();
  const plan = {
    kind: "todo_list",
    id: PlanId.make("plan-1"),
    threadId: v2ThreadId,
    runId: run.id,
    nodeId: NodeId.make("root"),
    status: "active",
    steps: [
      { id: "1", text: "private", status: "completed" },
      { id: "2", text: "next", status: "running" },
    ],
  } as const;
  screen.show({ ...live, plans: [plan] });
  screen.show({ ...live, plans: [{ ...plan, detailInTurnItem: true, steps: [] }] });
  screen.show({ ...live, runs: [{ ...run, status: "waiting" }] });
  const completedAt = DateTime.add(v2Now, { seconds: 65 });
  screen.show({ ...live, runs: [{ ...run, status: "cancelled", completedAt }] });
  screen.show(live);
  expect(
    screen.update.mock.calls.map(([input]) => [input.phase, input.completed, input.total]),
  ).toEqual([
    ["running", 1, 2],
    ["waiting", 1, 2],
    ["cancelled", 1, 2],
  ]);
  expect(screen.update.mock.calls.at(-1)?.[0].endedAtMs).toBe(DateTime.toEpochMillis(completedAt));
});

it("sends only the current run's step counts and tool and agent numbers, with no event text", () => {
  const screen = setup();
  const priorId = RunId.make("old");
  const task = {
    id: NodeId.make("agent"),
    threadId: v2ThreadId,
    runId: run.id,
    parentNodeId: NodeId.make("root"),
    origin: "app_owned",
    createdBy: "agent",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: run.providerInstanceId,
    providerThreadId: null,
    childThreadId: null,
    nativeTaskRef: null,
    prompt: "private prompt",
    title: "private agent title",
    model: null,
    status: "running",
    result: null,
    startedAt: v2Now,
    completedAt: null,
    updatedAt: v2Now,
  } satisfies OrchestrationV2ThreadProjection["subagents"][number];
  const item = v2MessageRow("private", 1).item;
  if (item.type !== "user_message") throw new Error("Expected a message fixture");
  const command = {
    ...item,
    type: "command_execution",
    status: "running",
    runId: run.id,
    input: "cat /private/file",
    output: "private output",
  } as const;
  const plan = {
    kind: "todo_list",
    id: PlanId.make("plan"),
    threadId: v2ThreadId,
    runId: run.id,
    nodeId: task.parentNodeId,
    status: "active",
    steps: [
      { id: "one", text: "private plan", status: "completed" },
      { id: "two", text: "private path", status: "running" },
    ],
  } as const;
  const projection = {
    ...live,
    thread: { ...live.thread, title: "修复同步进度", worktreePath: "/private/worktree" },
    turnItems: [command, { ...command, runId: priorId }],
    plans: [plan, { ...plan, runId: priorId, steps: [] }],
    subagents: [task, { ...task, runId: priorId }],
  };
  screen.show(projection);
  screen.show({ ...projection, turnItems: [{ ...command, output: "next token" }] });
  expect(screen.update).toHaveBeenCalledExactlyOnceWith({
    ...host,
    threadId: v2ThreadId,
    runId: run.id,
    title: "修复同步进度",
    model: "GPT-5.4",
    phase: "running",
    detail: "Running command · Tool 1 · Agents 1",
    startedAtMs: Date.parse("2026-06-20T00:00:01.000Z"),
    completed: 1,
    total: 2,
  });
  screen.show({ ...projection, runs: [{ ...run, status: "completed" }] });
  expect(screen.update.mock.calls.at(-1)?.[0]).toMatchObject({
    phase: "completed",
    completed: 1,
    total: 2,
  });
});

it("ignores history, follows blocking waits and failures, and never fabricates progress or an ending on switch", () => {
  const screen = setup();
  screen.show({ ...live, runs: [{ ...run, status: "completed" }] });
  screen.show({ ...live, runs: [{ ...run, status: "queued" }] });
  expect(screen.update).not.toHaveBeenCalled();
  screen.show(live);
  const request = {
    id: RuntimeRequestId.make("input"),
    kind: "user_input",
    createdAt: v2Now,
  } as const;
  screen.show(live, { ...shell, pendingRuntimeRequest: { ...request, blocking: false } });
  screen.show(live, { ...shell, pendingRuntimeRequest: request });
  screen.show({ ...live, runs: [{ ...run, status: "waiting" }] });
  screen.show(null);
  screen.show(live);
  const failed = { ...run, status: "failed" } as const;
  const queued = { ...run, id: RunId.make("queued"), ordinal: 3, status: "queued" } as const;
  screen.show({ ...live, runs: [failed, queued] });
  screen.show(live);
  screen.show({ ...live, runs: [failed] });
  expect(screen.update.mock.calls.map(([value]) => value.phase)).toEqual([
    "running",
    "waiting",
    "running",
    "failed",
  ]);
  expect(
    screen.update.mock.calls.every(([value]) => value.total === 0 && value.completed === 0),
  ).toBe(true);
  screen.show(
    { ...live, runs: [{ ...queued, status: "running" }] },
    { ...shell, activeRunId: queued.id },
  );
  screen.show(null, { ...shell, id: ThreadId.make("another") });
  expect(screen.update.mock.calls.map(([value]) => value.phase).slice(4)).toEqual(["running"]);
});

it("requires the active authenticated generation, environment, main thread and optional native capability", () => {
  const screen = setup();
  screen.show(live, shell, { ...embed, embeddedMode: "standalone" });
  screen.show(live, shell, { ...embed, generation: 1 });
  screen.show(live, shell, { ...embed, hostId: "other" });
  screen.show(live, shell, { ...embed, environmentId: "other" });
  screen.show(live, { ...shell, id: ThreadId.make("other") });
  screen.show(live, { ...shell, activeRunId: RunId.make("newer") });
  screen.show(live, {
    ...shell,
    lineage: { ...shell.lineage, relationshipToParent: "subagent" },
  });
  screen.show({
    ...live,
    thread: { ...live.thread, lineage: { ...live.thread.lineage, sideChat: true } },
  });
  screen.transport.directOnly = true;
  screen.show(live);
  screen.transport.directOnly = false;
  screen.transport.isActive = () => false;
  screen.show(live);
  screen.transport.isActive = () => true;
  screen.transport.getHostState = () => ({ ...host, environmentId: "other" });
  screen.show(live);
  screen.transport.getHostState = () => host;
  delete screen.bridge.updateTaskActivity;
  screen.show(live);
  expect(screen.update).not.toHaveBeenCalled();
});

it("uses the run's todo event without an artifact and suppresses superseded steps and prompt-derived titles", () => {
  const screen = setup();
  const row = v2MessageRow("Keep this private", 1).item;
  if (row.type !== "user_message") throw new Error("Expected a message fixture");
  const todo = {
    ...row,
    type: "todo_list",
    runId: run.id,
    planId: PlanId.make("latest"),
    steps: [{ id: "one", text: "internal step", status: "running" }],
  } as const;
  const projection = {
    ...live,
    thread: { ...live.thread, title: row.text },
    turnItems: [row, todo],
  };
  screen.show(projection);
  screen.show({
    ...projection,
    plans: [
      {
        kind: "todo_list",
        id: todo.planId,
        threadId: v2ThreadId,
        nodeId: NodeId.make("plan"),
        runId: run.id,
        status: "superseded",
        steps: todo.steps,
      },
    ],
  });
  expect(screen.update.mock.calls.map(([value]) => [value.title, value.total])).toEqual([
    ["T3 Code", 1],
    ["T3 Code", 0],
  ]);
});

it("redacts prompt seeds, paths, accounts and commands, bounds labels, and retries a rejected update on new data", async () => {
  const screen = setup();
  const message = {
    id: run.userMessageId,
    threadId: v2ThreadId,
    runId: run.id,
    nodeId: null,
    role: "user",
    text: "private first message",
    attachments: [],
    streaming: false,
    createdAt: v2Now,
    updatedAt: v2Now,
    createdBy: "user",
    creationSource: "web",
  } as const;
  const projection = {
    ...live,
    messages: [message],
    runs: [
      { ...run, modelSelection: { ...run.modelSelection, model: "account@example.test/model" } },
    ],
  };
  screen.update.mockRejectedValueOnce(new Error("unavailable"));
  screen.show({ ...projection, thread: { ...projection.thread, title: message.text } });
  await expect(screen.update.mock.results[0]?.value).rejects.toThrow("unavailable");
  for (const title of [
    message.text,
    "git status",
    "C:\\Users\\person",
    "name@example.test",
    "Fix /private/data",
  ]) {
    screen.show({ ...projection, thread: { ...projection.thread, title } });
  }
  expect(screen.update.mock.calls.map(([value]) => [value.title, value.model])).toEqual([
    ["T3 Code", ""],
    ["T3 Code", ""],
  ]);
  screen.show({
    ...live,
    thread: { ...live.thread, title: "进度".repeat(50) },
    runs: [{ ...run, modelSelection: { ...run.modelSelection, model: "model.v2.".repeat(8) } }],
  });
  const last = screen.update.mock.calls.at(-1)?.[0];
  expect(last?.title).toHaveLength(80);
  expect(last?.model).toHaveLength(48);
  expect(last?.detail.length).toBeLessThanOrEqual(64);
});
