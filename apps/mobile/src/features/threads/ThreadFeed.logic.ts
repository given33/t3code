import {
  transitionThreadHistoryAutoLoad,
  type ThreadHistoryAutoLoadEvent,
  type ThreadHistoryAutoLoadState,
} from "@t3tools/client-runtime/state/threads";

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
