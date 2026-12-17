import { resolveTimelineMinimapNavigation } from "@t3tools/shared/timelineMinimap";
import { resolveMarkdownMinimapPreview } from "@t3tools/shared/timelineMinimapMarkdown";
import { expect, it } from "vite-plus/test";
import { parseMarkdownDocument } from "../../lib/markdownDocument";
import {
  createHistoryScrub,
  historyWaveWidth,
  HISTORY_RAIL_PADDING,
  threadHistoryRail,
  threadHistoryViewport,
} from "./ThreadHistoryNavigation.logic";

const items = Array.from({ length: 5 }, (_, index) => ({
  id: `row-${index}`,
  rowIndex: index,
  userText: `**Question** ${index}`,
  assistantText: `Answer ${index}`,
}));

it("interpolates a double-length Web peak while leaving distant marks short", () => {
  expect([0, 0.5, 1, 1.5, 2, 2.5, 3, 30].map(historyWaveWidth)).toEqual([
    48, 40, 32, 26, 20, 14, 8, 8,
  ]);
});

it("steps from the measured turn, excluding buffered rows behind the header, keyboard and composer", () => {
  const read = (offset: number, threadKey = "thread") =>
    threadHistoryViewport(
      {
        getState: () => ({
          dataKey: "thread",
          scrollLength: 500,
          startBuffered: 0,
          endBuffered: 4,
          positionByKey: () => 0,
          positionAtIndex: (index) => index * 350,
          sizeAtIndex: () => 350,
          distanceFromEnd: 1250 - offset,
        }),
        anchorVisibleContent: (options) => {
          expect(options?.hold).toBe(false);
          return { key: "row-0", offset };
        },
      },
      threadKey,
      items.map((item) => item.rowIndex),
      50,
      150,
    );
  expect(read(0)).toMatchObject({ first: 0, last: 0, currentIndex: 0 });
  const scrolled = read(350)!;
  expect(scrolled).toMatchObject({ first: 1, last: 1, currentIndex: 1 });
  const navigation = resolveTimelineMinimapNavigation(items, scrolled.currentIndex, scrolled.atEnd);
  expect(navigation.previousItem?.id).toBe("row-0");
  expect(navigation.nextItem?.id).toBe("row-2");
  expect(read(1250)?.atEnd).toBe(true);
  expect(read(350, "another-thread")).toBeNull();
  expect(threadHistoryRail(500, 50, 150 + 300, items.length)).toBeNull();
});

it("previews the held turn and commits its stable key once even if history prepends", () => {
  const scrub = createHistoryScrub();
  const touch = (delta: number, horizontal = 0) => ({
    pageY: 100 + delta,
    pageX: 32 + horizontal,
    locationY: HISTORY_RAIL_PADDING + delta,
    touches: [{}],
  });
  const rail = threadHistoryRail(500, 50, 150, items.length)!;
  const start = touch(0);
  expect(scrub.start(items, rail.height, start)?.item.id).toBe("row-0");
  const between = scrub.move(touch(rail.height * 0.1))!;
  expect(between.index).toBe(0);
  expect(between.progress).toBeCloseTo(0.1);
  const middle = touch(rail.height / 2);
  const held = scrub.move(middle)!;
  expect(resolveMarkdownMinimapPreview(held.item, parseMarkdownDocument)).toMatchObject({
    userText: "Question 2",
    assistantText: "Answer 2",
  });
  const prepended = [{ ...items[0]!, id: "prepended" }, ...items];
  expect(scrub.release(middle)).toBe("row-2");
  expect(scrub.release(middle)).toBeNull();
  scrub.start(prepended, rail.height, start);
  expect(scrub.release(start)).toBe("prepended");
  scrub.start(items, rail.height, start);
  expect(scrub.move(touch(2, 30))).toBeNull();
  expect(scrub.release(middle)).toBeNull();
  scrub.start(items, rail.height, start);
  scrub.move({ ...middle, touches: [{}, {}] });
  expect(scrub.release(middle)).toBeNull();
  scrub.start(items, rail.height, start);
  scrub.cancel();
  expect(scrub.release(middle)).toBeNull();
});
