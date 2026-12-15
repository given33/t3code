import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { MagpieDictationAdapter } from "../threads/MagpieEmbedContext";
import { MagpieEmbedProvider } from "../threads/MagpieEmbedContext";
import {
  useVoiceHud,
  useVoiceSessionKey,
  voiceBubbleFrame,
  voiceStageGeometry,
  type MagpieVoiceHudProps,
} from "./MagpieVoiceHud.logic";
const mocks = {
  render: vi.fn(),
  level: vi.fn(),
  scale: vi.fn(),
  selection: vi.fn(),
  reduced: true,
  gesture: null as unknown as ReturnType<typeof useVoiceHud>["handlers"],
};
function Probe(props: MagpieVoiceHudProps) {
  const hud = useVoiceHud(props, {
    width: 390,
    height: 844,
    bottom: 34,
    reduced: mocks.reduced,
    sample: mocks.level,
    select: mocks.selection,
    scale: mocks.scale,
  });
  useLayoutEffect(() => {
    mocks.render(hud);
    mocks.gesture = hud.handlers;
  });
  return (
    <div data-locked={hud.locked} data-stage={hud.stageVisible} data-converting={hud.converting}>
      {hud.toast}
      {hud.instruction}
      {hud.remaining}
      {hud.cancelLabel}
      {hud.editText}
    </div>
  );
}
function Harness(props: MagpieVoiceHudProps) {
  return <Probe key={useVoiceSessionKey(props)} {...props} />;
}
let root: Root,
  element: HTMLDivElement,
  listener: Parameters<MagpieDictationAdapter["subscribe"]>[0] | undefined;
const adapter = {
  start: vi.fn(async (_request: { requestId: string }) => {}),
  stop: vi.fn(async (_requestId: string) => {}),
  cancel: vi.fn(async (_requestId: string) => {}),
  subscribe: (next: typeof listener) => {
    listener = next;
    return () => {
      listener = undefined;
    };
  },
};
const insert = vi.fn();
const focus = vi.fn();
async function render(threadKey = "thread", generation = 1, disabled = false) {
  await act(async () =>
    root.render(
      <MagpieEmbedProvider
        value={{
          embeddedMode: "magpie-omni",
          bottomTabInset: 0,
          dictationAdapter: adapter,
          generation,
        }}
      >
        <Harness threadKey={threadKey} onInsert={insert} onFocus={focus} disabled={disabled} />
      </MagpieEmbedProvider>,
    ),
  );
}
async function hold() {
  await act(async () => {
    mocks.gesture.onPanResponderGrant();
    await vi.advanceTimersByTimeAsync(125);
  });
}
async function event(type: "partial" | "final" | "level", text?: string) {
  const requestId = adapter.start.mock.lastCall![0].requestId;
  await act(async () => listener?.({ requestId, type, text, level: 0.8 }));
}
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.reduced = true;
  element = document.createElement("div");
  document.body.append(element);
  root = createRoot(element);
  await render();
});
afterEach(async () => {
  await act(async () => root.unmount());
  element.remove();
  vi.useRealTimers();
});
it("keeps one responder through level and partial updates and inserts without submitting", async () => {
  const original = mocks.gesture;
  await hold();
  mocks.render.mockClear();
  await event("level");
  await event("level");
  await event("partial", "spoken draft");
  expect(mocks.level.mock.lastCall?.[0].slice(0, 3)).toEqual([0.8, 0.8, 0]);
  expect(mocks.render).not.toHaveBeenCalled();
  expect(mocks.gesture).toBe(original);
  await act(async () => mocks.gesture.onPanResponderRelease());
  await event("final", "spoken draft");
  expect(insert).toHaveBeenCalledWith("spoken draft", false);
  expect(focus).not.toHaveBeenCalled();
});
it("only taps once per changed target and cancels without inserting", async () => {
  await hold();
  mocks.selection.mockClear();
  const move = (moveX: number) =>
    mocks.gesture.onPanResponderMove(null, {
      dx: moveX - 195,
      dy: -120,
      x0: 195,
      y0: 770,
      moveX,
      moveY: 650,
    });
  await act(async () => {
    move(300);
    move(305);
    move(80);
    move(85);
  });
  expect(mocks.selection).toHaveBeenCalledTimes(2);
  expect(element.textContent).toContain("Release to cancel");
  await act(async () => mocks.gesture.onPanResponderRelease());
  expect(adapter.cancel).toHaveBeenCalledOnce();
  expect(insert).not.toHaveBeenCalled();
});
it("retains the locked stage until the exit worklet finishes", async () => {
  mocks.reduced = false;
  await render();
  const tap = () =>
    act(async () => {
      mocks.gesture.onPanResponderGrant();
      mocks.gesture.onPanResponderRelease();
    });
  await tap();
  expect(element.querySelector('[data-locked="true"][data-stage="true"]')).not.toBeNull();
  expect(mocks.scale.mock.calls).toEqual([[0.89], [1]]);
  await tap();
  expect(element.querySelector('[data-locked="true"]')).toBeNull();
  expect(element.querySelector('[data-converting="true"]')).not.toBeNull();
  expect(mocks.render.mock.lastCall![0].stage.phase).toBe("finishing");
  await event("final", "done");
  expect(element.querySelector('[data-stage="true"]')).not.toBeNull();
  await act(async () => mocks.render.mock.lastCall![0].exited());
  expect(element.querySelector('[data-stage="true"]')).toBeNull();
  expect(element.querySelector('[data-converting="true"]')).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});
