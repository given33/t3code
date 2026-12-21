import type { LegendListRef } from "@legendapp/list/react-native";
import type { ThreadFeedRow } from "./pending-thread-feed";

type ThreadFeedEndState = Pick<
  ReturnType<LegendListRef["getState"]>,
  "isAtEnd" | "isFollowingEnd" | "distanceFromEnd"
>;

// LegendList reserves max(anchor space, composer coverage) below the last row.
// Only the uncovered part can absorb keyboard movement without obscuring the reply.
export function resolveThreadFeedKeyboardClearance(anchorSpace: number, coverage: number) {
  "worklet";
  return Math.max(0, anchorSpace - coverage);
}

export function resolveThreadFeedKeyboardImageAnchor(input: {
  readonly prompts: ReadonlyArray<{ readonly id: string; readonly rowIndex: number }>;
  readonly hasHistory: boolean;
  readonly composerLift: number;
  readonly viewportHeight: number;
  readonly topInset: number;
  readonly bottomInset: number;
  readonly imageWidth: number;
}) {
  const [first] = input.prompts;
  if (input.hasHistory || input.prompts.length !== 1 || first?.rowIndex !== 0) return null;
  if (input.composerLift <= 0 || input.viewportHeight <= 0) return null;
  // Use the composer's full lift. The feed lift falls to zero as the thumbnail frees space.
  const available = input.viewportHeight - input.topInset - input.bottomInset - input.composerLift;
  return available < input.imageWidth ? first.id : null;
}

export function resolveThreadFeedKeyboardStart(input: {
  readonly event: "focus" | "start";
  readonly opening: boolean;
  readonly visible: boolean;
  readonly armed: boolean;
  readonly startRequested: boolean;
}) {
  const opening = input.event === "start" || input.opening;
  if (!input.armed || input.startRequested) return { opening, timing: "none" } as const;
  if (input.event === "focus" && input.visible) return { opening, timing: "immediate" } as const;
  return { opening, timing: opening ? "next-frame" : "none" } as const;
}

export function shouldScrollThreadFeedOnInput(
  state: ThreadFeedEndState,
  reason: "keyboard-start" | "keyboard-end" | "composer-focus" | "edit",
) {
  const awayFromEnd = state.distanceFromEnd > 2;
  // The iOS chat scroll view owns the entire lift when already following the tail.
  if (reason === "composer-focus") return awayFromEnd && !state.isFollowingEnd;
  if (reason === "keyboard-start") return !state.isAtEnd || awayFromEnd;
  if (reason === "keyboard-end") return awayFromEnd;
  return awayFromEnd && !state.isAtEnd && !state.isFollowingEnd;
}

export function resolveThreadFeedDisclosureMode(input: {
  readonly state: Pick<ThreadFeedEndState, "isAtEnd" | "isFollowingEnd">;
  readonly expanding: boolean;
  readonly anchorIndex: number | undefined;
  readonly latestRunId: string | undefined;
  readonly rows: ReadonlyArray<
    | { readonly type: "message"; readonly message: { readonly role: string } }
    | { readonly type: Exclude<ThreadFeedRow["type"], "message">; readonly runId?: string | null }
  >;
}) {
  if (input.state.isAtEnd || input.state.isFollowingEnd) return "keep-end";
  const { anchorIndex, rows } = input;
  if (!input.expanding || anchorIndex === undefined) return "anchor-row";
  const row = rows[anchorIndex];
  if (!row || row.type === "message") return "anchor-row";
  if (row.runId != null && row.runId === input.latestRunId) return "scroll-to-end";
  const lastTurn = rows.findLastIndex(
    (entry) =>
      entry.type === "run-fold" || (entry.type === "message" && entry.message.role === "user"),
  );
  return lastTurn >= 0 && anchorIndex >= lastTurn ? "scroll-to-end" : "anchor-row";
}

export interface ThreadWorkGroupScrollPosition {
  readonly rowId: string;
  readonly offsetWithinRow: number;
  readonly scrollOffset: number;
}

export function resolveThreadWorkGroupInitialScroll(
  rows: ReadonlyArray<{ readonly id: string }>,
  position: ThreadWorkGroupScrollPosition | undefined,
) {
  const index = position ? rows.findIndex((row) => row.id === position.rowId) : -1;
  return index >= 0 && position ? { index, viewOffset: -position.offsetWithinRow } : undefined;
}

export function resolveThreadFeedSubmissionAnchor<AnchorId>(input: {
  readonly currentAnchorMessageId: AnchorId | null;
  readonly submittedMessageId: AnchorId;
  readonly hasStartedTurn: boolean;
  readonly hasUserMessage: boolean;
  readonly queuedMessageCount: number;
  readonly deliveryDeferred: boolean;
}): AnchorId | null {
  // Keeping the first message's anchor holds a short thread in place; a follow-up never anchors.
  if (input.currentAnchorMessageId !== null) {
    return input.currentAnchorMessageId;
  }

  if (input.deliveryDeferred || input.hasStartedTurn || input.hasUserMessage) {
    return null;
  }

  return input.queuedMessageCount > 0 ? null : input.submittedMessageId;
}

export interface ThreadFeedReflowAnchor {
  readonly key: string;
  /** How far into the row the reading line falls, as a fraction of its height. */
  readonly ratio: number;
  readonly size: number;
}

/** The visible row under the reading line (in item positions) and the line's place in it. */
export function resolveThreadFeedReflowAnchor(
  rows: ReadonlyArray<{ readonly id: string }>,
  state: Pick<
    ReturnType<LegendListRef["getState"]>,
    "start" | "end" | "positionAtIndex" | "sizeAtIndex"
  >,
  readingLine: number,
): ThreadFeedReflowAnchor | undefined {
  for (let index = state.start; index <= state.end; index++) {
    const row = rows[index];
    const position = state.positionAtIndex(index);
    const size = state.sizeAtIndex(index);
    if (!row || position === undefined || !size) continue;
    if (readingLine >= position && readingLine < position + size) {
      return { key: row.id, ratio: (readingLine - position) / size, size };
    }
  }
  return undefined;
}
