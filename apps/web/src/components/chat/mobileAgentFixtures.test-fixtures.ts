import {
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2Subagent,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export function mobileAgent(
  overrides: Partial<OrchestrationV2Subagent> = {},
): OrchestrationV2Subagent {
  return {
    id: NodeId.make("mobile-worker"),
    threadId: ThreadId.make("thread-test"),
    runId: RunId.make("run-1"),
    parentNodeId: NodeId.make("parent"),
    origin: "app_owned",
    createdBy: "agent",
    driver: ProviderDriverKind.make("dsh"),
    providerInstanceId: ProviderInstanceId.make("dsh"),
    providerThreadId: null,
    childThreadId: ThreadId.make("child-worker"),
    nativeTaskRef: null,
    prompt: "Review mobile agent controls",
    title: "Mobile implementation",
    model: "deepseek-v4.1-flash",
    status: "running",
    result: null,
    startedAt: DateTime.makeUnsafe("2026-12-05T20:00:00Z"),
    completedAt: null,
    updatedAt: DateTime.makeUnsafe("2026-12-05T20:00:30Z"),
    progress: "Implementing agent controls and checking mobile layout",
    ...overrides,
  };
}
