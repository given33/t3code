import { describe, expect, it } from "vite-plus/test";
import {
  resolveThreadFeedDisclosureMode,
  resolveThreadFeedKeyboardClearance,
  resolveThreadFeedKeyboardImageAnchor,
  resolveThreadFeedKeyboardStart,
  resolveThreadFeedReflowAnchor,
  resolveThreadFeedSubmissionAnchor,
  shouldScrollThreadFeedOnInput,
} from "./thread-feed-scroll-position";

it("uses the first turn's empty space before lifting the conversation over the keyboard", () => {
  const keyboardHeight = 346;
  const composerReservation = 104;
  const lift = (anchorSpace: number, covered: number) => {
    const clearance = resolveThreadFeedKeyboardClearance(anchorSpace, covered);
    return Math.max(0, keyboardHeight - composerReservation - clearance);
  };
  expect(lift(530, 220)).toBe(0);
  expect(lift(380, 220)).toBe(82);
  expect(lift(380, 270)).toBe(132);
  expect(lift(130, 220)).toBe(242);
  expect(lift(0, 220)).toBe(242);
});

it("recovers the opening image in a reopened turn without anchoring a history page", () => {
  const turn = {
    prompts: [{ id: "first", rowIndex: 0 }],
    hasHistory: false,
    composerLift: 392,
    viewportHeight: 834,
    topInset: 84,
    bottomInset: 200,
    imageWidth: 480,
  };
  expect(resolveThreadFeedKeyboardImageAnchor(turn)).toBe("first");
  expect(resolveThreadFeedKeyboardImageAnchor({ ...turn, composerLift: 0 })).toBeNull();
  expect(resolveThreadFeedKeyboardImageAnchor({ ...turn, viewportHeight: 1210 })).toBeNull();
  expect(resolveThreadFeedKeyboardImageAnchor({ ...turn, hasHistory: true })).toBeNull();
  expect(
    resolveThreadFeedKeyboardImageAnchor({
      ...turn,
      prompts: [...turn.prompts, { id: "follow-up", rowIndex: 2 }],
    }),
  ).toBeNull();
});

describe("resolveThreadFeedKeyboardStart", () => {
  const initial = { opening: false, visible: false, armed: false, startRequested: false };

  it("remembers a keyboard start before focus and requests only the first available frame", () => {
    const start = resolveThreadFeedKeyboardStart({ ...initial, event: "start" });
    expect(start).toEqual({ opening: true, timing: "none" });
    const focused = { ...initial, opening: start.opening, armed: true };
    expect(resolveThreadFeedKeyboardStart({ ...focused, event: "focus" }).timing).toBe(
      "next-frame",
    );
    for (const event of ["focus", "start"] as const) {
      expect(
        resolveThreadFeedKeyboardStart({ ...focused, event, startRequested: true }).timing,
      ).toBe("none");
    }
  });

  it("waits for start when focus arrives first and scrolls immediately if already visible", () => {
    const focused = { ...initial, armed: true, event: "focus" } as const;
    expect(resolveThreadFeedKeyboardStart(focused).timing).toBe("none");
    expect(resolveThreadFeedKeyboardStart({ ...focused, event: "start" }).timing).toBe(
      "next-frame",
    );
    expect(resolveThreadFeedKeyboardStart({ ...focused, visible: true }).timing).toBe("immediate");
    expect(
      resolveThreadFeedKeyboardStart({ ...focused, opening: true, visible: true }).timing,
    ).toBe("immediate");
  });
});

describe("shouldScrollThreadFeedOnInput", () => {
  const lifted = { isAtEnd: true, isFollowingEnd: true, distanceFromEnd: 2 };
  const reading = { isAtEnd: false, isFollowingEnd: false, distanceFromEnd: 120 };

  it("only repositions history on embedded composer focus, leaving native lift in progress alone", () => {
    expect(shouldScrollThreadFeedOnInput(reading, "composer-focus")).toBe(true);
    expect(
      shouldScrollThreadFeedOnInput({ ...reading, distanceFromEnd: 1 }, "composer-focus"),
    ).toBe(false);
    expect(
      shouldScrollThreadFeedOnInput({ ...lifted, distanceFromEnd: 240 }, "composer-focus"),
    ).toBe(false);
    expect(shouldScrollThreadFeedOnInput(lifted, "composer-focus")).toBe(false);
  });

  it("leaves a precise native lift alone and repairs an inset missed by the keyboard", () => {
    const missed = { ...lifted, distanceFromEnd: 300 };
    for (const reason of ["keyboard-start", "keyboard-end"] as const) {
      expect(shouldScrollThreadFeedOnInput(lifted, reason)).toBe(false);
      expect(shouldScrollThreadFeedOnInput(missed, reason)).toBe(true);
      expect(shouldScrollThreadFeedOnInput(reading, reason)).toBe(true);
    }
    const nearEnd = { ...reading, distanceFromEnd: 1 };
    expect(shouldScrollThreadFeedOnInput(nearEnd, "keyboard-start")).toBe(true);
    expect(shouldScrollThreadFeedOnInput(nearEnd, "keyboard-end")).toBe(false);
  });

  it("returns from history on an edit without restarting an ongoing follow", () => {
    expect(shouldScrollThreadFeedOnInput(reading, "edit")).toBe(true);
    expect(shouldScrollThreadFeedOnInput({ ...reading, isFollowingEnd: true }, "edit")).toBe(false);
    expect(shouldScrollThreadFeedOnInput({ ...reading, isAtEnd: true }, "edit")).toBe(false);
    expect(shouldScrollThreadFeedOnInput({ ...reading, distanceFromEnd: 2 }, "edit")).toBe(false);
  });
});

