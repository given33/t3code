import {
  transitionThreadHistoryAutoLoad,
  type ThreadHistoryAutoLoadEvent,
  type ThreadHistoryAutoLoadState,
} from "@t3tools/client-runtime/state/threads";
import type { ThreadFeedEntry } from "@t3tools/client-runtime/work-log/thread-feed";

export function latestSubagentCards(rows: readonly ThreadFeedEntry[]) {
  const tasks = new Set<string>();
  const children = new Set<string>();
  let result: ThreadFeedEntry[] | undefined;
  for (let index = rows.length - 1; index >= 0; index--) {
    const row = rows[index]!;
    if (row.type !== "activity-group") continue;
    const first = row.activities[0]?.projectedItem.item;
    if (first?.type !== "notification" && first?.type !== "subagent") continue;
    const retained = row.activities.filter(({ projectedItem: { item } }) => {
      const source = item.type === "notification" ? item.source : undefined;
      const agent = item.type === "subagent" && item.origin === "app_owned" ? item : undefined;
      const receipt =
        source?.kind === "delegated_task" && source.taskIds.length <= 1 ? source : undefined;
      if (!agent && !receipt) return true;
      const taskId = agent?.subagentId ?? receipt?.taskIds[0];
      const childId = agent?.childThreadId ?? receipt?.childThreadId;
      const childKey = childId && row.runId ? JSON.stringify([row.runId, childId]) : undefined;
      const duplicate = (taskId && tasks.has(taskId)) || (childKey && children.has(childKey));
      if (taskId) tasks.add(taskId);
      if (childKey) children.add(childKey);
      return !duplicate;
    });
    if (retained.length === row.activities.length) continue;
    result ??= rows.slice();
    if (retained.length === 0) result.splice(index, 1);
    else result[index] = { ...row, activities: retained };
  }
  return result ?? rows;
}

export function threadFeedOpening(input: {
  readonly embedded: boolean;
  readonly splitLayout: boolean;
  readonly hasFeed: boolean;
  readonly hasPresentedRows: boolean;
  readonly loading: boolean;
  readonly threadKey: string;
  readonly landedListKey: string | null;
}) {
  const settling = input.hasFeed && input.landedListKey !== input.threadKey;
  return {
    settling,
    showImmediately: input.embedded && !input.splitLayout && input.hasFeed,
    showPlaceholder: input.embedded && (settling || (input.loading && !input.hasPresentedRows)),
  };
}

export function feedHistoryTransition(
  state: ThreadHistoryAutoLoadState,
  event: ThreadHistoryAutoLoadEvent,
  dragging: boolean,
) {
  const next = transitionThreadHistoryAutoLoad(state, event);
  if (dragging && next.effect?.target.kind === "top") {
    return { state, effect: null, pending: true };
  }
  return { ...next, pending: false };
}
