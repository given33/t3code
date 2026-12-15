import {
  EnvironmentId,
  MessageId,
  NodeId,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { idleThreadProjection, liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import { projectUnifiedMirror } from "./UnifiedMirrorProjector.ts";

export const local = { environmentId: EnvironmentId.make("environment-local"), label: "Local" };
export const threadId = ThreadId.make("thread:offline");
export const now = DateTime.makeUnsafe("2026-12-16T01:02:03Z");
const base = idleThreadProjection(liveThreadShell(threadId, { activeRunId: null }));
export const project = {
  id: base.thread.projectId,
  title: "Mirror workspace",
  workspaceRoot: "/workspace",
};
const nodeId = NodeId.make("node:mirror");
const common = (ordinal: number) => ({
  id: TurnItemId.make(`item:${ordinal}`),
  threadId,
  runId: null,
  nodeId,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal,
  status: "completed" as const,
  title: null,
  startedAt: now,
  completedAt: now,
  updatedAt: now,
});
export const command = {
  ...common(1),
  type: "command_execution",
  input: "vp test",
  output: "tests passed",
  exitCode: 0,
} satisfies OrchestrationV2TurnItem;
const approvalId = RuntimeRequestId.make("approval:write");
const inputId = RuntimeRequestId.make("question:branch");
const request = {
  nodeId,
  providerTurnId: null,
  nativeRequestRef: null,
  status: "pending" as const,
  responseCapability: { type: "message" as const },
  createdAt: now,
  resolvedAt: null,
};
export const projection: OrchestrationV2ThreadProjection = {
  ...base,
  thread: { ...base.thread, createdAt: now, updatedAt: now, title: "Offline review" },
  updatedAt: now,
  messages: [
    {
      id: MessageId.make("message:request"),
      threadId,
      runId: null,
      nodeId: null,
      createdBy: "user",
      creationSource: "web",
      role: "user",
      text: "Check my change",
      streaming: false,
      createdAt: now,
      updatedAt: now,
      attachments: [
        {
          id: "attachment-1",
          type: "file",
          name: "notes.txt",
          mimeType: "text/plain",
          sizeBytes: 42,
        },
      ],
    },
  ],
  turnItems: [
    command,
    {
      ...common(2),
      type: "dynamic_tool",
      toolName: "review",
      input: { path: "src/main.ts" },
      output: { ok: true },
    },
    {
      ...common(3),
      type: "file_change",
      fileName: "src/main.ts",
      additions: 1,
      deletions: 0,
      diffStr: "+export const ready = true;",
    },
    {
      ...common(4),
      type: "approval_request",
      requestId: approvalId,
      requestKind: "command",
      prompt: "Allow tests?",
      status: "waiting",
      completedAt: null,
    },
    {
      ...common(5),
      type: "user_input_request",
      requestId: inputId,
      questions: [{ id: "branch", header: "Target", question: "Which branch?", options: [] }],
      status: "waiting",
      completedAt: null,
    },
  ],
  runtimeRequests: [
    { ...request, id: approvalId, kind: "command" },
    { ...request, id: inputId, kind: "user_input" },
  ],
};

export const snapshot = (sequence: number) =>
  projectUnifiedMirror(local, project, projection, sequence, DateTime.formatIso(now));
