import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
const native = vi.hoisted(() => ({
  reduced: false,
  resolve: null as null | ((value: boolean) => void),
  listener: null as null | ((value: boolean) => void),
  callbacks: [] as Array<(result: { finished: boolean }) => void>,
  spring: vi.fn(),
  timing: vi.fn(),
  removed: vi.fn(),
  unsubscribed: vi.fn(),
  stop: vi.fn(),
}));
vi.mock("react-native", () => ({
  AccessibilityInfo: {
    isReduceMotionEnabled: () =>
      new Promise<boolean>((resolve) => {
        native.resolve = resolve;
      }),
    addEventListener: (_event: string, listener: (value: boolean) => void) => {
      native.listener = listener;
      return { remove: native.removed };
    },
  },
  Animated: {
    Value: class {
      constructor(readonly value: number) {}
      interpolate(config: object) {
        return config;
      }
      setValue() {}
      stopAnimation = native.stop;
    },
    spring: (...args: unknown[]) => {
      native.spring(...args);
      return {
        start: (done: (result: { finished: boolean }) => void) => native.callbacks.push(done),
      };
    },
    timing: (...args: unknown[]) => {
      native.timing(...args);
      return {
        start: (done: (result: { finished: boolean }) => void) => {
          native.callbacks.push(done);
          done({ finished: true });
        },
      };
    },
  },
}));
vi.mock("../../lib/appState", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/appState")>();
  return {
    ...actual,
    subscribeReduceMotion: (listener: () => void) => {
      const unsubscribe = actual.subscribeReduceMotion(listener);
      return () => {
        unsubscribe();
        native.unsubscribed();
      };
    },
  };
});
import { useMagpiePanelMotion } from "./magpiePanelMotion";
let root: ReturnType<typeof createRoot>;
let motion: ReturnType<typeof useMagpiePanelMotion>;
function Panel({ visible }: { visible: boolean }) {
  const value = useMagpiePanelMotion(visible, 320);
  useLayoutEffect(() => {
    motion = value;
  });
  return null;
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  native.callbacks = [];
  native.spring.mockClear();
  native.timing.mockClear();
  native.removed.mockClear();
  native.unsubscribed.mockClear();
  native.stop.mockClear();
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(() => root.unmount()));
it("uses the zero-overshoot spring on enter and exit and retains the panel until completion", async () => {
  await act(async () => root.render(<Panel visible />));
  await act(async () => native.resolve?.(false));
  expect(native.spring).toHaveBeenLastCalledWith(expect.anything(), {
    toValue: 0,
    damping: 28,
    stiffness: 320,
    mass: 0.9,
    overshootClamping: true,
    useNativeDriver: true,
  });
  act(() => root.render(<Panel visible={false} />));
  expect(motion.presented).toBe(true);
  expect(motion.opacity).toMatchObject({
    inputRange: [0, 320],
    outputRange: [1, 0],
    extrapolate: "clamp",
  });
  expect(native.spring.mock.lastCall?.[1]).toMatchObject({ toValue: 320 });
  act(() => native.callbacks.at(-1)?.({ finished: true }));
  expect(motion.presented).toBe(false);
});
it("skips idle transitions and starts the drawer synchronously with the cached preference", async () => {
  act(() => root.render(<Panel visible={false} />));
  const query = native.resolve;
  await act(async () => query?.(false));
  expect(native.spring).not.toHaveBeenCalled();
  expect(native.timing).not.toHaveBeenCalled();
  act(() => root.render(<Panel visible />));
  expect(native.resolve).toBe(query);
  expect(native.spring).toHaveBeenCalledOnce();
  act(() => root.render(<Panel visible={false} />));
  const stale = native.callbacks.at(-1)!;
  act(() => root.render(<Panel visible />));
  act(() => stale({ finished: true }));
  expect(motion.presented).toBe(true);
});
it("finishes an in-flight close immediately when Reduce Motion turns on and ignores stale callbacks", async () => {
  await act(async () => root.render(<Panel visible />));
  await act(async () => native.resolve?.(false));
  const closed = vi.fn();
  act(() => motion.close(closed));
  const stale = native.callbacks.at(-1)!;
  act(() => native.listener?.(true));
  expect(native.timing.mock.lastCall?.[1]).toEqual({
    toValue: 320,
    duration: 0,
    useNativeDriver: true,
  });
  expect(closed).toHaveBeenCalledOnce();
  act(() => stale({ finished: true }));
  expect(closed).toHaveBeenCalledOnce();
});
it("ignores a late accessibility query after an event and prevents callbacks after unmount", async () => {
  await act(async () => root.render(<Panel visible />));
  const query = native.resolve;
  act(() => native.listener?.(true));
  await act(async () => query?.(false));
  expect(native.spring).not.toHaveBeenCalled();
  act(() => native.listener?.(false));
  const closed = vi.fn();
  act(() => motion.close(closed));
  const pending = native.callbacks.at(-1)!;
  act(() => root.unmount());
  pending({ finished: true });
  expect(closed).not.toHaveBeenCalled();
  expect(native.unsubscribed).toHaveBeenCalledOnce();
  expect(native.removed).not.toHaveBeenCalled();
  root = createRoot(document.createElement("div"));
});
