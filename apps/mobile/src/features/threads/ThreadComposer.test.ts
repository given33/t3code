import { describe, expect, it, vi } from "vite-plus/test";
import {
  composerDraftActions,
  composerKeyboardStickyEnabled,
  composerSendMenu,
} from "./ThreadComposer.logic";
import { resolveComposerSendPresentation } from "./composerSendPresentation";

const draft = {
  text: "  ",
  attachmentCount: 0,
  canStopThread: true,
  queuedEdit: null,
  embed: { embeddedMode: "magpie-omni", bottomTabInset: 0 },
} as const;
const running = {
  running: true,
  editingQueuedMessage: false,
  followUpBehavior: "queue",
  canSteer: true,
  deliveryDeferred: false,
} as const;

describe("embedded running composer", () => {
  it("keeps the chat at the bottom when a terminal or external input owns the keyboard", () => {
    const input = {
      embedded: true,
      terminalOpen: false,
      composerFocused: true,
      platformEnabled: true,
    };
    expect(composerKeyboardStickyEnabled(input)).toBe(true);
    expect(composerKeyboardStickyEnabled({ ...input, terminalOpen: true })).toBe(false);
    expect(composerKeyboardStickyEnabled({ ...input, composerFocused: false })).toBe(false);
    expect(
      composerKeyboardStickyEnabled({ ...input, embedded: false, composerFocused: false }),
    ).toBe(true);
  });
  it("keeps the idle offline send action separate from steering and queue menus", () => {
    const idle = resolveComposerSendPresentation({
      ...running,
      running: false,
      deliveryDeferred: true,
    });
    const send = vi.fn();
    const menu = composerSendMenu(idle, false, send);
    expect(idle.icon).toBe("arrow.up");
    expect(menu.actions).toEqual([]);
    menu.press();
    expect(send).toHaveBeenCalledOnce();
    expect(resolveComposerSendPresentation({ ...running, followUpBehavior: "steer" }).icon).toBe(
      "arrow.turn.left.up",
    );
  });

  it("only offers Stop for empty drafts outside a queued edit", () => {
    expect(composerDraftActions(draft).showStopAction).toBe(true);
    expect(composerDraftActions({ ...draft, queuedEdit: {} }).showStopAction).toBe(false);
  });
  it.each([
    { text: "follow up", attachmentCount: 0 },
    { text: "", attachmentCount: 1 },
  ])(
    "submits a nonempty draft and offers both follow-up actions for $attachmentCount attachments",
    (content) => {
      const state = composerDraftActions({ ...draft, ...content });
      expect(state.showStopAction).toBe(false);
      const send = vi.fn();
      const menu = composerSendMenu(
        resolveComposerSendPresentation(running),
        state.hostLocked || !state.hasContent,
        send,
      );
      expect(menu.actions).toEqual(["queue", "steer"]);
      menu.press();
      menu.select("queue");
      menu.select("steer");
      expect(send.mock.calls).toEqual([[], ["queue"], ["steer"]]);
    },
  );
  it("does not bypass a host lock or offer steering to a queue-only provider", () => {
    const state = composerDraftActions({
      ...draft,
      text: "follow up",
      embed: { ...draft.embed, permissions: { actions: false, readOnly: false, terminal: false } },
    });
    const send = vi.fn();
    const locked = composerSendMenu(
      resolveComposerSendPresentation(running),
      state.hostLocked,
      send,
    );
    locked.press();
    locked.select("queue");
    const queueOnly = composerSendMenu(
      resolveComposerSendPresentation({ ...running, canSteer: false }),
      false,
      send,
    );
    queueOnly.select("steer");
    expect(send).not.toHaveBeenCalled();
    queueOnly.press();
    expect(send).toHaveBeenCalledOnce();
  });
});
