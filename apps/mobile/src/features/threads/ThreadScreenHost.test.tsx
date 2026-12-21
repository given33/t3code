import {
  MagpieEmbedProvider,
  MagpieBottomInsetHandledContext,
  MagpieExternalKeyboardOverlayContext,
} from "./MagpieEmbedContext";
import { act, use, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

import type { ThreadDetailScreenProps } from "./ThreadDetailScreen";
import {
  MagpieDetailsHost,
  ThreadScreenBinding,
  ThreadScreenHost,
  ThreadScreenFallback,
} from "./ThreadScreenHost";

const screen = vi.hoisted(() => ({
  renders: 0,
  bottomHandled: false,
  externalOverlayOpen: false,
  details: vi.fn(),
  foreground: true,
  foregroundListeners: new Set<() => void>(),
  props: null as null | Record<string, unknown>,
}));

vi.mock("../../lib/appState", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    screen.foregroundListeners.add(listener);
    return () => screen.foregroundListeners.delete(listener);
  };
  return { useAppForeground: () => useSyncExternalStore(subscribe, () => screen.foreground) };
});

function setForeground(active: boolean) {
  act(() => {
    screen.foreground = active;
    for (const notify of screen.foregroundListeners) notify();
  });
}
vi.mock("./MagpieThreadDetailsWebView", () => ({
  MagpieThreadDetailsWebView: (props: unknown) => {
    screen.details(props);
    return <aside>Retained details</aside>;
  },
}));
vi.mock("./magpieTheme", () => ({ useMagpieCanvasColor: () => "#FFFFFF" }));
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./ThreadDetailScreen", () => ({
  ThreadDetailScreen: (props: Record<string, unknown>) => {
    screen.bottomHandled = use(MagpieBottomInsetHandledContext);
    screen.externalOverlayOpen = use(MagpieExternalKeyboardOverlayContext);
    screen.renders += 1;
    screen.props = props;
    return null;
  },
}));

function Controller(props: {
  readonly title: string;
  readonly feed: ReadonlyArray<string>;
  readonly onSendMessage: () => string;
  readonly threadId?: string;
}) {
  return (
    <ThreadScreenBinding
      header={<h1>{props.title}</h1>}
      {...({
        selectedThread: { environmentId: "env", id: props.threadId ?? "a" },
        selectedThreadFeed: props.feed,
        onSendMessage: props.onSendMessage,
      } as unknown as ThreadDetailScreenProps)}
    />
  );
}

