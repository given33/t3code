import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { MagpieDictationAdapter } from "../threads/MagpieEmbedContext";
const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  gesture: null as unknown as {
    onPanResponderGrant: () => void;
    onPanResponderRelease: () => void;
    onPanResponderMove: (
      event: unknown,
      gesture: { dx: number; dy: number; x0: number; y0: number; moveX: number; moveY: number },
    ) => void;
  },
}));
vi.mock("react-native", () => {
  const View = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Platform: { OS: "ios" },
    View,
    KeyboardAvoidingView: View,
    useWindowDimensions: () => ({ width: 390, height: 844 }),
    PanResponder: {
      create: (gesture: typeof mocks.gesture) => {
        mocks.create();
        mocks.gesture = gesture;
        return { panHandlers: {} };
      },
    },
    Pressable: ({
      children,
      onPress,
      disabled,
    }: {
      children?: ReactNode;
      onPress: () => void;
      disabled?: boolean;
    }) => (
      <button disabled={disabled} onClick={onPress}>
        {children}
      </button>
    ),
    TextInput: ({ value }: { value: string }) => <textarea readOnly value={value} />,
  };
});
vi.mock("expo-haptics", () => ({ selectionAsync: vi.fn(async () => {}) }));
vi.mock("react-native-reanimated", () => ({
  default: { View: ({ children }: { children?: ReactNode }) => <div>{children}</div> },
  useSharedValue: (value: number) => ({ value }),
  useAnimatedStyle: (read: () => object) => read(),
  withRepeat: (value: unknown) => value,
  withTiming: (value: unknown) => value,
  withDelay: (_delay: number, value: unknown) => value,
  cancelAnimation: vi.fn(),
  useReducedMotion: () => true,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 59, left: 0, right: 0, bottom: 34 }),
}));
vi.mock("react-native-svg", () => ({
  default: () => null,
  Defs: () => null,
  G: () => null,
  LinearGradient: () => null,
  Path: () => null,
  Stop: () => null,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/OverlayPortal", () => ({
  OverlayPortal: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("../../lib/useUniwindTheme", () => ({
  useUniwindTheme: () => ({
    "--color-foreground": "black",
    "--color-border": "gray",
    "--color-card": "white",
  }),
}));
import { MagpieEmbedProvider } from "../threads/MagpieEmbedContext";
import { MagpieVoiceHud } from "./MagpieVoiceHud";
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
        <MagpieVoiceHud threadKey={threadKey} onInsert={insert} disabled={disabled} />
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
  await hold();
  await event("level");
  await event("partial", "spoken draft");
  expect(mocks.create).toHaveBeenCalledOnce();
  await act(async () => mocks.gesture.onPanResponderRelease());
  await event("final", "spoken draft");
  expect(insert).toHaveBeenCalledWith("spoken draft", false);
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

it("uses the inline microphone state without a separate cancel bar", async () => {
  await act(async () => {
    mocks.gesture.onPanResponderGrant();
    mocks.gesture.onPanResponderRelease();
  });
  expect(adapter.start).toHaveBeenCalledOnce();
  expect(element.textContent).not.toContain("Cancel");
  expect(element.textContent).not.toContain("Listening");
  await act(async () => {
    mocks.gesture.onPanResponderGrant();
    mocks.gesture.onPanResponderRelease();
  });
  await event("final", "inline draft");
  expect(insert).toHaveBeenCalledWith("inline draft", false);
});
it("only shows the remaining recording time during the final ten seconds", async () => {
  await hold();
  await act(async () => vi.advanceTimersByTimeAsync(49_000));
  expect(element.textContent).not.toContain("seconds left");
  await act(async () => vi.advanceTimersByTimeAsync(1_000));
  expect(element.textContent).toContain("10 seconds left");
});
