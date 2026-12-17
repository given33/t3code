import {
  deriveTimelineMinimapItems as deriveItems,
  resolveTimelineMinimapPreview as resolvePreview,
  timelineMinimapPlainText,
  type TimelineMinimapItem,
} from "@t3tools/shared/timelineMinimap";
import { renderCodexDirectivesForCopy } from "~/markdown/markdownText";
import { markdownTree } from "~/markdown/wordsHast";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

export type { TimelineMinimapItem };

export function deriveTimelineMinimapItems(rows: readonly MessagesTimelineRow[]) {
  return deriveItems(rows, (row) => (row.kind === "message" ? row.message : null));
}

export function markdownPlainText(
  markdown: string,
  options?: { escapeHtml?: boolean; singleTilde?: boolean },
): string {
  return timelineMinimapPlainText(markdownTree(renderCodexDirectivesForCopy(markdown), options));
}

export function resolveTimelineMinimapPreview(item: TimelineMinimapItem | null) {
  return resolvePreview(item, markdownPlainText);
}