describe("ThreadScreenHost", () => {
  it("re-renders the thread screen only when its data changes", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    const container = document.createElement("div");
    const root = createRoot(container);
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
    const render = (title: string, feed: ReadonlyArray<string>, reply: string) =>
      act(() =>
        root.render(
          <ThreadScreenHost>
            <Controller title={title} feed={feed} onSendMessage={() => reply} />
          </ThreadScreenHost>,
        ),
      );

    render("First", ["a", "b"], "first");
    expect(screen.renders).toBe(1);
    const firstFeed = screen.props?.selectedThreadFeed;

    // A new handler and an equal feed array keep the screen as it is.
    render("First", ["a", "b"], "second");
    expect(screen.renders).toBe(1);
    const onSendMessage = screen.props?.onSendMessage as () => string;
    expect(onSendMessage()).toBe("second");

    // A header-only change updates the header without the screen.
    render("Renamed", ["a", "b"], "second");
    expect(screen.renders).toBe(1);
    expect(container.textContent).toBe("Renamed");

    render("Renamed", ["a", "b", "c"], "second");
    expect(screen.renders).toBe(2);
    expect(screen.props?.selectedThreadFeed).not.toBe(firstFeed);
    expect(screen.props?.selectedThreadFeed).toEqual(["a", "b", "c"]);
  });

  it("publishes drawer and overlay outside the thread body without leaking them into its props", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    const container = document.createElement("div");
    const root = createRoot(container);
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
    const render = (footer: ReactNode, child: ReactNode) =>
      act(() =>
        root.render(
          <ThreadScreenHost>
            <ThreadScreenBinding
              {...({
                selectedThread: { environmentId: "env", id: "a" },
              } as unknown as ThreadDetailScreenProps)}
              header={<header>Header</header>}
              footer={footer}
              overlay={<>{child}</>}
            />
          </ThreadScreenHost>,
        ),
      );
    const drawer = <footer>Terminal</footer>;
    const pane = <aside>Child</aside>;
    render(null, null);
    expect(screen.externalOverlayOpen).toBe(false);
    render(drawer, null);
    expect(screen.externalOverlayOpen).toBe(true);
    render(drawer, pane);
    expect(container.textContent).toBe("HeaderTerminalChild");
    expect(screen.externalOverlayOpen).toBe(true);
    expect(screen.bottomHandled).toBe(false);
    expect(screen.props).not.toHaveProperty("footer");
    expect(screen.props).not.toHaveProperty("overlay");
    render(null, pane);
    expect(screen.externalOverlayOpen).toBe(true);
    render(null, null);
    expect(screen.bottomHandled).toBe(false);
    expect(screen.externalOverlayOpen).toBe(false);
    act(() =>
      root.render(
        <MagpieBottomInsetHandledContext value={true}>
          <MagpieExternalKeyboardOverlayContext value={true}>
            <ThreadScreenHost allowDetails={false}>
              <ThreadScreenBinding
                {...({
                  selectedThread: { environmentId: "env", id: "child" },
                } as unknown as ThreadDetailScreenProps)}
              />
            </ThreadScreenHost>
          </MagpieExternalKeyboardOverlayContext>
        </MagpieBottomInsetHandledContext>,
      ),
    );
    expect(screen.bottomHandled).toBe(true);
    expect(screen.externalOverlayOpen).toBe(true);
  });
  it("keeps a handler taken on one thread bound to that thread", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    const root = createRoot(document.createElement("div"));
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
    const render = (threadId: string, reply: string) =>
      act(() =>
        root.render(
          <ThreadScreenHost>
            <Controller title="t" feed={[]} threadId={threadId} onSendMessage={() => reply} />
          </ThreadScreenHost>,
        ),
      );

    render("a", "from a");
    const sendOnA = screen.props!.onSendMessage as () => string;
    // A send awaiting input on thread A must not run thread B's handler once B is shown.
    render("b", "from b");
    expect(sendOnA()).toBe("from a");
    const sendOnB = screen.props!.onSendMessage as () => string;
    expect(sendOnB()).toBe("from b");
  });
});

