import {
  EnvironmentId,
  NodeId,
  type OrchestrationV2Notification,
  type OrchestrationV2NotificationSource,
  type OrchestrationV2Subagent,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  findNotifiedSubagent,
  formatNotificationTimestamp,
  isSubagentNotificationSource,
  resolveSubagentNotificationCard,
  subagentResumedSince,
} from "./subagent-notification-presentation";
import { resolveSubagentRowPresentation } from "./threadAgentsPresentation";

const createdAt = "2026-12-16T12:34:00.000Z";
const childThreadId = ThreadId.make("child");
const agent: OrchestrationV2Subagent = {
  id: NodeId.make("task"),
  threadId: ThreadId.make("parent"),
  runId: null,
  parentNodeId: NodeId.make("parent-node"),
  origin: "app_owned",
  createdBy: "agent",
  driver: ProviderDriverKind.make("codex"),
  providerInstanceId: ProviderInstanceId.make("codex"),
  providerThreadId: null,
  childThreadId,
  nativeTaskRef: null,
  prompt: "Review the patch",
  title: "Review",
  model: "gpt-5.4",
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  status: "idle",
  result: null,
  startedAt: DateTime.makeUnsafe("2026-12-16T12:30:00.000Z"),
  completedAt: null,
  updatedAt: DateTime.makeUnsafe(createdAt),
};
const notification: OrchestrationV2Notification = {
  source: { kind: "delegated_task", taskIds: [agent.id], childThreadId },
  outcome: "completed",
  summary: "Review finished",
};

describe("subagent notification matching", () => {
  it("prefers the notified task when follow-ups reuse a thread, then falls back to the child", () => {
    const earlier = { ...agent, id: NodeId.make("earlier") };
    expect(findNotifiedSubagent([earlier, agent], notification.source)).toBe(agent);
    expect(findNotifiedSubagent([earlier], notification.source)).toBe(earlier);
    const native = { kind: "subagent", childThreadId } as const;
    expect(isSubagentNotificationSource(native)).toBe(true);
    expect(findNotifiedSubagent([agent], native)).toBe(agent);
    expect(
      isSubagentNotificationSource({ kind: "delegated_task", taskIds: [], childThreadId }),
    ).toBe(true);
  });

  it("leaves unrelated or unidentifiable notifications in the work log", () => {
    const sources: OrchestrationV2NotificationSource[] = [
      { kind: "command" },
      { kind: "monitor" },
      { kind: "background_task" },
      { kind: "system" },
      { kind: "subagent" },
      { kind: "delegated_task", taskIds: [] },
    ];
    for (const source of sources) {
      expect(isSubagentNotificationSource(source)).toBe(false);
      expect(findNotifiedSubagent([agent], source)).toBeNull();
    }
    expect(resolveSubagentNotificationCard({ agent: null, notification, createdAt })).toBeNull();
  });
});

describe("subagent outcome cards", () => {
  it("keeps the agent's result and metadata and recovers a missing child from the notice", () => {
    const result = "  No regressions  ";
    const card = resolveSubagentNotificationCard({
      agent: { ...agent, result, childThreadId: null },
      notification,
      createdAt,
    })!;
    expect(card.resumed).toBe(false);
    expect(card.subagent).toEqual({ ...agent, status: "completed", result });
    expect(resolveSubagentRowPresentation(card.subagent)).toMatchObject({
      tone: "completed",
      detail: "No regressions",
    });
  });

  it("shows failures before child creation and falls back from blank detail to summary", () => {
    const source = { kind: "delegated_task", taskIds: [agent.id] } as const;
    const task = { ...agent, childThreadId: null, result: "  " };
    expect(isSubagentNotificationSource(source)).toBe(true);
    const matched = findNotifiedSubagent([task], source);
    const failure = { source, outcome: "failed", summary: "Launch failed" } as const;
    for (const [detail, expected] of [
      ["  Missing provider  ", "Missing provider"],
      [" ", failure.summary],
    ] as const) {
      const card = resolveSubagentNotificationCard({
        agent: matched,
        notification: { ...failure, detail },
        createdAt,
      })!;
      expect(card.subagent.result).toBe(expected);
      expect(resolveSubagentRowPresentation(card.subagent)).toMatchObject({
        tone: "failed",
        detail: expected,
        canOpenThread: false,
      });
    }
  });

  it("keeps the remote destination on cancellation", () => {
    const remoteChild = {
      environmentId: EnvironmentId.make("other"),
      threadId: childThreadId,
      label: "Other",
    };
    const card = resolveSubagentNotificationCard({
      agent: { ...agent, remoteChild, childThreadId: null },
      notification: {
        ...notification,
        source: { kind: "delegated_task", taskIds: [agent.id] },
        outcome: "cancelled",
      },
      createdAt,
    })!;
    expect(card.subagent.remoteChild).toBe(remoteChild);
    expect(resolveSubagentRowPresentation(card.subagent)).toMatchObject({
      tone: "stopped",
      statusLabel: "Cancelled",
    });
  });

  it.each(["updated", "unknown"] as const)(
    "keeps current status for %s without treating it as a resume",
    (outcome) => {
      const card = resolveSubagentNotificationCard({
        agent: { ...agent, status: "running" },
        notification: { ...notification, outcome },
        createdAt,
      });
      expect(card).toMatchObject({ resumed: false, subagent: { status: "running" } });
    },
  );

  it("follows active and restarted agents but keeps outcomes at the exact start boundary", () => {
    for (const status of ["pending", "running", "waiting"] as const) {
      const card = resolveSubagentNotificationCard({
        agent: { ...agent, status, startedAt: null },
        notification,
        createdAt,
      });
      expect(card).toMatchObject({ resumed: true, subagent: { status } });
    }
    const restart = {
      ...agent,
      status: "failed" as const,
      startedAt: DateTime.makeUnsafe("2026-12-16T12:34:01.000Z"),
    };
    expect(
      resolveSubagentNotificationCard({ agent: restart, notification, createdAt }),
    ).toMatchObject({
      resumed: true,
      subagent: { status: "failed" },
    });
    expect(
      subagentResumedSince({ ...restart, startedAt: DateTime.makeUnsafe(createdAt) }, createdAt),
    ).toBe(false);
    expect(subagentResumedSince(restart, "invalid")).toBe(false);
    expect(formatNotificationTimestamp("invalid")).toBeNull();
  });
});
