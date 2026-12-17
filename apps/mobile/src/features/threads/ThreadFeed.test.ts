import { INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE } from "@t3tools/client-runtime/state/threads";
import { RunId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import type {
  ThreadFeedActivity,
  ThreadFeedEntry,
} from "@t3tools/client-runtime/work-log/thread-feed";
import { feedHistoryTransition, latestSubagentCards, threadFeedOpening } from "./ThreadFeed.logic";
import { resolveMarkdownMinimapPreview } from "@t3tools/shared/timelineMinimapMarkdown";
import { parseMarkdownDocument } from "../../lib/markdownDocument";
import { threadHistoryGutter, threadHistoryRail } from "./ThreadHistoryNavigation.logic";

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

describe("visible delegated task cards", () => {
  const task = (subagentId: string, childThreadId: string) => ({
    type: "subagent",
    origin: "app_owned",
    title: "Review",
    subagentId,
    childThreadId,
  });
  const receipt = (taskId: string, childThreadId?: string) => ({
    type: "notification",
    outcome: "completed",
    source: { kind: "delegated_task", taskIds: [taskId], childThreadId },
  });
  const group = (runId: string, ...items: object[]) =>
    ({
      type: "activity-group",
      id: `group-${runId}`,
      createdAt: "2026-12-17T18:38:01.822Z",
      runId: RunId.make(runId),
      activities: items.map((item) => ({ projectedItem: { item } }) as ThreadFeedActivity),
    }) as ThreadFeedEntry;

  it("shows only the latest card for a continuation and its two completion receipts", () => {
    const first = group("run", receipt("first", "child"));
    const resumed = group("run", task("second", "child"));
    const message = { type: "message" } as ThreadFeedEntry;
    const last = group("run", receipt("second", "child"));
    expect(latestSubagentCards([first, resumed])).toEqual([resumed]);
    expect(latestSubagentCards([first, resumed, message, last])).toEqual([message, last]);
  });

  it("keeps other members, earlier turns and unrelated notifications intact", () => {
    const earlier = group("previous", receipt("old", "child"));
    const siblings = group("run", task("one", "child"), task("two", "other"));
    const notice = group("run", { type: "notification", source: { kind: "system" } });
    const last = group("run", receipt("one"));
    const rows = [earlier, siblings, notice];
    expect(latestSubagentCards(rows)).toBe(rows);
    expect(latestSubagentCards([...rows, last])).toEqual([
      earlier,
      group("run", task("two", "other")),
      notice,
      last,
    ]);
    expect(latestSubagentCards(rows)).toBe(rows);
  });
});

describe("Magpie thread opening", () => {
  const target = {
    embedded: true,
    splitLayout: false,
    hasFeed: true,
    hasPresentedRows: true,
    loading: false,
    threadKey: "host:b",
    landedListKey: "host:a",
  };

  it("covers both the remote wait and initial placement until the selected feed lands", () => {
    const waiting = { ...target, hasFeed: false, hasPresentedRows: false, loading: true };
    expect(threadFeedOpening(waiting)).toEqual({
      settling: false,
      showImmediately: false,
      showPlaceholder: true,
    });
    for (const landedListKey of [null, "host:a", "other:b", "host:c"]) {
      expect(threadFeedOpening({ ...target, landedListKey })).toEqual({
        settling: true,
        showImmediately: true,
        showPlaceholder: true,
      });
    }
    expect(threadFeedOpening({ ...target, landedListKey: target.threadKey })).toMatchObject({
      settling: false,
      showPlaceholder: false,
    });
  });

  it("preserves empty, pending and standalone views and split pane measurement", () => {
    const empty = { ...target, hasFeed: false, hasPresentedRows: false };
    expect(threadFeedOpening(empty).showPlaceholder).toBe(false);
    expect(threadFeedOpening({ ...target, hasFeed: false, loading: true }).showPlaceholder).toBe(
      false,
    );
    expect(threadFeedOpening({ ...target, embedded: false })).toEqual({
      settling: true,
      showImmediately: false,
      showPlaceholder: false,
    });
    expect(threadFeedOpening({ ...target, splitLayout: true }).showImmediately).toBe(false);
  });
});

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

describe("Magpie history navigation", () => {
  it("keeps the history overlay inside the existing padding, including landscape safe areas", () => {
    expect(threadHistoryGutter(1, 0, 16)).toBeNull();
    for (const [inset, padding] of [
      [0, 16],
      [0, 20],
      [59, 16],
      [20, 144],
    ] as const) {
      const gutter = threadHistoryGutter(10, inset, padding)!;
      expect(gutter.pad).toBe(false);
      expect(gutter.inset).toBe(inset);
      expect(gutter.width).toBeGreaterThanOrEqual(16);
      expect(gutter.inset + gutter.width).toBeLessThanOrEqual(inset + padding);
    }
  });

  it("centers the iPad rail and halves sparse and dense mark spacing", () => {
    expect(threadHistoryGutter(10, 12, 90, true)).toEqual({ pad: true, inset: 12, width: 44 });
    expect(threadHistoryGutter(10, 0, 16, true)?.width).toBe(16);
    const short = threadHistoryRail(834, 68, 140, 5, true)!;
    expect(short.height / (short.markCount - 1)).toBe(30);
    expect(short.top + short.height / 2).toBe((68 + 834 - 140) / 2);
    const typical = threadHistoryRail(820, 68, 140, 11, true)!;
    expect(typical.height / (typical.markCount - 1)).toBe(12);
    const long = threadHistoryRail(1024, 68, 140, 500, true)!;
    expect(long.height).toBe(640);
    expect(long.height / (long.markCount - 1)).toBe(8);
    const clearance = long.top - long.buttonHeight - 10 - 68;
    expect(clearance).toBeGreaterThan(0);
    expect(1024 - 140 - (long.top + long.height + long.buttonHeight + 10)).toBe(clearance);
    expect(threadHistoryRail(800, 68, 500, 50, true)!.height).toBe(116);
    expect(threadHistoryRail(800, 68, 600, 50, true)).toBeNull();
  });

  it("keeps the rail inside the lifted viewport", () => {
    expect(threadHistoryRail(800, 80, 140, 3)!.height).toBeGreaterThan(24);
    expect(threadHistoryRail(800, 80, 140, 100)!.height).toBeGreaterThan(320);
    const rail = threadHistoryRail(800, 360, 140, 10_000);
    expect(rail).not.toBeNull();
    expect(rail!.top).toBeGreaterThan(360);
    expect(rail!.top + rail!.height).toBeLessThan(660);
    expect(threadHistoryRail(500, 360, 140, 10_000)).toBeNull();
  });

  it("previews the Markdown that native messages show without leaking link targets or markup", () => {
    const preview = resolveMarkdownMinimapPreview(
      {
        id: "first",
        rowIndex: 1,
        userText: "**Check** [file](src/a.ts) in 2~3 or 4~5 days",
        assistantText: "> [!NOTE]\n> See `test`.\n\n" + "x".repeat(1500),
      },
      parseMarkdownDocument,
    );
    expect(preview?.userText).toBe("Check file in 2~3 or 4~5 days");
    expect(preview?.assistantText).toMatch(/^See test\. x+$/);
    expect(preview?.assistantText?.length).toBeLessThanOrEqual(1500);
  });
});
