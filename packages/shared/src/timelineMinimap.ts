import {
  assistantCitationsToPlainText,
  collectAssistantCitations,
  splitsSurrogatePair,
} from "./assistantCitations.ts";
import {
  isAttachmentOnlyBootstrapPrompt,
  replaceComposerContextReferences,
} from "./composerContextReferences.ts";
export { timelineMinimapPlainText } from "./timelineMinimapText.ts";

export const TIMELINE_MINIMAP_MIN_ITEMS = 2;
export const TIMELINE_MINIMAP_TARGET_OFFSET = 24;
const TIMELINE_MINIMAP_ITEM_SPACING = 8;
const TIMELINE_MINIMAP_MIN_MARK_SPACING = 5;

export interface TimelineMinimapItem {
  readonly id: string;
  readonly rowIndex: number;
  readonly userText: string | null;
  readonly assistantText: string | null;
}

export function deriveTimelineMinimapItems<Row extends { readonly id: string }>(
  rows: readonly Row[],
  messageForRow: (row: Row) => { readonly role: string; readonly text: string } | null,
): TimelineMinimapItem[] {
  const items: TimelineMinimapItem[] = [];
  let assistantText: string | null = null;
  for (let rowIndex = rows.length - 1; rowIndex >= 0; rowIndex -= 1) {
    const row = rows[rowIndex]!;
    const message = messageForRow(row);
    if (message?.role === "user") {
      items.push({
        id: row.id,
        rowIndex,
        userText: isAttachmentOnlyBootstrapPrompt(message.text) ? "" : message.text,
        assistantText,
      });
      assistantText = null;
    } else if (assistantText === null && message?.role === "assistant" && /\S/.test(message.text)) {
      assistantText = message.text;
    }
  }
  return items.reverse();
}

export function resolveTimelineMinimapNaturalHeight(itemCount: number) {
  return Math.max(1, (itemCount - 1) * TIMELINE_MINIMAP_ITEM_SPACING);
}

export function resolveTimelineMinimapTopPercent(index: number, itemCount: number): number {
  if (itemCount <= 1) return 0;
  return (Math.max(0, Math.min(index, itemCount - 1)) / (itemCount - 1)) * 100;
}

export function resolveTimelineMinimapMarkCount(itemCount: number, railHeight: number): number {
  if (railHeight <= 0) return itemCount;
  const capacity = Math.floor(railHeight / TIMELINE_MINIMAP_MIN_MARK_SPACING) + 1;
  return Math.min(itemCount, Math.max(2, capacity));
}

export function resolveTimelineMinimapMarkIndex(
  itemIndex: number,
  itemCount: number,
  markCount: number,
): number {
  if (markCount >= itemCount) return itemIndex;
  return Math.round((itemIndex / (itemCount - 1)) * (markCount - 1));
}

export function resolveTimelineMinimapIndexFromPointer(input: {
  readonly itemCount: number;
  readonly railTop: number;
  readonly railHeight: number;
  readonly pointerY: number;
}): number | null {
  if (input.itemCount <= 0 || input.railHeight <= 0) return null;
  if (input.itemCount === 1) return 0;
  const progress = Math.max(0, Math.min(1, (input.pointerY - input.railTop) / input.railHeight));
  return Math.round(progress * (input.itemCount - 1));
}

export function resolveTimelineMinimapVisibleRange(state: {
  readonly startBuffered: number | null | undefined;
  readonly endBuffered: number | null | undefined;
  readonly scroll: number;
  readonly scrollLength: number;
  readonly positionAtIndex: (index: number) => number | undefined;
  readonly sizeAtIndex: (index: number) => number | undefined;
}) {
  let start: number | null = null;
  let end: number | null = null;
  if (state.startBuffered == null || state.endBuffered == null || state.startBuffered < 0) {
    return { start, end };
  }
  const bottom = state.scroll + state.scrollLength;
  for (let index = state.startBuffered; index <= state.endBuffered; index += 1) {
    const top = state.positionAtIndex(index);
    const height = state.sizeAtIndex(index);
    if (
      top != null &&
      Number.isFinite(top) &&
      top < bottom &&
      top + Math.max(1, height != null && Number.isFinite(height) ? height : 1) > state.scroll
    ) {
      start ??= index;
      end = index;
    }
  }
  return { start, end };
}

