import { act, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
const mocks = vi.hoisted(() => ({
  reduceMotion: true,
  loop: vi.fn(() => ({ start: vi.fn(), stop: vi.fn() })),
  selected: vi.fn(),
  action: null as null | ((event: { nativeEvent: { actionName: string } }) => void),
  tap: null as null | ((event: { x: number }) => void),
}));
vi.mock("expo-haptics", () => ({ selectionAsync: async () => {} }));
vi.mock("react-native", () => {
  const View = ({
    children,
    onLayout,
    onAccessibilityAction,
    accessibilityRole,
  }: {
    children?: ReactNode;
    onLayout?: (event: { nativeEvent: { layout: { width: number } } }) => void;
    onAccessibilityAction?: typeof mocks.action;
    accessibilityRole?: string;
  }) => {
    useEffect(() => {
      onLayout?.({ nativeEvent: { layout: { width: 240 } } });
    }, []);
    if (accessibilityRole === "adjustable") mocks.action = onAccessibilityAction ?? null;
    return <div>{children}</div>;
  };
  return {
    View,
    Easing: { linear: (value: number) => value },
    Animated: {
      View,
      Value: class {
        stopAnimation() {}
        setValue() {}
        interpolate() {
          return 0;
        }
      },
      timing: vi.fn(),
      loop: mocks.loop,
    },
  };
});
vi.mock("react-native-gesture-handler", () => {
  const builder = () => {
    const value = {
      runOnJS: () => value,
      onEnd: (callback: typeof mocks.tap) => {
        mocks.tap = callback;
        return value;
      },
      activeOffsetX: () => value,
      failOffsetY: () => value,
      onStart: () => value,
      onUpdate: () => value,
    };
    return value;
  };
  return {
    Gesture: { Tap: builder, Pan: builder, Race: () => ({}) },
    GestureDetector: ({ children }: { children?: ReactNode }) => children,
  };
});
vi.mock("react-native-reanimated", () => ({ useReducedMotion: () => mocks.reduceMotion }));
vi.mock("react-native-svg", () => ({
  default: () => null,
  Circle: () => null,
  Defs: () => null,
  G: () => null,
  LinearGradient: () => null,
  Rect: () => null,
  Stop: () => null,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../lib/appState", () => ({ useReduceMotionEnabled: () => mocks.reduceMotion }));
import { MobileReasoningPowerSlider } from "./MobileReasoningPowerSlider";
let root: Root, element: HTMLDivElement;
const choices = [
  { id: "_t3/empty", label: "Default" },
  { id: "off", label: "Off" },
  { id: "max", label: "Max" },
];
async function render(disabled = false) {
  await act(async () =>
    root.render(
      <MobileReasoningPowerSlider
        ariaLabel="Reasoning"
        choices={choices}
        selectedId="off"
        isDarkMode
        disabled={disabled}
        onSelect={mocks.selected}
      />,
    ),
  );
}
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  mocks.reduceMotion = true;
  element = document.createElement("div");
  document.body.append(element);
  root = createRoot(element);
  await render();
});
afterEach(async () => {
  await act(async () => root.unmount());
  element.remove();
});
it("submits opaque descriptor IDs through VoiceOver and respects the locked state", async () => {
  await act(async () => mocks.action?.({ nativeEvent: { actionName: "decrement" } }));
  expect(mocks.selected).toHaveBeenLastCalledWith("_t3/empty");
  await act(async () => mocks.action?.({ nativeEvent: { actionName: "increment" } }));
  expect(mocks.selected).toHaveBeenLastCalledWith("max");
  await render(true);
  mocks.selected.mockClear();
  await act(async () => mocks.action?.({ nativeEvent: { actionName: "increment" } }));
  await act(async () => mocks.tap?.({ x: 240 }));
  expect(mocks.selected).not.toHaveBeenCalled();
});
it("honors Reduce Motion and resumes the native-driver loop when disabled", async () => {
  expect(mocks.loop).not.toHaveBeenCalled();
  mocks.reduceMotion = false;
  await render();
  expect(mocks.loop).toHaveBeenCalledOnce();
  const loop = mocks.loop.mock.results[0]!.value;
  expect(loop.start).toHaveBeenCalledOnce();
  mocks.reduceMotion = true;
  await render();
  expect(loop.stop).toHaveBeenCalledOnce();
});
it("maps a track tap to the original descriptor value", async () => {
  await act(async () => mocks.tap?.({ x: 0 }));
  expect(mocks.selected).toHaveBeenLastCalledWith("_t3/empty");
});
