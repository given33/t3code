import { describe, expect, it } from "vite-plus/test";
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "./composerContextReferences.ts";
import {
  deriveTimelineMinimapItems,
  resolveTimelineMinimapIndexFromPointer,
  resolveTimelineMinimapMarkCount,
  resolveTimelineMinimapMarkIndex,
  resolveTimelineMinimapNavigation,
  resolveTimelineMinimapViewport,
} from "./timelineMinimap.ts";

describe("timeline minimap", () => {
  it("keeps physical row indices and only the last nonblank reply before each user", () => {
    const rows = [
      { id: "orphan", role: "assistant", text: "previous page" },
      { id: "first", role: "user", text: "question" },
      { id: "progress", role: "assistant", text: "working" },
      { id: "work" },
      { id: "reply", role: "assistant", text: "answer" },
      { id: "empty", role: "assistant", text: "  " },
      { id: "image", role: "user", text: ATTACHMENT_ONLY_BOOTSTRAP_PROMPT },
      { id: "last", role: "user", text: "follow up" },
    ];
    const items = deriveTimelineMinimapItems(rows, (row) => (row.role ? row : null));
    expect(items).toEqual([
      { id: "first", rowIndex: 1, userText: "question", assistantText: "answer" },
      { id: "image", rowIndex: 6, userText: "", assistantText: null },
      { id: "last", rowIndex: 7, userText: "follow up", assistantText: null },
    ]);
    expect(resolveTimelineMinimapNavigation(items, 1, false)).toMatchObject({
      previousItem: items[0],
      nextItem: items[2],
    });
    expect(resolveTimelineMinimapNavigation(items, 1, true).nextItem).toBeNull();
  });

  it("compresses thousands of turns without snapping touch hits to the displayed marks", () => {
    const count = 10_001;
    const marks = resolveTimelineMinimapMarkCount(count, 200);
    expect(marks).toBe(41);
    const hit = (pointerY: number) =>
      resolveTimelineMinimapIndexFromPointer({
        itemCount: count,
        railTop: 10,
        railHeight: 200,
        pointerY,
      });
    expect([hit(-50), hit(110), hit(111), hit(999)]).toEqual([0, 5000, 5050, 10000]);
    expect(resolveTimelineMinimapMarkIndex(5000, count, marks)).toBe(
      resolveTimelineMinimapMarkIndex(5050, count, marks),
    );
  });

  it("lights long replies and skips the preceding sliver left by a jump", () => {
    const positions = [0, 60, 100, 2100, 2150, 2250];
    const read = (scroll: number) =>
      resolveTimelineMinimapViewport(
        {
          startBuffered: 0,
          endBuffered: 4,
          scroll,
          scrollLength: 250,
          positionAtIndex: (index) => positions[index],
          sizeAtIndex: (index) => positions[index + 1]! - positions[index]!,
        },
        [0, 1, 3, 4],
      );
    expect(read(1000)).toEqual({ first: 1, last: 1, currentIndex: 1 });
    expect(read(2076)).toEqual({ first: 1, last: 3, currentIndex: 2 });
    expect(read(2126)).toEqual({ first: 2, last: 3, currentIndex: 3 });
    expect(read(2250)).toEqual({ first: null, last: null, currentIndex: null });
  });
});