it("fills and focuses the composer for right-wing editing", async () => {
  await hold();
  await act(async () =>
    mocks.gesture.onPanResponderMove(null, {
      dx: 105,
      dy: -120,
      x0: 195,
      y0: 770,
      moveX: 300,
      moveY: 650,
    }),
  );
  await act(async () => mocks.gesture.onPanResponderRelease());
  await event("final", "edit this");
  expect(insert).toHaveBeenCalledWith("edit this", true);
  expect(focus).toHaveBeenCalledOnce();
});
it("cancels recording on a thread or generation change and dismisses pending edits", async () => {
  await hold();
  const oldId = adapter.start.mock.lastCall![0].requestId;
  await render("other-thread", 2);
  expect(adapter.cancel).toHaveBeenCalledWith(oldId);
  await act(async () => listener?.({ requestId: oldId, type: "final", text: "stale text" }));
  expect(insert).not.toHaveBeenCalled();
  expect(element.querySelector("textarea")).toBeNull();
});

it("cancels the native recording and rejects its late final when disabled", async () => {
  await hold();
  const requestId = adapter.start.mock.lastCall![0].requestId;
  const oldListener = listener;
  await render("thread", 1, true);
  expect(adapter.cancel).toHaveBeenCalledWith(requestId);
  await act(async () => oldListener?.({ requestId, type: "final", text: "late text" }));
  expect(insert).not.toHaveBeenCalled();
  expect(element.querySelector("textarea")).toBeNull();
});

it("shows a centered permission notice that disappears after 2.8 seconds", async () => {
  await hold();
  await act(async () =>
    listener?.({ requestId: adapter.start.mock.lastCall![0].requestId, type: "permissionReady" }),
  );
  expect(element.textContent).toContain("Microphone access is ready");
  await act(async () => vi.advanceTimersByTimeAsync(2800));
  expect(element.textContent).not.toContain("Microphone access is ready");
  expect(adapter.stop).not.toHaveBeenCalled();
});

it("opens the same stage on a tap and skips motion for reduced motion", async () => {
  await act(async () => {
    mocks.gesture.onPanResponderGrant();
    mocks.gesture.onPanResponderRelease();
  });
  expect(adapter.start).toHaveBeenCalledOnce();
  expect(element.querySelector('[data-locked="true"][data-stage="true"]')).not.toBeNull();
  expect(mocks.scale).not.toHaveBeenCalled();
  expect(element.textContent).toContain("Cancel");
  expect(element.textContent).not.toContain("Listening");
  await act(async () => {
    mocks.gesture.onPanResponderGrant();
    mocks.gesture.onPanResponderRelease();
  });
  await event("final", "inline draft");
  expect(insert).toHaveBeenCalledWith("inline draft", false);
  expect(element.querySelector('[data-stage="true"]')).toBeNull();
});
it.each([
  [393, 852],
  [834, 1194],
  [870, 834],
  [1194, 834],
])("keeps the wings and morphing bubble aligned in %s x %s", (width, height) => {
  const geometry = voiceStageGeometry(width, height, 34);
  expect(geometry.inset).toBe(0);
  expect(voiceStageGeometry(width, height, 34, 87).inset).toBe(87);
  const frame = (cancel: number, edit: number) =>
    voiceBubbleFrame(geometry.stageWidth, geometry.editWidth, cancel, edit);
  expect(geometry.left + geometry.stageWidth / 2).toBe(width / 2);
  expect(frame(0, 0).width).toBe(162);
  expect(frame(1, 0).width).toBeLessThan(frame(0.5, 0).width);
  expect(frame(1, 0).offset).toBeLessThan(frame(0.5, 0).offset);
  expect(frame(0, 1).width).toBeLessThanOrEqual(420);
  expect(frame(0, 1).tail).toBeGreaterThan(frame(0, 0.5).tail);
  expect(width / 2 + frame(0, 1).tail).toBeGreaterThan(geometry.edit.left);
  expect(height - geometry.bubbleBottom).toBeLessThan(geometry.cancel.top);
});
it("only shows the remaining recording time during the final ten seconds", async () => {
  await hold();
  await act(async () => vi.advanceTimersByTimeAsync(49_000));
  expect(element.textContent).not.toContain("seconds left");
  await act(async () => vi.advanceTimersByTimeAsync(1_000));
  expect(element.textContent).toContain("10 seconds left");
});
