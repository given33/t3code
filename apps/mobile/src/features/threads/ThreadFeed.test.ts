import { INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE } from "@t3tools/client-runtime/state/threads";
import { describe, expect, it } from "vite-plus/test";
import { feedHistoryTransition } from "./ThreadFeed.logic";

const event = {
  type: "intent-up",
  viewport: {
    scrollOffset: 10,
    viewportSize: 500,
    contentSize: 5000,
    timestampMs: 10,
    suppressed: false,
  },
  boundary: { hasMoreHistory: true, loading: false, error: null, leadingItemId: "first", gaps: [] },
} as const;

describe("feed history while dragging", () => {
  it("does not begin requesting until release, then deduplicates momentum end", () => {
    const held = feedHistoryTransition(INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE, event, true);
    expect(held).toMatchObject({ pending: true, effect: null, state: { phase: "idle" } });
    const released = feedHistoryTransition(held.state, event, false);
    expect(released.effect?.target).toEqual({ kind: "top" });
    expect(feedHistoryTransition(released.state, event, false).effect).toBeNull();
  });
  it("rechecks the current viewport and boundary before prepending", () => {
    const held = feedHistoryTransition(INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE, event, true);
    for (const next of [
      { ...event, viewport: { ...event.viewport, scrollOffset: 3500 } },
      { ...event, viewport: { ...event.viewport, suppressed: true } },
      { ...event, boundary: { ...event.boundary, hasMoreHistory: false } },
      { ...event, boundary: { ...event.boundary, loading: true } },
      { ...event, boundary: { ...event.boundary, error: "offline" } },
    ])
      expect(feedHistoryTransition(held.state, next, false).effect).toBeNull();
  });
});
