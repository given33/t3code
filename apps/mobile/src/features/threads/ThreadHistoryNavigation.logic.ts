import type { LegendListRef } from "@legendapp/list/react-native";
import {
  deriveTimelineMinimapItems,
  resolveTimelineMinimapIndexFromPointer,
  resolveTimelineMinimapMarkCount,
  resolveTimelineMinimapNaturalHeight,
  resolveTimelineMinimapViewport,
  TIMELINE_MINIMAP_MIN_ITEMS,
  type TimelineMinimapItem,
} from "@t3tools/shared/timelineMinimap";
import { isCompactionCommandFeedEntry, type ThreadFeedRow } from "./pending-thread-feed";

export function threadHistoryItems(rows: readonly ThreadFeedRow[]) {
  return deriveTimelineMinimapItems(rows, (row) =>
    row.type === "message" && !isCompactionCommandFeedEntry(row) ? row.message : null,
  );
}

export function threadHistoryGutter(
  count: number,
  inset: number,
  horizontalPadding: number,
  pad = false,
) {
  if (count < TIMELINE_MINIMAP_MIN_ITEMS) return null;
  return { pad, inset, width: Math.min(horizontalPadding, pad ? 44 : 20) };
}

export const HISTORY_BUTTON_HEIGHT = 36;
export const HISTORY_RAIL_PADDING = 10;

export function historyWaveWidth(distance: number) {
  "worklet";
  if (distance <= 1) return 48 - 16 * distance;
  if (distance < 3) return 32 - 12 * (distance - 1);
  return 8;
}

type HistoryTouch = {
  readonly pageX: number;
  readonly pageY: number;
  readonly locationY: number;
  readonly touches: readonly unknown[];
};

export function createHistoryScrub() {
  let drag: {
    readonly items: readonly TimelineMinimapItem[];
    readonly startX: number;
    readonly startY: number;
    readonly railTop: number;
    readonly railHeight: number;
  } | null = null;

  const cancel = () => {
    drag = null;
    return null;
  };
  const move = ({ pageX, pageY, touches }: HistoryTouch) => {
    if (!drag) return null;
    const horizontal = Math.abs(pageX - drag.startX);
    if (touches.length > 1 || (horizontal > 12 && horizontal > Math.abs(pageY - drag.startY))) {
      return cancel();
    }
    const index = resolveTimelineMinimapIndexFromPointer({
      itemCount: drag.items.length,
      railTop: drag.railTop,
      railHeight: drag.railHeight,
      pointerY: pageY,
    });
    if (index === null) return cancel();
    const progress = Math.max(0, Math.min(1, (pageY - drag.railTop) / drag.railHeight));
    return { index, progress, item: drag.items[index]! };
  };
  return {
    start(items: readonly TimelineMinimapItem[], railHeight: number, touch: HistoryTouch) {
      drag = {
        items,
        railHeight,
        startX: touch.pageX,
        startY: touch.pageY,
        railTop: touch.pageY - touch.locationY + HISTORY_RAIL_PADDING,
      };
      return move(touch);
    },
    move,
    cancel,
    release(touch: HistoryTouch) {
      const target = move(touch);
      cancel();
      return target?.item.id ?? null;
    },
  };
}

export function threadHistoryRail(
  height: number,
  top: number,
  bottom: number,
  count: number,
  pad = false,
) {
  const available = height - top - bottom;
  const buttonHeight = pad ? 44 : HISTORY_BUTTON_HEIGHT;
  const reserve = 2 * (buttonHeight + HISTORY_RAIL_PADDING + 4);
  if (available < reserve + 24 || count < TIMELINE_MINIMAP_MIN_ITEMS) return null;
  const natural = resolveTimelineMinimapNaturalHeight(count) * 1.5;
  const maxHeight = Math.min(available - reserve, pad ? 640 : 400);
  const rail = Math.min(Math.max(pad ? 120 : 64, natural), maxHeight);
  return {
    height: rail,
    top: top + (available - rail) / 2,
    buttonHeight,
    markCount: pad
      ? Math.min(count, Math.floor(rail / 8) + 1)
      : resolveTimelineMinimapMarkCount(count, rail),
    previewHeight: Math.min(120, available - 8),
  };
}

type HistoryListState = Pick<
  ReturnType<LegendListRef["getState"]>,
  | "dataKey"
  | "startBuffered"
  | "endBuffered"
  | "scrollLength"
  | "positionAtIndex"
  | "sizeAtIndex"
  | "positionByKey"
  | "distanceFromEnd"
>;

export function threadHistoryViewport(
  list: Pick<LegendListRef, "anchorVisibleContent"> & { getState(): HistoryListState },
  threadKey: string,
  rowIndices: readonly number[],
  top: number,
  bottom: number,
) {
  const state = list.getState();
  if (state.dataKey !== threadKey) return null;
  const anchor = list.anchorVisibleContent({ hold: false });
  const position = anchor && state.positionByKey(anchor.key);
  const scrollLength = state.scrollLength - top - bottom;
  if (!anchor || position === undefined || scrollLength <= 0) return null;
  return {
    ...resolveTimelineMinimapViewport(
      {
        startBuffered: state.startBuffered,
        endBuffered: state.endBuffered,
        scroll: position + anchor.offset + top,
        scrollLength,
        positionAtIndex: state.positionAtIndex,
        sizeAtIndex: state.sizeAtIndex,
      },
      rowIndices,
    ),
    atEnd: state.distanceFromEnd <= 1,
  };
}
