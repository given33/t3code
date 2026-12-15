import { isActiveSubagentStatus } from "@t3tools/client-runtime/state/subagentRuntime";
import { notificationChildThreadId } from "@t3tools/client-runtime/state/thread-execution";
import type {
  OrchestrationV2Notification,
  OrchestrationV2NotificationSource,
  OrchestrationV2Subagent,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export function isSubagentNotificationSource(source: OrchestrationV2NotificationSource) {
  return (
    (source.kind === "delegated_task" && source.taskIds.length > 0) ||
    notificationChildThreadId(source) !== undefined
  );
}

export function findNotifiedSubagent(
  subagents: ReadonlyArray<OrchestrationV2Subagent>,
  source: OrchestrationV2NotificationSource,
) {
  if (source.kind === "delegated_task") {
    const task = subagents.find((agent) => source.taskIds.includes(agent.id));
    if (task) return task;
  }
  const childThreadId = notificationChildThreadId(source);
  return childThreadId === undefined
    ? null
    : (subagents.find((agent) => agent.childThreadId === childThreadId) ?? null);
}

export function subagentResumedSince(
  agent: Pick<OrchestrationV2Subagent, "status" | "startedAt">,
  notifiedAt: string,
) {
  if (isActiveSubagentStatus(agent.status)) return true;
  return (
    agent.startedAt !== null && DateTime.toEpochMillis(agent.startedAt) > Date.parse(notifiedAt)
  );
}

const NOTIFICATION_OUTCOME_STATUS = {
  completed: "completed",
  failed: "failed",
  cancelled: "cancelled",
  updated: null,
  unknown: null,
} as const satisfies Record<
  OrchestrationV2Notification["outcome"],
  OrchestrationV2Subagent["status"] | null
>;

export function resolveSubagentNotificationCard({
  agent,
  notification,
  createdAt,
}: {
  readonly agent: OrchestrationV2Subagent | null;
  readonly notification: OrchestrationV2Notification;
  readonly createdAt: string;
}) {
  if (agent === null) return null;
  const outcomeStatus = NOTIFICATION_OUTCOME_STATUS[notification.outcome];
  const resumed = outcomeStatus !== null && subagentResumedSince(agent, createdAt);
  return {
    resumed,
    subagent: {
      ...agent,
      status: !resumed && outcomeStatus !== null ? outcomeStatus : agent.status,
      result: agent.result?.trim()
        ? agent.result
        : notification.detail?.trim() || notification.summary,
      childThreadId: agent.childThreadId ?? notificationChildThreadId(notification.source) ?? null,
    },
  };
}

export function formatNotificationTimestamp(createdAt: string) {
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime())
    ? null
    : date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