it("retains a single details surface across fallback and replacement of the thread screen", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const close = vi.fn();
  const detail = { environmentId: "env", threadId: "a", visible: true, onClose: close };
  try {
    screen.details.mockClear();
    act(() =>
      root.render(
        <MagpieDetailsHost>
          <ThreadScreenHost key="first">
            <ThreadScreenBinding
              {...({
                selectedThread: { environmentId: "env", id: "a" },
              } as unknown as ThreadDetailScreenProps)}
              details={detail}
            />
          </ThreadScreenHost>
        </MagpieDetailsHost>,
      ),
    );
    expect(screen.details).toHaveBeenLastCalledWith({ ...detail, active: true });
    const first = container.querySelector("aside");
    act(() =>
      root.render(
        <MagpieDetailsHost>
          <ThreadScreenHost key="first">
            <ThreadScreenFallback>Loading</ThreadScreenFallback>
          </ThreadScreenHost>
        </MagpieDetailsHost>,
      ),
    );
    expect(screen.details).toHaveBeenLastCalledWith({ ...detail, visible: false, active: false });
    act(() =>
      root.render(
        <MagpieDetailsHost>
          <ThreadScreenHost key="second">
            <ThreadScreenBinding
              {...({
                selectedThread: { environmentId: "env", id: "b" },
              } as unknown as ThreadDetailScreenProps)}
              details={{ ...detail, threadId: "b" }}
            />
          </ThreadScreenHost>
        </MagpieDetailsHost>,
      ),
    );
    expect(screen.details).toHaveBeenLastCalledWith({ ...detail, threadId: "b", active: true });
    expect(container.querySelectorAll("aside")).toHaveLength(1);
    expect(container.querySelector("aside")).toBe(first);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("prewarms after the first frame, retains idle details and releases the background WebView", () => {
  vi.useFakeTimers();
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => setTimeout(run, 16));
  vi.stubGlobal("cancelAnimationFrame", clearTimeout);
  vi.stubGlobal("requestIdleCallback", (run: () => void) => setTimeout(run, 10));
  vi.stubGlobal("cancelIdleCallback", clearTimeout);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _cleanup = {
    [Symbol.dispose]: () => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    },
  };
  const container = document.createElement("div");
  const root = createRoot(container);
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  const details = { environmentId: "env", threadId: "a", visible: false, onClose: vi.fn() };
  const draw = (visible: boolean, fallback = false, generation = 1) =>
    act(() =>
      root.render(
        <MagpieEmbedProvider
          value={{ embeddedMode: "magpie-omni", hostId: "host", generation, bottomTabInset: 0 }}
        >
          <MagpieDetailsHost key={generation}>
            <ThreadScreenHost>
              {fallback ? (
                <ThreadScreenFallback>Loading</ThreadScreenFallback>
              ) : (
                <ThreadScreenBinding
                  {...({
                    selectedThread: { environmentId: "env", id: "a" },
                  } as unknown as ThreadDetailScreenProps)}
                  details={{ ...details, visible }}
                />
              )}
            </ThreadScreenHost>
          </MagpieDetailsHost>
        </MagpieEmbedProvider>,
      ),
    );
  screen.details.mockClear();
  draw(false);
  expect(screen.details).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1000));
  const initial = container.querySelector("aside");
  expect(initial).not.toBeNull();
  expect(screen.details).toHaveBeenLastCalledWith({ ...details, active: true });
  expect(screen.externalOverlayOpen).toBe(false);
  draw(true);
  expect(screen.externalOverlayOpen).toBe(true);
  expect(container.querySelector("aside")).toBe(initial);
  draw(false);
  expect(screen.externalOverlayOpen).toBe(false);
  expect(screen.details).toHaveBeenLastCalledWith({ ...details, active: true });
  act(() => vi.advanceTimersByTime(29000));
  draw(true);
  act(() => vi.advanceTimersByTime(5000));
  expect(container.querySelector("aside")).toBe(initial);
  draw(false);
  act(() => vi.advanceTimersByTime(60000));
  expect(container.querySelector("aside")).toBe(initial);
  draw(true);
  setForeground(false);
  expect(container.querySelector("aside")).toBeNull();
  setForeground(true);
  expect(container.querySelector("aside")).not.toBeNull();
  expect(container.querySelector("aside")).not.toBe(initial);
  expect(screen.details).toHaveBeenLastCalledWith({ ...details, visible: true, active: true });
  draw(false);
  setForeground(false);
  expect(container.querySelector("aside")).toBeNull();
  setForeground(true);
  screen.details.mockClear();
  draw(false, false, 2);
  act(() => vi.advanceTimersByTime(100));
  draw(true, false, 2);
  expect(screen.details).toHaveBeenLastCalledWith({ ...details, visible: true, active: true });
  screen.details.mockClear();
  draw(false, false, 3);
  draw(false, true, 3);
  act(() => vi.advanceTimersByTime(1000));
  expect(screen.details).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("never mounts or prewarms a WebView inside a native subagent preview", () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  screen.details.mockClear();
  const root = createRoot(document.createElement("div"));
  const details = { environmentId: "env", threadId: "child", visible: true, onClose: vi.fn() };
  try {
    act(() =>
      root.render(
        <MagpieEmbedProvider
          value={{ embeddedMode: "magpie-omni", hostId: "host", generation: 1, bottomTabInset: 0 }}
        >
          <MagpieDetailsHost>
            <ThreadScreenHost allowDetails={false}>
              <ThreadScreenBinding
                {...({
                  selectedThread: { environmentId: "env", id: "child" },
                  selectedThreadFeed: [],
                } as unknown as ThreadDetailScreenProps)}
                details={details}
              />
            </ThreadScreenHost>
          </MagpieDetailsHost>
        </MagpieEmbedProvider>,
      ),
    );
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.details).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