function turnAtOrBefore(rowIndices: readonly number[], row: number): number {
  let low = 0;
  let high = rowIndices.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (rowIndices[middle]! <= row) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

export function resolveTimelineMinimapCurrentIndex(input: {
  readonly visibleStart: number | null | undefined;
  readonly visibleEnd: number | null | undefined;
  readonly rowIndices: readonly number[];
}): number | null {
  const { visibleStart, visibleEnd, rowIndices } = input;
  if (visibleStart == null || visibleEnd == null) return null;
  const preceding = turnAtOrBefore(rowIndices, visibleStart - 1);
  const next = rowIndices[preceding + 1];
  if (next !== undefined && next <= visibleEnd) return preceding + 1;
  return preceding < 0 ? null : preceding;
}

export function resolveTimelineMinimapViewport(
  state: Parameters<typeof resolveTimelineMinimapVisibleRange>[0],
  rowIndices: readonly number[],
) {
  const { start, end } = resolveTimelineMinimapVisibleRange(state);
  const inset = TIMELINE_MINIMAP_TARGET_OFFSET + 1;
  const current = resolveTimelineMinimapVisibleRange({
    ...state,
    scroll: state.scroll + inset,
    scrollLength: state.scrollLength - inset,
  });
  const last = end === null ? -1 : turnAtOrBefore(rowIndices, end);
  return {
    first: start === null || last < 0 ? null : Math.max(0, turnAtOrBefore(rowIndices, start)),
    last: last < 0 ? null : last,
    currentIndex: resolveTimelineMinimapCurrentIndex({
      visibleStart: current.start,
      visibleEnd: current.end,
      rowIndices,
    }),
  };
}

export function resolveTimelineMinimapNavigation(
  items: readonly TimelineMinimapItem[],
  currentIndex: number | null,
  atEnd: boolean,
) {
  const current =
    currentIndex !== null && currentIndex >= 0 && currentIndex < items.length ? currentIndex : null;
  return {
    current,
    previousItem: current === null ? null : (items[current - 1] ?? null),
    nextItem: current === null || atEnd ? null : (items[current + 1] ?? null),
  };
}

type MarkdownPlainText = (
  markdown: string,
  options?: { escapeHtml?: boolean; singleTilde?: boolean },
) => string;

function previewSlice(text: string) {
  return text.slice(0, splitsSurrogatePair(text, 1_500) ? 1_499 : 1_500);
}

function userMessagePreview(text: string, markdownPlainText: MarkdownPlainText) {
  const hidden = new Map<string, string>();
  let code = 0xe000;
  const hide = (literal: string) => {
    while (text.includes(String.fromCharCode(code))) code += 1;
    hidden.set(String.fromCharCode(code), literal.replace(/\s+/g, " ").trim());
    return String.fromCharCode(code++);
  };
  let markdown = replaceComposerContextReferences(text, (reference) => hide(reference.label));
  for (const { source } of collectAssistantCitations(markdown))
    markdown = markdown.replace(source, () => hide(assistantCitationsToPlainText(source)));
  const preview = markdownPlainText(previewSlice(markdown), {
    escapeHtml: true,
    singleTilde: false,
  });
  const line = preview.replace(/[\uE000-\uF8FF]/g, (token) => hidden.get(token) ?? token);
  return line ? previewSlice(line) : null;
}

export function resolveTimelineMinimapPreview(
  item: TimelineMinimapItem | null,
  markdownPlainText: MarkdownPlainText,
): TimelineMinimapItem | null {
  return item === null
    ? null
    : {
        ...item,
        userText:
          item.userText === null ? null : userMessagePreview(item.userText, markdownPlainText),
        assistantText:
          item.assistantText === null
            ? null
            : markdownPlainText(previewSlice(item.assistantText)) || null,
      };
}
