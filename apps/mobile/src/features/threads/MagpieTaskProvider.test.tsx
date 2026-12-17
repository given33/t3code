import { MessageId, NodeId, PlanId, RunId, type OrchestrationV2Run } from "@t3tools/contracts";
import { act } from "react";
import { mFallback } from "gt-react-native";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import {
  v2Now,
  v2Projection,
  v2ThreadId,
  v2ThreadShell,
} from "../../../../../packages/client-runtime/src/state/orchestrationV2TestFixtures";
import type { MagpieOmniBridge } from "../../native/magpieBridge";
import { MagpieEmbedProvider, useMagpieEmbed } from "./MagpieEmbedContext";
import {
  MagpieTaskActivity,
  TaskActivitySubscription,
  type TaskMonitorProps,
} from "./MagpieTaskActivity";
import { MagpieTaskProvider } from "./MagpieTaskProvider";

const host = { hostId: "host", environmentId: "env", generation: 1 };
const transport = { isActive: () => true, directOnly: false, getHostState: () => host };
const update = vi.fn<NonNullable<MagpieOmniBridge["updateTaskActivity"]>>().mockResolvedValue();
const runId = RunId.make("live");
const shell = {
  ...v2ThreadShell,
  activeRunId: runId,
  latestRunId: runId,
  status: "running",
} as const;
function frame(status: OrchestrationV2Run["status"], count: number) {
  const run: OrchestrationV2Run = {
    id: runId,
    threadId: v2ThreadId,
    ordinal: 1,
    providerInstanceId: shell.providerInstanceId,
    modelSelection: shell.modelSelection,
    providerThreadId: null,
    userMessageId: MessageId.make("question"),
    rootNodeId: null,
    activeAttemptId: null,
    status,
    requestedAt: v2Now,
    startedAt: v2Now,
    completedAt: status === "completed" ? v2Now : null,
    checkpointId: null,
    contextHandoffId: null,
  };
  return {
    ...v2Projection,
    runs: [run],
    plans: [
      {
        kind: "todo_list",
        id: PlanId.make("plan"),
        threadId: v2ThreadId,
        runId,
        nodeId: NodeId.make("root"),
        status: count === 5 ? "completed" : "active",
        steps: Array.from({ length: 5 }, (_, index) => ({
          id: String(index),
          text: "step",
          status: index < count ? ("completed" as const) : ("pending" as const),
        })),
      },
    ],
  } as const;
}

let detail = frame("running", 1);
const getTransport = () => transport;
function Monitor(props: TaskMonitorProps) {
  const embed = useMagpieEmbed();
  return (
    <TaskActivitySubscription
      {...props}
      shell={shell}
      projection={detail}
      syncLost={false}
      foreground
      embed={embed}
      resolve={mFallback}
      getTransport={getTransport}
      bridge={{ updateTaskActivity: update }}
    />
  );
}

it("continues a selected run after leaving its route, then releases it on completion or host change", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  async function render(focused: boolean, generation = 1) {
    const embed = { ...host, generation, embeddedMode: "magpie-omni" as const, bottomTabInset: 0 };
    await act(async () => {
      root.render(
        <MagpieEmbedProvider value={embed}>
          <MagpieTaskProvider embed={embed} monitor={Monitor}>
            {focused ? (
              <MagpieTaskActivity
                getTransport={getTransport}
                environmentId={host.environmentId}
                shell={shell}
                projection={detail}
                runId={runId}
              />
            ) : null}
          </MagpieTaskProvider>
        </MagpieEmbedProvider>,
      );
    });
  }
  try {
    await render(true);
    await act(async () => vi.dynamicImportSettled());
    expect(update).toHaveBeenCalledTimes(1);
    await render(false);
    detail = frame("waiting", 2);
    await render(false);
    detail = frame("running", 3);
    await render(false);
    detail = frame("completed", 5);
    await render(false);
    detail = frame("running", 1);
    await render(false);
    expect(update.mock.calls.map(([input]) => [input.phase, input.completed, input.total])).toEqual(
      [
        ["running", 1, 5],
        ["waiting", 2, 5],
        ["running", 3, 5],
        ["completed", 5, 5],
      ],
    );
    await render(true);
    expect(update).toHaveBeenCalledTimes(5);
    detail = frame("running", 4);
    await render(false, 2);
    expect(update).toHaveBeenCalledTimes(5);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
