import type { MagpieDictationAdapter } from "./MagpieEmbedContext";

export const MAGPIE_VOICE_TIMING = {
  hold: 85,
  enter: 190,
  morph: 180,
  exit: 190,
  limit: 60_000,
  watchdog: 4_600,
} as const;
export type VoiceTarget = "insert" | "cancel" | "edit";
export type MagpieVoiceState = {
  phase: "idle" | "starting" | "recording" | "finishing" | "error";
  inline: boolean;
  target: VoiceTarget;
  text: string;
  level: number;
  error?: string;
  notice?: "permissionReady";
};
const idle = (): MagpieVoiceState => ({
  phase: "idle",
  inline: false,
  target: "insert",
  text: "",
  level: 0,
});
let sequence = 0;

/** Owns request identity and timers so late native events can never insert into another thread. */
export class MagpieVoiceSession {
  state: MagpieVoiceState = idle();
  private requestId: string | null = null;
  private pressTimer: ReturnType<typeof setTimeout> | undefined;
  private limitTimer: ReturnType<typeof setTimeout> | undefined;
  private watchdog: ReturnType<typeof setTimeout> | undefined;
  private movement = 0;
  private holdStarted = false;
  private finalText: string | undefined;
  private disposed = false;
  private revision = 0;
  private starting: Promise<void> = Promise.resolve();
  private unsubscribe: () => void;
  constructor(
    private adapter: MagpieDictationAdapter,
    private changed: (state: MagpieVoiceState) => void,
    private insert: (text: string, edit: boolean) => void,
  ) {
    this.unsubscribe = adapter.subscribe((event) => {
      if (event.requestId !== this.requestId) return;
      if (event.type === "permissionReady") {
        this.clear();
        this.set({ ...idle(), notice: "permissionReady" });
        return;
      }
      if (event.type === "error") {
        this.fail(event.error ?? "Dictation failed");
        return;
      }
      if (event.type === "level")
        this.set({
          level: Number.isFinite(event.level) ? Math.max(0, Math.min(1, event.level!)) : 0,
        });
      if (event.type === "partial") this.set({ text: event.text ?? "" });
      if (event.type === "recording" && this.state.phase === "starting")
        this.set({ phase: "recording" });
      if (event.type === "final") {
        this.finalText = event.text ?? this.state.text;
        this.set({ text: this.finalText });
        if (this.state.phase === "finishing") this.finish(this.finalText);
      }
    });
  }
  private set(patch: Partial<MagpieVoiceState>) {
    this.state = { ...this.state, ...patch };
    if (!this.disposed) this.changed(this.state);
  }
  press() {
    clearTimeout(this.pressTimer);
    this.movement = 0;
    this.holdStarted = false;
    if (this.requestId || this.disposed) return;
    this.pressTimer = setTimeout(() => {
      this.holdStarted = true;
      this.start(false);
    }, MAGPIE_VOICE_TIMING.hold);
  }
  move(dx: number, dy: number, target?: VoiceTarget) {
    this.movement = Math.max(this.movement, Math.hypot(dx, dy));
    const next = target ?? (Math.abs(dx) >= 20 ? (dx < 0 ? "cancel" : "edit") : "insert");
    if (
      this.requestId &&
      !this.state.inline &&
      this.state.phase !== "finishing" &&
      next !== this.state.target
    )
      this.set({ target: next });
  }
  release() {
    clearTimeout(this.pressTimer);
    if (!this.requestId) {
      if (!this.holdStarted && this.movement < 14) this.start(true);
      return;
    }
    if (this.state.inline && this.movement >= 14) return;
    this.complete(this.state.target);
  }
  complete(target: VoiceTarget) {
    if (!this.requestId || this.state.phase === "finishing") return;
    if (target !== this.state.target) this.set({ target });
    if (target === "cancel") {
      void this.cancel();
      return;
    }
    void this.stop();
  }
  start(inline: boolean) {
    if (this.requestId || this.disposed) return;
    this.finalText = undefined;
    this.revision++;
    const requestId = `magpie-voice-${Date.now()}-${++sequence}`;
    this.requestId = requestId;
    this.set({ ...idle(), phase: "starting", inline });
    this.limitTimer = setTimeout(() => this.complete(this.state.target), MAGPIE_VOICE_TIMING.limit);
    this.starting = this.adapter
      .start({ requestId })
      .then(() => {
        if (this.requestId === requestId && this.state.phase === "starting")
          this.set({ phase: "recording" });
      })
      .catch((error: unknown) => {
        if (this.requestId === requestId) this.fail(String(error));
      });
  }
  async stop() {
    const requestId = this.requestId;
    if (!requestId || this.state.phase === "finishing") return;
    clearTimeout(this.limitTimer);
    this.set({ phase: "finishing" });
    if (this.finalText !== undefined) {
      this.finish(this.finalText);
      return;
    }
    this.watchdog = setTimeout(
      () => this.fail("Dictation timed out"),
      MAGPIE_VOICE_TIMING.watchdog,
    );
    await this.starting;
    if (requestId !== this.requestId) return;
    try {
      await this.adapter.stop(requestId);
    } catch (error) {
      if (requestId === this.requestId) this.fail(String(error));
    }
  }
  private finish(text: string) {
    const target = this.state.target;
    this.clear();
    this.set(idle());
    if (text.trim() && target !== "cancel") this.insert(text, target === "edit");
  }
  private clear() {
    clearTimeout(this.pressTimer);
    clearTimeout(this.limitTimer);
    clearTimeout(this.watchdog);
    this.requestId = null;
  }
  private fail(error: string) {
    const requestId = this.requestId;
    this.clear();
    this.set({ phase: "error", error });
    if (requestId) void this.adapter.cancel(requestId).catch(() => undefined);
  }
  async cancel() {
    const revision = ++this.revision;
    const requestId = this.requestId;
    this.clear();
    this.set(idle());
    if (requestId)
      await this.adapter.cancel(requestId).catch((error: unknown) => {
        if (!this.disposed && this.revision === revision)
          this.set({ phase: "error", error: String(error) });
      });
  }
  dispose() {
    this.disposed = true;
    this.unsubscribe();
    void this.cancel();
  }
}

export type VoiceRect = {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
};
/** Same measured-wing hit test as mobile-voice.mjs. */
export function magpieVoiceGesture(
  origin: { x: number; y: number },
  point: { x: number; y: number },
  cancelTarget: VoiceRect,
  editTarget: VoiceRect,
): VoiceTarget {
  if (Math.hypot(point.x - origin.x, point.y - origin.y) < 20) return "insert";
  const hit = (rect: VoiceRect) =>
    point.x >= rect.left - 12 &&
    point.x <= rect.right + 12 &&
    point.y >= rect.top - 12 &&
    point.y <= rect.bottom + 12;
  if (hit(cancelTarget)) return "cancel";
  if (hit(editTarget)) return "edit";
  if (
    origin.y >= cancelTarget.bottom - 8 &&
    origin.y - point.y >= 56 &&
    point.y <= cancelTarget.bottom + 12
  )
    return point.x >= (cancelTarget.right + editTarget.left) / 2 ? "edit" : "cancel";
  return "insert";
}