describe("resolveThreadFeedDisclosureMode", () => {
  const reading = {
    state: { isAtEnd: false, isFollowingEnd: false },
    expanding: true,
    latestRunId: "latest",
    anchorIndex: 0,
    rows: [
      { type: "run-fold", runId: "old" },
      { type: "work-toggle", runId: "old" },
      { type: "activity-group", runId: "old" },
      { type: "message", message: { role: "user" } },
      { type: "run-fold", runId: "latest" },
      { type: "work-toggle", runId: "latest" },
      { type: "activity-group", runId: null },
      { type: "message", message: { role: "assistant" } },
    ],
  } as const;

  it("keeps the end through both expansion and collapse, including a completed turn", () => {
    for (const expanding of [true, false]) {
      for (const state of [
        { isAtEnd: true, isFollowingEnd: false },
        { isAtEnd: false, isFollowingEnd: true },
      ]) {
        expect(resolveThreadFeedDisclosureMode({ ...reading, expanding, state })).toBe("keep-end");
      }
    }
  });

  it("returns only for expansion of the latest fold, work group or runless detail", () => {
    for (const anchorIndex of [4, 5, 6]) {
      const input = { ...reading, anchorIndex };
      expect(resolveThreadFeedDisclosureMode(input)).toBe("scroll-to-end");
      expect(resolveThreadFeedDisclosureMode({ ...input, expanding: false })).toBe("anchor-row");
    }
    expect(
      resolveThreadFeedDisclosureMode({ ...reading, anchorIndex: 4, latestRunId: undefined }),
    ).toBe("scroll-to-end");
  });

  it("recognizes a live run across a steer and leaves older or missing rows in place", () => {
    const rows = [...reading.rows, { type: "message", message: { role: "user" } }] as const;
    expect(resolveThreadFeedDisclosureMode({ ...reading, rows, anchorIndex: 5 })).toBe(
      "scroll-to-end",
    );
    for (const anchorIndex of [0, 1, 2, undefined]) {
      expect(resolveThreadFeedDisclosureMode({ ...reading, anchorIndex })).toBe("anchor-row");
    }
  });
});

describe("resolveThreadFeedSubmissionAnchor", () => {
  it("anchors the first user message in a thread", () => {
    expect(
      resolveThreadFeedSubmissionAnchor({
        currentAnchorMessageId: null,
        submittedMessageId: "first-message",
        hasStartedTurn: false,
        hasUserMessage: false,
        deliveryDeferred: false,
        queuedMessageCount: 0,
      }),
    ).toBe("first-message");
  });

  // regression: #7897 stop pushing follow-up messages to the top
  it("does not anchor a thread that has already started a turn", () => {
    expect(
      resolveThreadFeedSubmissionAnchor({
        currentAnchorMessageId: null,
        submittedMessageId: "second-message",
        hasStartedTurn: true,
        hasUserMessage: false,
        deliveryDeferred: false,
        queuedMessageCount: 0,
      }),
    ).toBeNull();
  });
});

describe("resolveThreadFeedReflowAnchor", () => {
  const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const positions = [0, 100, 2100];
  const sizes = [100, 2000, 50];
  const state = {
    start: 0,
    end: 2,
    positionAtIndex: (index: number) => positions[index]!,
    sizeAtIndex: (index: number) => sizes[index]!,
  };

  // regression: #45206 width changes anchor the passage under the reading line, not a row's top
  it("anchors the reading line's place inside a long row whose top is off screen", () => {
    expect(resolveThreadFeedReflowAnchor(rows, state, 1600)).toEqual({
      key: "b",
      ratio: 0.75,
      size: 2000,
    });
  });

  it("finds no anchor when the reading line is past the visible rows", () => {
    expect(resolveThreadFeedReflowAnchor(rows, state, 2150)).toBeUndefined();
  });
});
