import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { MagpieDictationAdapter } from "./MagpieEmbedContext";
import { MagpieVoiceSession, magpieVoiceGesture } from "./MagpieVoiceSession";
function setup() {
  vi.useFakeTimers();
  let listener: Parameters<MagpieDictationAdapter["subscribe"]>[0] | undefined;
  const adapter = {
    start: vi.fn(async (_request: { requestId: string; locale?: string }) => {}),
    stop: vi.fn(async () => {}),
    cancel: vi.fn(async () => {}),
    subscribe: (next: typeof listener) => {
      listener = next;
      return () => {
        listener = undefined;
      };
    },
  };
  const inserted = vi.fn();
  const session = new MagpieVoiceSession(adapter, vi.fn(), inserted);
  return {
    session,
    adapter,
    inserted,
    event: (
      type: "partial" | "final" | "level" | "error" | "permissionReady",
      extra: { text?: string; level?: number; error?: string } = {},
    ) =>
      listener?.({ requestId: adapter.start.mock.calls[0]?.[0]?.requestId ?? "", type, ...extra }),
  };
}
afterEach(() => vi.useRealTimers());
describe("Magpie dictation state machine", () => {
  it.each(["insert", "cancel", "edit"] as const)(
    "completes locked taps once through %s",
    async (target) => {
      const { session, adapter, inserted, event } = setup();
      session.press();
      session.release();
      session.complete(target);
      session.complete("insert");
      await vi.advanceTimersByTimeAsync(0);
      event("final", { text: "transcript" });
      expect(adapter.cancel).toHaveBeenCalledTimes(target === "cancel" ? 1 : 0);
      expect(adapter.stop).toHaveBeenCalledTimes(target === "cancel" ? 0 : 1);
      if (target === "cancel") expect(inserted).not.toHaveBeenCalled();
      else expect(inserted).toHaveBeenCalledExactlyOnceWith("transcript", target === "edit");
      session.dispose();
    },
  );
  it("ends a permission-only gesture immediately and releases every timer", async () => {
    const { session, adapter, event, inserted } = setup();
    session.start(true);
    event("permissionReady");
    expect(session.state).toMatchObject({ phase: "idle", notice: "permissionReady" });
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(70_000);
    expect(adapter.stop).not.toHaveBeenCalled();
    expect(inserted).not.toHaveBeenCalled();
    session.start(true);
    expect(adapter.start).toHaveBeenCalledTimes(2);
    session.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ignores a late cancellation failure after a new recording starts", async () => {
    const { session, adapter } = setup();
    let rejectCancel: (error: Error) => void = () => {};
    adapter.cancel.mockImplementationOnce(
      () =>
        new Promise<void>((_, reject) => {
          rejectCancel = reject;
        }),
    );
    session.start(true);
    const cancelled = session.cancel();
    session.start(true);
    await Promise.resolve();
    rejectCancel(new Error("old request disconnected"));
    await cancelled;
    expect(session.state.phase).toBe("recording");
    session.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts a hold at exactly 85ms and inserts only on release", async () => {
    const { session, adapter, inserted, event } = setup();
    session.press();
    await vi.advanceTimersByTimeAsync(84);
    expect(adapter.start).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(adapter.start).toHaveBeenCalledOnce();
    event("final", { text: "draft" });
    expect(inserted).not.toHaveBeenCalled();
    session.release();
    expect(inserted).toHaveBeenCalledWith("draft", false);
    session.dispose();
  });
  it("toggles inline on a tap below 14 points and stops on the next tap", async () => {
    const { session, adapter, event, inserted } = setup();
    session.press();
    session.move(13, 0);
    session.release();
    expect(session.state.inline).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    session.press();
    session.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(adapter.stop).toHaveBeenCalledOnce();
    event("final", { text: "inline" });
    expect(inserted).toHaveBeenCalledWith("inline", false);
    session.dispose();
  });
  it("does not turn a 14-point drag into inline dictation", () => {
    const { session, adapter } = setup();
    session.press();
    session.move(14, 0);
    session.release();
    expect(adapter.start).not.toHaveBeenCalled();
    session.dispose();
  });
  it("cancels at 20 points and rejects late finals", async () => {
    const { session, adapter, event, inserted } = setup();
    session.press();
    await vi.advanceTimersByTimeAsync(125);
    session.move(-20, 0);
    session.release();
    event("final", { text: "discard" });
    expect(adapter.cancel).toHaveBeenCalledOnce();
    expect(inserted).not.toHaveBeenCalled();
    session.dispose();
  });
  it("requests editing on the right wing without submitting", async () => {
    const { session, event, inserted } = setup();
    session.press();
    await vi.advanceTimersByTimeAsync(125);
    session.move(20, 0);
    session.release();
    event("final", { text: "edit me" });
    expect(inserted).toHaveBeenCalledWith("edit me", true);
    session.dispose();
  });
  it("finishes at 60 seconds and cancels a missing final at 4.6 seconds", async () => {
    const { session, adapter, inserted } = setup();
    session.start(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(adapter.stop).toHaveBeenCalledOnce();
    expect(session.state.phase).toBe("finishing");
    await vi.advanceTimersByTimeAsync(4_599);
    expect(session.state.phase).toBe("finishing");
    await vi.advanceTimersByTimeAsync(1);
    expect(session.state.phase).toBe("error");
    expect(adapter.cancel).toHaveBeenCalledOnce();
    expect(inserted).not.toHaveBeenCalled();
    session.dispose();
  });
  it("cancels on thread disposal and never delivers into the next thread", async () => {
    const { session, adapter, event, inserted } = setup();
    session.start(false);
    await Promise.resolve();
    session.dispose();
    event("final", { text: "old thread" });
    expect(adapter.cancel).toHaveBeenCalledOnce();
    expect(inserted).not.toHaveBeenCalled();
  });
  it("shows permission failures without restarting on release", async () => {
    const { session, adapter } = setup();
    adapter.start.mockRejectedValueOnce(new Error("permission denied"));
    session.press();
    await vi.advanceTimersByTimeAsync(125);
    expect(session.state.phase).toBe("error");
    session.release();
    expect(adapter.start).toHaveBeenCalledOnce();
    session.dispose();
  });
  it("requires movement into a measured wing and supports upward release", () => {
    const left = { left: 0, top: 100, right: 140, bottom: 180 },
      right = { left: 250, top: 100, right: 390, bottom: 180 };
    expect(magpieVoiceGesture({ x: 100, y: 150 }, { x: 119, y: 150 }, left, right)).toBe("insert");
    expect(magpieVoiceGesture({ x: 196, y: 300 }, { x: 100, y: 160 }, left, right)).toBe("cancel");
    expect(magpieVoiceGesture({ x: 196, y: 300 }, { x: 290, y: 160 }, left, right)).toBe("edit");
    expect(magpieVoiceGesture({ x: 196, y: 300 }, { x: 210, y: 280 }, left, right)).toBe("insert");
  });
});
