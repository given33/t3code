import { act, type ComponentProps, type ReactNode, type Ref } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";
import { mirrorHarness, testUnifiedMirrorMobile } from "./UnifiedMirrorMobile.test";
const mocks = vi.hoisted(() => ({
  web: null as null | Record<string, unknown>,
  surface: null as null | Record<string, unknown>,
  mask: null as null | import("react-native").ViewProps,
  inject: vi.fn(),
  webPanel: vi.fn(async (_visible: boolean) => {}),
  keyboardHeight: 0,
  open: vi.fn(),
  locale: "en",
  scheme: "light" as "light" | "dark",
  permissions: { readOnly: false, actions: true, terminal: false },
  canMove: true,
  moveListeners: new Set<() => void>(),
  links: [] as { environmentId: string; label: string }[],
  state: { hostId: "host", environmentId: "env", generation: 4 },
  prepare: vi.fn(async (_request: unknown) => ({
    url: `http://127.0.0.1:1234/__magpie_enter/${"a".repeat(43)}?to=%2Fenv%2Fthread`,
  })),
}));
vi.mock("../../native/magpieBridge", () => ({
  getMagpieOmniBridge: () => ({
    prepareWebSurface: mocks.prepare,
    setSessionWebPanelVisible: mocks.webPanel,
  }),
}));
vi.mock("../../connection/magpieSession", () => ({
  requireMagpieSessionTransport: () => {
    const prepareSurface = async (session: object, routePath: string) =>
      new URL((await mocks.prepare({ ...session, routePath })).url);
    return {
      nativeSessionForEnvironment: (environmentId: string) =>
        environmentId === mocks.state.environmentId
          ? { state: { ...mocks.state, permissions: mocks.permissions }, prepareSurface }
          : null,
    };
  },
}));
vi.mock("react-native-keyboard-controller", () => ({
  useKeyboardState: (select: (state: { height: number }) => number) =>
    select({ height: mocks.keyboardHeight }),
}));
vi.mock("react-native", () => ({
  useWindowDimensions: () => ({ width: 402, height: 874, fontScale: 1 }),
  AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
  Platform: { OS: "ios", isPad: true },
  ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => true,
    addEventListener: () => ({ remove() {} }),
  },
  Animated: {
    Value: class {
      value: number;
      constructor(value: number) {
        this.value = value;
      }
      stopAnimation() {}
      setValue(value: number) {
        this.value = value;
      }
    },
    timing: (value: { value: number }, options: { toValue: number }) => ({
      start: (done?: (state: { finished: boolean }) => void) => {
        value.value = options.toValue;
        done?.({ finished: true });
      },
    }),
    spring: (value: { value: number }, options: { toValue: number }) => ({
      start: (done?: (state: { finished: boolean }) => void) => {
        value.value = options.toValue;
        done?.({ finished: true });
      },
    }),
    View: ({
      children,
      style,
      ref,
      ...props
    }: {
      children?: ReactNode;
      style?: object;
      ref?: Ref<HTMLDivElement>;
      testID?: string;
    }) => {
      if (props.testID === "magpie-thread-details") mocks.surface = { style, ...props };
      return (
        <div ref={ref} style={{ ...style, transform: undefined }}>
          {children}
        </div>
      );
    },
  },
  View: ({
    children,
    style,
    ...props
  }: {
    children?: ReactNode;
    style?: object;
    testID?: string;
  }) => {
    if (props.testID === "magpie-thread-details") mocks.surface = { style, ...props };
    if (props.testID === "magpie-details-loading-mask") mocks.mask = props;
    const domStyle = style ? { ...style, transform: undefined } : undefined;
    return <div style={domStyle}>{children}</div>;
  },
  Pressable: ({
    children,
    accessibilityLabel,
    onPress,
    disabled,
  }: {
    children?: ReactNode;
    accessibilityLabel: string;
    onPress: () => void;
    disabled?: boolean;
  }) => (
    <button aria-label={accessibilityLabel} disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock("react-native-webview", async () => ({
  WebView: (await import("react")).forwardRef((props, ref) => {
    (ref as { current: unknown }).current = { injectJavaScript: mocks.inject };
    mocks.web = props as Record<string, unknown>;
    return <div data-webview />;
  }),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("gt-react-native", async (importOriginal) => ({
  ...(await importOriginal<typeof import("gt-react-native")>()),
  useLocale: () => mocks.locale,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <span>Loading</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => (name === "arrow.right" ? <span>→</span> : null),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    themeAppearance: mocks.scheme,
    appearance: { baseFontSize: 16 },
  }),
}));
vi.mock("./thread-work-log", () => ({
  CommandCodeText: ({ command }: { command: string }) => <code>{command}</code>,
  ThreadDisclosureChevron: () => null,
  ThreadWorkGroupToggle: ({ summary, onToggle }: { summary: string; onToggle: () => void }) => (
    <button onClick={onToggle}>{summary}</button>
  ),
  WorkLogIcon: () => null,
  workRowSymbolName: (name: string) => name,
}));
vi.mock("./MagpieEmbedContext", () => ({
  useMagpieEmbed: () => ({
    ...mocks.state,
    permissions: mocks.permissions,
    bottomTabInset: 96,
    embeddedMode: "magpie-omni",
  }),
}));
vi.mock("./magpieTheme", () => ({
  useMagpieCanvasColor: () => (mocks.scheme === "dark" ? "#0A0A0A" : "#FFFFFF"),
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({
    dispatch: mirrorHarness.dispatch,
    isFocused: () => true,
    goBack: vi.fn(),
  }),
  useRoute: () => ({ name: "Home" }),
  useIsFocused: () => true,
  StackActions: { push: (name: string, params: object) => ({ name, params }) },
}));
vi.mock("expo-haptics", () => ({ selectionAsync: vi.fn() }));
vi.mock("../../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../../state/presentation", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    connectedEnvironmentIdsAtom: Atom.make(["cloud", "legacy"]),
    useEnvironmentPresentation: () => ({ presentation: { connection: { phase: "connected" } } }),
    environmentPresentations: {
      presentationAtom: (id: string) => Atom.make(mirrorHarness.host(id)),
    },
  };
});
vi.mock(import("@t3tools/client-runtime/state/peerLinks"), async (importOriginal) => ({
  ...(await importOriginal()),
  createPeerLinkEnvironmentAtoms: () =>
    ({
      mirroredCatalog: mirrorHarness.catalog,
      names: () => ({ links: mocks.links }),
      mirroredThread: mirrorHarness.mirror,
      threadItem: mirrorHarness.item,
    }) as never,
}));
vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({
    environments: ["cloud", "legacy", "desktop"].map(mirrorHarness.host),
    presentationById: new Map(),
  }),
}));
vi.mock("../../state/threads", () => ({ startOpeningEnvironmentThread: mirrorHarness.warm }));
vi.mock("../../state/server", () => ({}));
vi.mock("../../state/relay", () => ({}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => true }));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (data: unknown) => ({
    data,
    successResult: data ? { value: data } : null,
    error: null,
    isPending: false,
  }),
}));
vi.mock("../../state/entities", () => ({ useThreadShell: mirrorHarness.shell }));
vi.mock("../../state/linkedThread", () => ({
  useLinkedThreadView: mirrorHarness.stream,
  useConnectLinkedEnvironment: () => ({ connect: mirrorHarness.connect, state: { phase: "idle" } }),
}));
vi.mock("../../state/threadHandoff", async () => {
  const { Atom } = await import("effect/reactivity");
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    mocks.moveListeners.add(listener);
    return () => mocks.moveListeners.delete(listener);
  };
  return {
    useCanMoveThreads: () => useSyncExternalStore(subscribe, () => mocks.canMove),
    threadHandoffEnvironment: {
      start: mirrorHarness.start,
      adopt: { permissionAtom: () => Atom.make(false) },
      options: () => ({ options: [{ environmentId: "cloud", label: "Cloud", reason: null }] }),
    },
  };
});
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: (command: unknown) => command }));
vi.mock("../../state/use-thread-outbox", () => ({ useQueuedThreadKeys: () => new Set() }));
vi.mock("./useHandoffProject", () => ({ useHandoffProject: () => ({}) }));
vi.mock("../layout/adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({ setPrimarySidebarVisible: mirrorHarness.drawer }),
}));
vi.mock("./thread-inspector-navigation", async () => ({
  ThreadInspectorNavigationContext: (await import("react")).createContext(null),
  useOpenThreadInspector: () => () => false,
}));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../components/ui/SheetHeader", () => ({ SheetHeader: () => null }));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../components/ui/Dialog", () => ({}));
vi.mock("../../components/ProviderIcon", () => ({}));
vi.mock("../../components/EnvironmentMachineSymbol", () => ({
  EnvironmentMachineSymbol: () => null,
}));
vi.mock("../../native/StackHeader", () => ({}));
vi.mock("../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: ({ markdown }: { markdown: string }) => <span>{markdown}</span>,
}));
vi.mock("../files/FileMarkdownPreview", () => ({
  useMarkdownPreviewStyles: () => ({ nativeTextStyle: { mutedColor: "gray" } }),
}));
vi.mock("./thread-inspector-header", () => ({
  ThreadInspectorHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
vi.mock("./ReadOnlyComposerBar", () => ({
  ReadOnlyComposerBar: ({ children }: { children: ReactNode }) => <footer>{children}</footer>,
}));
vi.mock("./thread-context-divider", () => ({
  ThreadContextDivider: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
describe("UnifiedMirrorMobile", testUnifiedMirrorMobile);
import { MagpieThreadDetailsWebView } from "./MagpieThreadDetailsWebView";
import {
  allowsDetailsNavigation,
  detailsCoordinatorScript,
  detailsThemeScript,
  prepareThreadDetailsSurface,
  threadDetailsPath,
  threadDetailsTriggerId,
} from "./magpieThreadDetailsWebViewBridge";
type WebProps = ComponentProps<typeof import("react-native-webview").WebView>;
const web = () => mocks.web as WebProps;
async function render(visible = true) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  mocks.scheme = "light";
  mocks.locale = "en";
  mocks.permissions = { readOnly: false, actions: true, terminal: false };
  mocks.canMove = true;
  mocks.links = [];
  mocks.state = { hostId: "host", environmentId: "env", generation: 4 };
  const container = document.createElement("div"),
    root = createRoot(container),
    close = vi.fn();
  let route = { environmentId: "env", threadId: "thread", visible, active: true };
  const draw = () =>
    root.render(
      <MagpieThreadDetailsWebView {...route} onClose={close} onOpenExternal={mocks.open} />,
    );
  await act(async () => draw());
  return {
    container,
    close,
    rerender: (next: Partial<typeof route> = {}) => {
      route = { ...route, ...next };
      return act(draw);
    },
    [Symbol.dispose]() {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}
function coordinator(clicksBeforeCard = 1, extraHTML = "") {
  vi.useFakeTimers();
  const initialURL = window.location.href;
  const initialPushState = history.pushState,
    initialReplaceState = history.replaceState;
  document.body.innerHTML = `<main data-thread-panel-toggle><button>Details</button></main>${extraHTML}`;
  history.replaceState(null, "", "/env/thread");
  const run = (script: string) =>
    new Function(
      "window",
      "document",
      "history",
      "location",
      "MutationObserver",
      "requestAnimationFrame",
      "getComputedStyle",
      "KeyboardEvent",
      "PopStateEvent",
      script,
    )(
      window,
      document,
      history,
      location,
      MutationObserver,
      window.requestAnimationFrame,
      getComputedStyle,
      KeyboardEvent,
      PopStateEvent,
    );
  const messages: { type: string; mode?: string; ready?: boolean }[] = [];
  const frames: FrameRequestCallback[] = [];
  const animation = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    frames.push(callback);
    return frames.length;
  });
  const rects = vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(function (
    this: HTMLElement,
  ) {
    return [{ width: this.hasAttribute("data-zero-size") ? 0 : 100, height: 100 }] as never;
  });
  Object.assign(window, {
    ReactNativeWebView: { postMessage: (value: string) => messages.push(JSON.parse(value)) },
  });
  const click = vi.fn(() => {
    if (click.mock.calls.length < clicksBeforeCard) return;
    const popup = document.createElement("div");
    popup.dataset.slot = "popover-positioner";
    popup.innerHTML =
      '<div data-slot="popover-popup" role="dialog"><section data-thread-details-card>Official details</section></div>';
    document.body.appendChild(popup);
  });
  document.querySelector("button")!.addEventListener("click", click);
  run(detailsCoordinatorScript("/env/thread"));
  return {
    messages,
    click,
    run,
    async flush() {
      await Promise.resolve();
      for (const frame of frames.splice(0)) frame(0);
      await Promise.resolve();
    },
    [Symbol.dispose]() {
      run(
        "window.__MAGPIE_WEB_DETAILS__?.dispose();delete window.__MAGPIE_WEB_DETAILS__;delete window.ReactNativeWebView;",
      );
      animation.mockRestore();
      rects.mockRestore();
      history.pushState = initialPushState;
      history.replaceState = initialReplaceState;
      history.replaceState(null, "", initialURL);
      document.body.replaceChildren();
      document.documentElement.classList.remove(
        "magpie-booting",
        "magpie-thread-route",
        "magpie-details",
        "magpie-feature",
        "dark",
      );
      vi.useRealTimers();
    },
  };
}
describe("Magpie thread details WebView", () => {
  it("prepares a generation scoped local surface with encoded delegated thread IDs", async () => {
    await prepareThreadDetailsSurface("env", "delegate%3Achild:1", mocks.state);
    expect(mocks.prepare).toHaveBeenLastCalledWith({
      hostId: "host",
      generation: 4,
      routePath: "/env/delegate%253Achild%3A1",
    });
    expect(threadDetailsPath("env space", "child:1")).toBe("/env%20space/child%3A1");
    const request = prepareThreadDetailsSurface("env", "thread", mocks.state);
    mocks.permissions = { readOnly: true, actions: false, terminal: false };
    await expect(request).rejects.toThrow("Host changed");
  });
  it("injects the initial theme, updates it, tracks feature mode, returns and closes", async () => {
    using screen = await render();
    expect(web().injectedJavaScriptBeforeContentLoaded).toContain('theme-appearance-mode","light"');
    expect((screen.container.firstElementChild as HTMLElement).style.bottom).toBe("0px");
    mocks.scheme = "dark";
    screen.rerender();
    expect(mocks.inject).toHaveBeenLastCalledWith(detailsThemeScript("dark"));
    act(() =>
      web().onMessage?.({
        nativeEvent: { data: JSON.stringify({ type: "viewState", mode: "feature", ready: true }) },
      } as never),
    );
    expect(screen.container.textContent).not.toContain("Thread");
    expect(screen.container.textContent).toContain("返回详情");
    act(() =>
      screen.container
        .querySelector<HTMLButtonElement>('[aria-label="Back to thread details"]')!
        .click(),
    );
    expect(mocks.inject).toHaveBeenLastCalledWith(
      "window.__MAGPIE_WEB_DETAILS__?.backToDetails();true;",
    );
    act(() =>
      web().onMessage?.({
        nativeEvent: { data: '{"type":"viewState","mode":"details","ready":true}' },
      } as never),
    );
    expect(screen.container.querySelector('[aria-label="Back to thread details"]')).toBeNull();
    act(() => web().onMessage?.({ nativeEvent: { data: '{"type":"dismiss"}' } } as never));
    expect(screen.close).toHaveBeenCalledOnce();
  });
  it("always sends Fabric a transform array across visibility transitions", async () => {
    using screen = await render(false);
    for (const visible of [false, true, false, true]) {
      await act(async () => screen.rerender({ visible }));
      expect(mocks.surface).toMatchObject({
        style: {
          transformOrigin: "right top",
          transform: [{ translateY: { value: visible ? 0 : -12 } }, { scale: 1 }],
        },
      });
    }
  });
  it("measures the native trigger and its pane relative to the unscaled details host", async () => {
    using screen = await render();
    const header = document.createElement("header");
    const button = document.createElement("button");
    button.id = threadDetailsTriggerId("env", "thread");
    header.appendChild(button);
    document.body.appendChild(header);
    using rootRect = vi.spyOn(document.documentElement, "getBoundingClientRect");
    try {
      rootRect.mockReturnValue(new DOMRect(0, 0, 1194, 834));
      screen.container.getBoundingClientRect = () => new DOMRect(260, 0, 934, 834);
      header.getBoundingClientRect = () => new DOMRect(280, 0, 610, 103);
      button.getBoundingClientRect = () => new DOMRect(768, 65, 32, 32);
      const onLayout = mocks.surface!.onLayout as () => void;
      onLayout();
      expect(mocks.inject).toHaveBeenLastCalledWith(
        'window.__MAGPIE_WEB_DETAILS__?.setPlacement({"width":934,"pad":true,"panelWidth":358,"left":20,"right":304,"anchor":524});true;',
      );
    } finally {
      header.remove();
    }
  });
  it("retains the same web document when hidden and changes thread routes without another native surface", async () => {
    using screen = await render();
    const mounted = screen.container.querySelector("[data-webview]");
    const initialSource = web().source;
    act(() =>
      web().onMessage?.({
        nativeEvent: { data: '{"type":"viewState","mode":"details","ready":true}' },
      } as never),
    );
    await act(async () => screen.rerender({ visible: false }));
    expect(mocks.surface).toMatchObject({
      style: {
        opacity: 0,
        zIndex: -1,
        transform: [{ translateY: { value: -12 } }, { scale: expect.anything() }],
      },
      pointerEvents: "none",
      accessibilityViewIsModal: false,
      accessibilityElementsHidden: true,
      importantForAccessibility: "no-hide-descendants",
    });
    expect(mocks.surface?.style).not.toHaveProperty("display");
    const pause = "window.__MAGPIE_WEB_DETAILS__?.pause();true;";
    expect(mocks.inject).toHaveBeenLastCalledWith(pause);
    screen.rerender({ threadId: "intermediate" });
    expect(mocks.inject).toHaveBeenLastCalledWith(pause);
    screen.rerender({ threadId: "second:child" });
    expect(mocks.inject).toHaveBeenLastCalledWith(pause);
    expect(mocks.inject.mock.calls.some(([script]) => script.includes("?.resume("))).toBe(false);
    screen.rerender({ visible: true });
    expect(screen.container.textContent).toContain("Loading");
    act(() =>
      web().onMessage?.({
        nativeEvent: {
          data: '{"type":"viewState","mode":"details","route":"/env/second%3Achild","ready":true}',
        },
      } as never),
    );
    expect(screen.container.textContent).not.toContain("Loading");
    expect(screen.container.querySelector("[data-webview]")).toBe(mounted);
    expect(web().source).toEqual(initialSource);
    expect(mocks.prepare).toHaveBeenCalledOnce();
    expect(mocks.inject).toHaveBeenLastCalledWith(
      'window.__MAGPIE_WEB_DETAILS__?.refreshVisible("/env/second%3Achild",true);true;',
    );
    mocks.state = { ...mocks.state, generation: 5 };
    await act(async () => screen.rerender());
    expect(screen.container.querySelector("[data-webview]")).not.toBe(mounted);
    expect(mocks.prepare).toHaveBeenCalledTimes(2);
    mocks.state = { ...mocks.state, hostId: "other" };
    await act(async () => screen.rerender());
    expect(mocks.prepare).toHaveBeenCalledTimes(3);
    const previous = screen.container.querySelector("[data-webview]");
    mocks.state = { ...mocks.state, environmentId: "peer", hostId: "local" };
    await act(async () => screen.rerender({ environmentId: "peer", threadId: "second:child" }));
    expect(screen.container.querySelector("[data-webview]")).not.toBe(previous);
    expect(web().incognito).toBe(true);
    expect(mocks.prepare).toHaveBeenLastCalledWith({
      hostId: "local",
      generation: 5,
      routePath: "/peer/second%3Achild",
    });
    await act(async () => screen.rerender({ environmentId: "direct" }));
    expect(screen.container.querySelector("[data-webview]")).toBeNull();
  });
  it("finishes hydrating the hidden card, then opens it without another loading frame or request", async () => {
    using screen = await render(false);
    using page = coordinator(2);
    const wake = vi.fn();
    window.addEventListener("online", wake);
    using _cleanup = { [Symbol.dispose]: () => window.removeEventListener("online", wake) };
    mocks.inject.mockImplementation((script: string) => page.run(script));
    using _inject = { [Symbol.dispose]: () => mocks.inject.mockReset() };
    act(() => web().onLoadEnd?.({} as never));
    await page.flush();
    expect(page.messages.at(-1)).toMatchObject({ ready: false });
    await vi.advanceTimersByTimeAsync(50);
    await page.flush();
    await page.flush();
    const ready = page.messages.at(-1);
    expect(ready).toMatchObject({ ready: true, route: "/env/thread" });
    act(() => web().onMessage?.({ nativeEvent: { data: JSON.stringify(ready) } } as never));
    expect(wake).not.toHaveBeenCalled();
    expect(document.documentElement.dataset.magpieDetailsRoute).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    screen.rerender({ visible: true });
    expect(screen.container.textContent).not.toContain("Loading");
    expect(document.documentElement.dataset.magpieDetailsRoute).toBe("/env/thread");
    expect(wake).toHaveBeenCalledOnce();
    expect(mocks.prepare).toHaveBeenCalledOnce();
    screen.rerender({ visible: false });
    expect(document.documentElement.dataset.magpieDetailsRoute).toBeUndefined();
    screen.rerender({ threadId: "transient" });
    screen.rerender({ threadId: "second:child" });
    await act(async () => vi.advanceTimersByTimeAsync(250));
    expect(location.pathname).toBe("/env/second%3Achild");
    expect(mocks.inject.mock.calls.filter(([script]) => script.includes("transient"))).toEqual([]);
    screen.rerender({ threadId: "unfocused" });
    screen.rerender({ active: false });
    await act(async () => vi.advanceTimersByTimeAsync(20000));
    expect(location.pathname).toBe("/env/second%3Achild");
    expect(vi.getTimerCount()).toBe(0);
  });
  it("shows only source link names on an older menu's disabled spinner and clears them on revocation", async () => {
    using screen = await render(false);
    using page = coordinator();
    mocks.inject.mockImplementation((script: string) => page.run(script));
    using _inject = { [Symbol.dispose]: () => mocks.inject.mockReset() };
    mocks.links = [{ environmentId: "other", label: "Office <b>Mac</b>" }];
    act(() => web().onLoadEnd?.({} as never));
    await page.flush();
    await page.flush();
    const card = document.querySelector<HTMLElement>("[data-thread-details-card]")!;
    card.dataset.workspaceFocusKey = "details:env:thread";
    card.innerHTML =
      '<button data-composer-context-control aria-haspopup="menu" aria-expanded="true" aria-controls="machines"></button>';
    const menu = document.createElement("div");
    menu.id = "machines";
    menu.dataset.slot = "menu-popup";
    menu.innerHTML =
      '<div data-slot="menu-group"><div data-slot="menu-item" aria-disabled="true"><svg role="status"></svg>Checking</div></div>';
    document.body.appendChild(menu);
    const row = menu.querySelector<HTMLElement>('[data-slot="menu-item"]')!;
    act(() =>
      web().onMessage?.({ nativeEvent: { data: JSON.stringify(page.messages.at(-1)) } } as never),
    );
    screen.rerender({ visible: true });
    await page.flush();
    expect(row.dataset.magpieLinkedNames).toBe("Office <b>Mac</b>");
    expect(row.querySelector("b")).toBeNull();
    expect(row.getAttribute("aria-disabled")).toBe("true");
    mocks.canMove = false;
    act(() => mocks.moveListeners.forEach((notify) => notify()));
    await page.flush();
    expect(row.dataset.magpieLinkedNames).toBeUndefined();
    page.run('window.__MAGPIE_WEB_DETAILS__.setLinkedNames("/env/other",["Wrong"])');
    await page.flush();
    expect(row.dataset.magpieLinkedNames).toBeUndefined();
    mocks.canMove = true;
    act(() => mocks.moveListeners.forEach((notify) => notify()));
    await page.flush();
    expect(row.dataset.magpieLinkedNames).toBe("Office <b>Mac</b>");
    row.replaceChildren("Confirmed by Web");
    await page.flush();
    await page.flush();
    expect(row.dataset.magpieLinkedNames).toBeUndefined();
    const previous = screen.container.querySelector("[data-webview]");
    mocks.permissions = { readOnly: true, actions: false, terminal: false };
    await act(async () => screen.rerender());
    expect(screen.container.querySelector("[data-webview]")).not.toBe(previous);
    expect(screen.container.textContent).toBe("Loading");
  });
  it("discards failed prewarms and recovers a stalled switch only once on the current route", async () => {
    vi.useFakeTimers();
    try {
      using screen = await render(false);
      act(() => web().onContentProcessDidTerminate?.({} as never));
      await act(async () => screen.rerender({ threadId: "new", visible: true }));
      expect(mocks.prepare).toHaveBeenLastCalledWith(
        expect.objectContaining({ routePath: "/env/new" }),
      );
      expect(screen.container.querySelector("[data-webview]")).not.toBeNull();
      await act(async () => screen.rerender({ threadId: "current" }));
      act(() =>
        web().onMessage?.({
          nativeEvent: {
            data: '{"type":"viewState","mode":"details","route":"/env/new","ready":true}',
          },
        } as never),
      );
      await act(async () => vi.advanceTimersByTimeAsync(5000));
      expect(mocks.prepare).toHaveBeenLastCalledWith(
        expect.objectContaining({ routePath: "/env/current" }),
      );
      await act(async () => vi.advanceTimersByTimeAsync(20000));
      expect(mocks.prepare).toHaveBeenCalledTimes(3);
      expect(screen.container.querySelector('[aria-label="Retry"]')).not.toBeNull();
      await act(async () => screen.rerender({ visible: false }));
      await act(async () => screen.rerender({ visible: true }));
      expect(mocks.prepare).toHaveBeenCalledTimes(4);
      expect(screen.container.querySelector("[data-webview]")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
  it("only times out while visible and cancels the deadline when ready or hidden", async () => {
    vi.useFakeTimers();
    try {
      using screen = await render(false);
      act(() => web().onLoadEnd?.({} as never));
      act(() => vi.advanceTimersByTime(25000));
      expect(screen.container.querySelector("[data-webview]")).not.toBeNull();
      expect(vi.getTimerCount()).toBe(0);

      screen.rerender({ visible: true });
      act(() => vi.advanceTimersByTime(19999));
      expect(screen.container.querySelector('[aria-label="Retry"]')).toBeNull();
      act(() => vi.advanceTimersByTime(1));
      expect(screen.container.querySelector('[aria-label="Retry"]')).not.toBeNull();
      act(() => screen.container.querySelector<HTMLButtonElement>('[aria-label="Retry"]')!.click());
      await act(async () => {});
      act(() => web().onLoadEnd?.({} as never));
      screen.rerender({ visible: false });
      act(() => vi.advanceTimersByTime(25000));
      expect(vi.getTimerCount()).toBe(0);
      screen.rerender({ visible: true });
      act(() => vi.advanceTimersByTime(19000));
      act(() =>
        web().onMessage?.({
          nativeEvent: { data: '{"type":"viewState","mode":"details","ready":true}' },
        } as never),
      );
      expect(vi.getTimerCount()).toBe(0);
      act(() => vi.advanceTimersByTime(25000));
      expect(screen.container.textContent).not.toContain("Thread");
      expect(screen.container.querySelector('[aria-label="Retry"]')).toBeNull();
      screen.rerender({ visible: false });
      screen.rerender({ visible: true });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
  it("merges the web language before boot, handles corrupt settings, and updates the Chinese title", async () => {
    using screen = await render();
    localStorage.setItem(
      "t3code:client-settings:v1",
      JSON.stringify({ fontSize: 18, language: "en", sideThreadOpenTarget: "panel" }),
    );
    const storage = vi.fn();
    window.addEventListener("storage", storage);
    try {
      new Function(detailsThemeScript("dark", "zh-Hans-CN"))();
      expect(JSON.parse(localStorage.getItem("t3code:client-settings:v1")!)).toEqual({
        fontSize: 18,
        language: "zh",
        sideThreadOpenTarget: "panel",
      });
      expect(storage).toHaveBeenCalledWith(
        expect.objectContaining({
          key: "t3code:client-settings:v1",
          newValue: '{"fontSize":18,"language":"zh","sideThreadOpenTarget":"panel"}',
        }),
      );
      localStorage.setItem("t3code:client-settings:v1", "invalid");
      new Function(detailsThemeScript("light", "pt-PT"))();
      expect(JSON.parse(localStorage.getItem("t3code:client-settings:v1")!)).toEqual({
        language: "pt-BR",
      });
      mocks.locale = "zh-Hans";
      screen.rerender();
      expect(screen.container.textContent).not.toContain("会话详情");
      expect(mocks.inject).toHaveBeenLastCalledWith(detailsThemeScript("light", "zh-Hans"));
      expect(web().injectedJavaScriptBeforeContentLoaded).toContain("t3code:client-settings:v1");
    } finally {
      window.removeEventListener("storage", storage);
      localStorage.clear();
      document.documentElement.classList.remove("dark");
    }
  });
  it("changes the coordinator route and returns to the new thread after visiting a feature", async () => {
    using page = coordinator();
    await page.flush();
    page.run('window.__MAGPIE_WEB_DETAILS__.setRoute("/env/other")');
    await page.flush();
    expect(location.pathname).toBe("/env/other");
    history.pushState(null, "", "/env/other/files");
    page.run("window.__MAGPIE_WEB_DETAILS__.backToDetails()");
    await page.flush();
    expect(location.pathname).toBe("/env/other");
    expect(page.messages.at(-1)).toMatchObject({ mode: "details", ready: true });
  });
  it("restores the coordinator at load end and requests a fresh readiness acknowledgement", async () => {
    using screen = await render();
    using page = coordinator();
    await page.flush();
    await page.flush();
    expect(page.messages.at(-1)).toMatchObject({ ready: true });
    page.messages.length = 0;
    page.run('window.__MAGPIE_WEB_DETAILS__.refreshVisible("/env/thread")');
    await page.flush();
    expect(page.messages.at(-1)).toMatchObject({ ready: true });
    page.run("window.__MAGPIE_WEB_DETAILS__.dispose();delete window.__MAGPIE_WEB_DETAILS__;");
    mocks.inject.mockClear();
    act(() => web().onLoadEnd?.({} as never));
    for (const [script] of mocks.inject.mock.calls) page.run(script);
    await page.flush();
    expect(document.documentElement.classList.contains("magpie-details")).toBe(true);
    expect(screen.container.querySelector('[aria-label="Retry"]')).toBeNull();
  });
  it("does not let a retired WebKit process fail its replacement after retry", async () => {
    using screen = await render();
    const previous = web();
    act(() => previous.onHttpError?.({} as never));
    await act(async () =>
      screen.container.querySelector<HTMLButtonElement>('[aria-label="Retry"]')!.click(),
    );
    act(() => previous.onContentProcessDidTerminate?.({} as never));
    expect(screen.container.querySelector("[data-webview]")).not.toBeNull();
    expect(mocks.prepare).toHaveBeenCalledTimes(2);
  });
  it("intercepts external navigation and retries HTTP, process and native loading errors", async () => {
    using screen = await render();
    const shouldLoad = web().onShouldStartLoadWithRequest!;
    expect(shouldLoad({ url: "https://github.com/example/repo/pull/1" } as never)).toBe(false);
    expect(mocks.open).toHaveBeenCalledWith("https://github.com/example/repo/pull/1");
    expect(shouldLoad({ url: "http://127.0.0.1:4321/" } as never)).toBe(false);
    for (const handler of ["onHttpError", "onContentProcessDidTerminate", "onError"] as const) {
      act(() => (web()[handler] as () => void)());
      expect(screen.container.textContent).toContain("无法加载会话详情，请重试");
      await act(async () =>
        screen.container.querySelector<HTMLButtonElement>('[aria-label="Retry"]')!.click(),
      );
      expect(screen.container.querySelector("[data-webview]")).not.toBeNull();
    }
    expect(mocks.prepare).toHaveBeenCalledTimes(4);
  });
  it("rejects drags, cancellations and mismatched touches on the native loading mask", async () => {
    using screen = await render();
    const mask = mocks.mask!;
    const touch = (pageY: number, identifier = 1, touches = 0) =>
      ({ nativeEvent: { identifier, pageX: 0, pageY, touches: Array(touches) } }) as never;
    const start = () => mask.onTouchStart!(touch(0, 1, 1));
    start();
    mask.onTouchMove!(touch(32, 1, 1));
    mask.onTouchEnd!(touch(0));
    start();
    mask.onTouchCancel!(touch(0));
    mask.onTouchEnd!(touch(0));
    start();
    mask.onTouchEnd!(touch(8));
    start();
    mask.onTouchEnd!(touch(0, 2));
    expect(screen.close).not.toHaveBeenCalled();
    start();
    mask.onTouchEnd!(touch(7));
    expect(screen.close).toHaveBeenCalledOnce();
  });
  it("keeps the native loading mask until readiness, with a bounded and disposable fallback", async () => {
    vi.useFakeTimers();
    try {
      using screen = await render();
      expect(screen.container.textContent).toBe("Loading");
      act(() => web().onLoadEnd?.({} as never));
      expect(screen.container.textContent).toBe("Loading");
      act(() =>
        web().onMessage?.({
          nativeEvent: { data: '{"type":"viewState","mode":"details","ready":false}' },
        } as never),
      );
      await act(async () => vi.advanceTimersByTimeAsync(19999));
      expect(screen.container.textContent).toBe("Loading");
      act(() =>
        web().onMessage?.({
          nativeEvent: { data: '{"type":"viewState","mode":"details","ready":true}' },
        } as never),
      );
      expect(screen.container.textContent).not.toContain("Thread");
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
    vi.useFakeTimers();
    try {
      using screen = await render();
      act(() => web().onLoadEnd?.({} as never));
      await act(async () => vi.advanceTimersByTimeAsync(20000));
      expect(screen.container.textContent).not.toContain("Thread");
      await act(async () =>
        screen.container.querySelector<HTMLButtonElement>('[aria-label="Retry"]')!.click(),
      );
      // A visible retry owns its deadline as soon as the new surface URL resolves.
      expect(vi.getTimerCount()).toBe(1);
      expect(screen.container.textContent).toBe("Loading");
      act(() => web().onLoadEnd?.({} as never));
    } finally {
      await vi.advanceTimersByTimeAsync(0);
      expect(vi.getTimerCount()).toBe(0);
      vi.useRealTimers();
    }
  });
  it("opens details despite keepMounted closed sheets and retries pre-hydration clicks", async () => {
    using page = coordinator(2, '<div data-slot="sheet-popup" data-closed role="dialog"></div>');
    expect(document.documentElement.classList.contains("magpie-booting")).toBe(true);
    await page.flush();
    expect(page.click).toHaveBeenCalledTimes(1);
    expect(page.messages.at(-1)).toMatchObject({ mode: "details", ready: false });
    await vi.advanceTimersByTimeAsync(49);
    await page.flush();
    expect(page.click).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await page.flush();
    await page.flush();
    expect(page.click).toHaveBeenCalledTimes(2);
    expect(page.messages.at(-1)).toMatchObject({ mode: "details", ready: true });
    expect(document.documentElement.classList.contains("magpie-booting")).toBe(false);
    await vi.advanceTimersByTimeAsync(20000);
    await page.flush();
    expect(page.click).toHaveBeenCalledTimes(2);
  });
  it("opens the live header when an inactive workspace still has a details toggle", async () => {
    using page = coordinator();
    const liveButton = document.querySelector("button")!;
    liveButton.remove();
    document.body.insertAdjacentHTML(
      "afterbegin",
      '<div aria-hidden="true"><div data-thread-panel-toggle><button>Old</button></div></div><button data-thread-panel-toggle data-zero-size>Hidden</button>',
    );
    await page.flush();
    expect(page.messages.at(-1)).toMatchObject({ ready: false });
    document.querySelector("main")!.appendChild(liveButton);
    await page.flush();
    await page.flush();
    expect(page.click).toHaveBeenCalledOnce();
    expect(page.messages.at(-1)).toMatchObject({ ready: true });
  });
  it("backs off during hydration and stops after a bounded number of attempts", async () => {
    using page = coordinator(Infinity);
    await page.flush();
    for (let attempt = 1; attempt < 40; attempt++) {
      await vi.advanceTimersByTimeAsync(500);
      await page.flush();
    }
    const count = page.click.mock.calls.length;
    expect(count).toBeGreaterThan(1);
    expect(count).toBeLessThanOrEqual(16);
    await vi.advanceTimersByTimeAsync(20000);
    await page.flush();
    expect(page.click).toHaveBeenCalledTimes(count);
    expect(document.documentElement.classList.contains("magpie-booting")).toBe(true);
    page.run("window.__MAGPIE_WEB_DETAILS__.backToDetails()");
    await page.flush();
    expect(page.click).toHaveBeenCalledTimes(count + 1);
  });
  it("does not toggle an opening panel shut or observe chat streaming while hidden", async () => {
    using page = coordinator(Infinity);
    await page.flush();
    document.querySelector("button")!.setAttribute("aria-expanded", "true");
    await vi.advanceTimersByTimeAsync(100);
    await page.flush();
    expect(page.click).toHaveBeenCalledOnce();
    page.run("window.__MAGPIE_WEB_DETAILS__.pause()");
    const count = page.messages.length;
    document.querySelector("button")!.removeAttribute("aria-expanded");
    document.body.appendChild(document.createElement("div"));
    await vi.advanceTimersByTimeAsync(1000);
    await page.flush();
    expect(page.messages).toHaveLength(count);
    expect(page.click).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    page.run('window.__MAGPIE_WEB_DETAILS__.resume("/env/thread")');
    await page.flush();
    expect(page.click).toHaveBeenCalledTimes(2);
  });
  it("waits for the official card of the requested thread after a route switch", async () => {
    using page = coordinator();
    await page.flush();
    await page.flush();
    const popup = document.querySelector('[data-slot="popover-popup"]')!;
    popup.setAttribute("data-workspace-focus-key", "details:env:thread");
    page.run('window.__MAGPIE_WEB_DETAILS__.setRoute("/env/second%3Achild")');
    await page.flush();
    expect(page.messages.at(-1)).toMatchObject({ mode: "details", ready: false });
    popup.setAttribute("data-workspace-focus-key", "details:env:second:child");
    await page.flush();
    expect(page.messages.at(-1)).toMatchObject({ mode: "details", ready: true });
  });
  it("ignores closed, hidden, transparent and zero-size feature panels", async () => {
    using page = coordinator();
    await page.flush();
    await page.flush();
    for (const attrs of [
      "hidden",
      "data-closed",
      "data-ending-style",
      'aria-hidden="true"',
      'data-state="closed"',
      'style="display:none"',
      'style="visibility:hidden"',
      'style="opacity:0"',
      "data-zero-size",
    ]) {
      const holder = document.createElement("div");
      holder.innerHTML = `<div data-slot="sheet-popup" ${attrs}></div>`;
      document.body.appendChild(holder);
      await page.flush();
      expect(page.messages.at(-1), attrs).toMatchObject({ mode: "details", ready: true });
      holder.remove();
    }
    for (const attrs of ["hidden", "data-closed", 'aria-hidden="true"']) {
      const holder = document.createElement("div");
      holder.innerHTML = `<div ${attrs}><div data-slot="dialog-popup"></div></div>`;
      document.body.appendChild(holder);
      await page.flush();
      expect(page.messages.at(-1)?.mode).toBe("details");
      holder.remove();
    }
  });
  it("keeps the handoff machine picker clickable when the details card is hidden behind a modal", async () => {
    using page = coordinator();
    await page.flush();
    const card = document.querySelector<HTMLElement>("[data-thread-details-card]")!;
    const viewport = document.createElement("div");
    viewport.dataset.slot = "dialog-viewport";
    viewport.innerHTML =
      '<div role="dialog" data-slot="dialog-popup"><button role="radio">Cloud</button></div>';
    document.body.appendChild(viewport);
    await page.flush();
    expect(page.messages.at(-1)?.mode).toBe("dialog");
    const target = viewport.querySelector("button")!;
    expect(getComputedStyle(target).visibility).toBe("visible");
    expect(getComputedStyle(target).pointerEvents).toBe("auto");
    expect(getComputedStyle(card).pointerEvents).toBe("none");
    viewport.remove();
    await page.flush();
    expect(page.messages.at(-1)?.mode).toBe("details");
    expect(getComputedStyle(card).pointerEvents).toBe("auto");
  });
  it("corrects a panel-relative card against the visible viewport across resizes and reopening", async () => {
    const viewport = new EventTarget();
    vi.stubGlobal("visualViewport", viewport);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    using page = coordinator();
    await page.flush();
    const card = document.querySelector<HTMLElement>("[data-thread-details-card]")!;
    const style = document.documentElement.style;
    using pageWidth = vi.spyOn(document.documentElement, "clientWidth", "get");
    card.getBoundingClientRect = () => {
      const width = Math.min(
        296,
        Number.parseFloat(style.getPropertyValue("--magpie-details-limit")),
      );
      const shift = Number.parseFloat(style.getPropertyValue("--magpie-details-shift")) || 0;
      return new DOMRect(296 - 12 - width + shift, 6, width, 340);
    };
    const place = async (width: number, anchor: number, left = 0, right = 0) => {
      pageWidth.mockReturnValue(width);
      Object.assign(viewport, { width, offsetLeft: 0 });
      page.run(
        `window.__MAGPIE_WEB_DETAILS__.setPlacement(${JSON.stringify({ width, anchor, left, right })})`,
      );
      await page.flush();
      return card.getBoundingClientRect();
    };
    expect((await place(402, 296)).right).toBe(390);
    pageWidth.mockReturnValue(320);
    window.dispatchEvent(new Event("resize"));
    await page.flush();
    expect(card.getBoundingClientRect().right).toBe(308);
    expect((await place(320, 214)).left).toBe(12);
    expect((await place(874, 768, 62, 62)).right).toBe(800);
    expect((await place(834, 490, 210, 60)).left).toBe(342);
    const narrow = await place(285, 179, 10, 15);
    expect([narrow.left, narrow.right]).toEqual([22, 258]);
    await place(402, 296);
    Object.assign(viewport, { width: 280, offsetLeft: 36 });
    viewport.dispatchEvent(new Event("resize"));
    await page.flush();
    const resized = card.getBoundingClientRect();
    expect([resized.left, resized.right]).toEqual([48, 304]);
    page.run("window.__MAGPIE_WEB_DETAILS__.pause()");
    await place(402, 296);
    expect(card.getBoundingClientRect().left).toBe(48);
    page.run('window.__MAGPIE_WEB_DETAILS__.resume("/env/thread")');
    await page.flush();
    expect(card.getBoundingClientRect().left).toBe(94);
  });
  it("layers Base UI overlays above details and hides duplicate chat only on the original route", async () => {
    using page = coordinator();
    await page.flush();
    await page.flush();
    const root = document.documentElement;
    expect(root.classList.contains("magpie-thread-route")).toBe(true);
    expect(getComputedStyle(document.body).visibility).toBe("hidden");
    expect(getComputedStyle(document.querySelector("[data-thread-details-card]")!).zIndex).toBe(
      "40",
    );
    expect(
      getComputedStyle(document.querySelector('[data-slot="popover-positioner"]')!).zIndex,
    ).toBe("auto");
    const card = getComputedStyle(document.querySelector("[data-thread-details-card]")!);
    expect(card.top).toBe("6px");
    expect(card.right).toBe("12px");
    expect(card.height).toBe("auto");
    expect(card.borderRadius).not.toBe("0px");
    for (const [slot, zIndex, mode] of [
      ["popover-backdrop", "130", "details"],
      ["popover-positioner", "130", "details"],
      ["popover-popup", "130", "details"],
      ["menu-positioner", "130", "details"],
      ["menu-popup", "130", "details"],
      ["tooltip-positioner", "130", "details"],
      ["toast-viewport", "130", "details"],
      ["sheet-backdrop", "60", "details"],
      ["sheet-viewport", "60", "details"],
      ["sheet-popup", "60", "sheet"],
      ["dialog-backdrop", "80", "details"],
      ["dialog-viewport", "80", "details"],
      ["dialog-popup", "80", "dialog"],
    ]) {
      const overlay = document.createElement("div");
      overlay.dataset.slot = slot;
      if (slot === "sheet-popup" || slot === "dialog-popup") overlay.setAttribute("role", "dialog");
      document.body.appendChild(overlay);
      await page.flush();
      expect(getComputedStyle(overlay).visibility).toBe("visible");
      expect(getComputedStyle(overlay).zIndex).toBe(zIndex);
      expect(page.messages.at(-1)?.mode).toBe(mode);
      overlay.remove();
      await page.flush();
    }
    for (const [attribute, value, zIndex, mode] of [
      ["data-right-panel-sheet", "", "60", "sheet"],
      ["role", "dialog", "80", "dialog"],
      ["role", "alertdialog", "80", "dialog"],
      ["role", "menu", "130", "details"],
      ["role", "listbox", "130", "details"],
    ] as const) {
      const overlay = document.createElement("div");
      overlay.setAttribute(attribute, value);
      document.body.appendChild(overlay);
      await page.flush();
      expect(getComputedStyle(overlay).visibility).toBe("visible");
      expect(getComputedStyle(overlay).zIndex).toBe(zIndex);
      expect(page.messages.at(-1)?.mode).toBe(mode);
      overlay.remove();
      await page.flush();
    }
    for (const path of ["/pull-requests", "/issues", "/settings/appearance"]) {
      window.history.pushState(null, "", path);
      document.querySelector("main")!.textContent = path;
      await page.flush();
      expect(page.messages.at(-1)).toMatchObject({ mode: "feature", ready: true });
      expect(root.classList.contains("magpie-thread-route")).toBe(false);
      expect(root.classList.contains("magpie-details")).toBe(false);
      expect(getComputedStyle(document.body).visibility).toBe("visible");
      page.run("window.__MAGPIE_WEB_DETAILS__.backToDetails()");
      await page.flush();
      expect(window.location.pathname).toBe("/env/thread");
      expect(page.messages.at(-1)?.mode).toBe("details");
    }
    for (const slot of ["sheet-popup", "dialog-popup", "popover-popup"]) {
      const overlay = document.createElement("div");
      overlay.dataset.slot = slot;
      overlay.innerHTML = `<button data-slot="${slot.replace("popup", "close")}">Close</button>`;
      overlay.querySelector("button")!.addEventListener("click", () => overlay.remove());
      document.body.appendChild(overlay);
      await page.flush();
      page.run("window.__MAGPIE_WEB_DETAILS__.backToDetails()");
      await page.flush();
      expect(overlay.isConnected).toBe(false);
      expect(page.messages.at(-1)?.mode).toBe("details");
    }
    expect(page.click).toHaveBeenCalledOnce();
    page.run(detailsThemeScript("dark"));
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    page.run(detailsThemeScript("light"));
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });
  it("limits origins and coordinates real feature panels and history", () => {
    const surface = "http://127.0.0.1:1234/enter";
    expect(allowsDetailsNavigation("http://127.0.0.1:1234/env/child", surface)).toBe(true);
    for (const url of ["http://127.0.0.1:1235/", "https://example.invalid", "javascript:alert(1)"])
      expect(allowsDetailsNavigation(url, surface)).toBe(false);
    expect(allowsDetailsNavigation("about:blank", surface)).toBe(true);
    const script = detailsCoordinatorScript("/env/thread");
    expect(script).toContain("[data-thread-details-card]");
    expect(script).toContain("MutationObserver");
    expect(script).toContain("backToDetails");
    expect(script).not.toContain("pushState");
    expect(script).not.toContain("openSubagent");
  });
});

it("keeps details and dialogs transparent and expands only a feature toolbar", async () => {
  using screen = await render();
  const host = screen.container.firstElementChild as HTMLElement;
  expect(host.style.top).toBe("103px");
  expect(host.style.backgroundColor).toBe("transparent");
  expect(web().style).toEqual({ flex: 1, backgroundColor: "transparent" });
  expect(web().containerStyle).toEqual({ backgroundColor: "transparent", opacity: 0 });
  expect(screen.container.querySelector('[aria-label="Refresh"]')).toBeNull();
  act(() =>
    web().onMessage?.({
      nativeEvent: { data: '{"type":"viewState","mode":"dialog","ready":true}' },
    } as never),
  );
  expect(host.style.top).toBe("0px");
  expect(host.style.backgroundColor).toBe("transparent");
  expect(web().containerStyle).toEqual({ backgroundColor: "transparent", opacity: 1 });
  expect(screen.container.querySelector('[aria-label="Refresh"]')).toBeNull();
  act(() =>
    web().onMessage?.({
      nativeEvent: { data: '{"type":"viewState","mode":"sheet","ready":true}' },
    } as never),
  );
  expect(mocks.surface?.style).toMatchObject({
    top: 0,
    paddingTop: 59,
    bottom: 0,
    paddingBottom: 96,
    backgroundColor: "transparent",
  });
  expect(screen.container.querySelector("button")).toBeNull();
  act(() => web().onMessage?.({ nativeEvent: { data: '{"type":"dismiss"}' } } as never));
  expect(screen.close).not.toHaveBeenCalled();
});
it("dismisses blank space once and lets an open submenu close without dismissing details", async () => {
  using page = coordinator();
  await page.flush();
  await page.flush();
  const card = document.querySelector("[data-thread-details-card]")!;
  expect(getComputedStyle(card).backgroundColor).toBe("rgb(255, 255, 255)");
  page.run(detailsThemeScript("dark"));
  expect(getComputedStyle(card).backgroundColor).toBe("rgb(24, 24, 27)");
  card.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  expect(page.messages.some((message) => "type" in message && message.type === "dismiss")).toBe(
    false,
  );
  const menu = document.createElement("div");
  menu.dataset.slot = "menu-popup";
  menu.setAttribute("role", "dialog");
  document.body.appendChild(menu);
  await page.flush();
  expect(page.messages.at(-1)?.mode).toBe("details");
  const blank = document.querySelector("[data-magpie-details-dismiss]")!;
  blank.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
  menu.remove();
  await page.flush();
  blank.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  expect(page.messages.some((message) => "type" in message && message.type === "dismiss")).toBe(
    false,
  );
  const underlay = vi.fn();
  document.body.addEventListener("click", underlay, { once: true });
  const pointer = (type: string, clientX: number, pointerId = 1, target = blank) =>
    target.dispatchEvent(
      Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX }), {
        pointerId,
      }),
    );
  pointer("pointerdown", 0, 1, card);
  pointer("pointerup", 0);
  pointer("pointerdown", 0);
  pointer("pointerup", 8);
  pointer("pointerdown", 0);
  pointer("pointermove", 50);
  pointer("pointerup", 1);
  pointer("pointerdown", 0);
  pointer("pointercancel", 0);
  pointer("pointerup", 0);
  pointer("pointerdown", 0);
  pointer("pointerup", 0, 2);
  blank.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  pointer("pointerdown", 0);
  expect(page.messages.filter((message) => message.type === "dismiss")).toHaveLength(0);
  pointer("pointerup", 7);
  blank.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  expect(
    page.messages.filter((message) => "type" in message && message.type === "dismiss"),
  ).toHaveLength(1);
  expect(underlay).not.toHaveBeenCalled();
  document.body.removeEventListener("click", underlay);
});

it("lets Web handle local subagents, actions and remote rows", async () => {
  using page = coordinator();
  await page.flush();
  await page.flush();
  const row = document.createElement("div");
  const trigger = document.createElement("button");
  const label = document.createElement("span");
  trigger.appendChild(label);
  row.appendChild(trigger);
  document.querySelector("[data-thread-details-card]")!.appendChild(row);
  const openWeb = vi.fn();
  trigger.addEventListener("click", openWeb);
  row.dataset.subagentPanelRow = "remote";
  label.click();
  row.dataset.subagentPanelRow = "child";
  trigger.dataset.subagentAction = "";
  label.click();
  expect(openWeb).toHaveBeenCalledTimes(2);
  delete trigger.dataset.subagentAction;
  label.click();
  expect(openWeb).toHaveBeenCalledTimes(3);
  expect(page.messages.at(-1)).toMatchObject({ type: "viewState", mode: "details" });
});

it("leaves thread links to Web and returns from open-in-main to the retained details route", async () => {
  const { pushState, replaceState } = history;
  using page = coordinator();
  await page.flush();
  await page.flush();
  expect(history.pushState).toBe(pushState);
  expect(history.replaceState).toBe(replaceState);
  for (const value of [
    "/threads/child-b",
    "/other/child",
    "/env/thread/files",
    "/env/child-c",
    "thread:delegated-task:task-a",
  ]) {
    const link = document.createElement("a");
    link.setAttribute("href", value);
    document.querySelector("[data-thread-details-card]")!.appendChild(link);
    const follow = vi.fn((event: MouseEvent) => {
      expect(event.defaultPrevented).toBe(false);
      event.preventDefault();
    });
    link.addEventListener("click", follow);
    link.click();
    expect(follow).toHaveBeenCalledOnce();
    expect(page.messages.at(-1)).toMatchObject({ type: "viewState", mode: "details" });
    expect(location.pathname).toBe("/env/thread");
    link.remove();
  }
  history.pushState(null, "", "/env/thread%3Adelegated-task%3Aworkflow");
  window.dispatchEvent(new PopStateEvent("popstate"));
  await page.flush();
  expect(page.messages.at(-1)).toMatchObject({ type: "viewState", mode: "feature" });
  expect(location.pathname).toBe("/env/thread%3Adelegated-task%3Aworkflow");
  page.run("window.__MAGPIE_WEB_DETAILS__.backToDetails()");
  await page.flush();
  expect(location.pathname).toBe("/env/thread");
  const wake = vi.fn();
  window.addEventListener("focus", wake, { once: true });
  window.addEventListener("online", wake, { once: true });
  page.run('window.__MAGPIE_WEB_DETAILS__.refreshVisible("/env/thread")');
  await page.flush();
  expect(wake.mock.calls.map(([event]) => event.type)).toEqual(["focus", "online"]);
  expect(location.pathname).toBe("/env/thread");
  expect(page.messages.at(-1)).toMatchObject({ mode: "details", ready: true });
});
it.each(["/cloud/thread%3Aimport%3Aab", "/linked/env/cloud/thread%3Aimport%3Aab"])(
  "returns %s to the native follower once, even when the machine dialog is open",
  async (destination) => {
    using page = coordinator();
    await page.flush();
    await page.flush();
    const menu = document.createElement("div");
    menu.dataset.slot = "menu-popup";
    menu.innerHTML = '<button role="menuitem">Cloud</button>';
    document.body.appendChild(menu);
    await page.flush();
    const option = menu.querySelector("button")!;
    expect(getComputedStyle(option).pointerEvents).toBe("auto");
    option.addEventListener("click", () => {
      menu.remove();
      const dialog = document.createElement("div");
      dialog.dataset.slot = "dialog-popup";
      document.body.appendChild(dialog);
    });
    option.click();
    await page.flush();
    expect(page.messages.at(-1)?.mode).toBe("dialog");
    history.replaceState(null, "", destination);
    window.dispatchEvent(new PopStateEvent("popstate"));
    await page.flush();
    window.dispatchEvent(new PopStateEvent("popstate"));
    await page.flush();
    expect(page.messages.filter((message) => message.type === "handoff")).toEqual([
      { type: "handoff", route: "/env/thread" },
    ]);
    expect(page.messages.some((message) => message.mode === "feature")).toBe(false);
    expect(page.messages.some((message) => message.type === "openSubagent")).toBe(false);
  },
);

it("closes only visible details for the originating handoff, including dialog mode", async () => {
  using screen = await render();
  const send = (message: object) =>
    act(() =>
      web().onMessage?.({
        nativeEvent: { data: JSON.stringify(message) },
      } as never),
    );
  send({ type: "viewState", mode: "dialog", ready: true, route: "/env/thread" });
  send({ type: "handoff", route: "/env/old" });
  send({ type: "dismiss", route: "/env/thread" });
  expect(screen.close).not.toHaveBeenCalled();
  send({ type: "handoff", route: "/env/thread" });
  screen.rerender({ visible: false });
  send({ type: "handoff", route: "/env/thread" });
  expect(screen.close).toHaveBeenCalledOnce();
});

it("exposes the Web workspace and its detached iPad controls until the inline panel collapses", async () => {
  using page = coordinator();
  await page.flush();
  await page.flush();
  const card = document.querySelector("[data-thread-details-card]")!;
  card.innerHTML = '<div data-subagent-panel-row="child"><button>Open</button></div>';
  const panel = document.createElement("aside");
  panel.dataset.previewPanelMode = "inline";
  panel.dataset.workspaceFocusKey = "panel:env:thread:child";
  panel.dataset.workspaceUnavailable = "true";
  panel.innerHTML =
    "<div data-right-panel-tabbar></div><div data-right-panel-surface-content></div>";
  document.body.appendChild(panel);
  const toggle = document.createElement("button");
  toggle.dataset.rightPanelToggle = "";
  toggle.onclick = () => (panel.dataset.workspaceUnavailable = "true");
  document.body.appendChild(toggle);
  card.querySelector("button")!.onclick = () => delete panel.dataset.workspaceUnavailable;
  await page.flush();
  expect(page.messages.at(-1)?.mode).toBe("details");
  card.querySelector("button")!.click();
  await page.flush();
  expect(page.messages.at(-1)).toMatchObject({ mode: "panel", ready: true });
  expect(getComputedStyle(toggle).visibility).toBe("visible");
  expect(getComputedStyle(panel.firstElementChild!).pointerEvents).toBe("auto");
  panel.dataset.workspaceFocusKey = "panel:env:diff";
  await page.flush();
  expect(page.messages.at(-1)?.mode).toBe("panel");
  toggle.click();
  await page.flush();
  expect(page.messages.at(-1)?.mode).toBe("details");
  expect(getComputedStyle(document.body).visibility).toBe("hidden");
});

it("preserves the Web child sheet until Web closes it and restores a dismissed card", async () => {
  using page = coordinator();
  await page.flush();
  await page.flush();
  document.querySelector('[data-slot="popover-positioner"]')!.remove();
  const sheet = document.createElement("div");
  sheet.dataset.slot = "sheet-popup";
  sheet.setAttribute("role", "dialog");
  sheet.innerHTML = `<div data-preview-panel-mode="sheet"><div data-right-panel-tabbar><button>Close</button></div><div data-side-chat-pane="delegate:child"></div></div>`;
  const escape = vi.fn();
  sheet.addEventListener("keydown", escape);
  sheet.querySelector("button")!.onclick = () => sheet.setAttribute("data-closed", "");
  document.body.appendChild(sheet);
  await page.flush();
  expect(escape).not.toHaveBeenCalled();
  expect(page.messages.at(-1)).toMatchObject({ mode: "panel", ready: true });
  expect(getComputedStyle(sheet).position).not.toBe("fixed");
  expect(page.click).toHaveBeenCalledOnce();
  sheet.querySelector("button")!.click();
  await page.flush();
  await page.flush();
  expect(page.click).toHaveBeenCalledTimes(2);
  expect(page.messages.at(-1)).toMatchObject({ mode: "details", ready: true });
});
it("keeps Web in charge of panel chrome and ignores obsolete child messages", async () => {
  using screen = await render();
  expect(screen.container.textContent).toBe("Loading");
  act(() =>
    web().onMessage?.({
      nativeEvent: { data: '{"type":"viewState","mode":"details","ready":true}' },
    } as never),
  );
  expect(screen.container.textContent).toBe("");
  expect(screen.container.querySelector("[data-webview]")).not.toBeNull();
  act(() =>
    web().onMessage?.({
      nativeEvent: { data: '{"type":"openSubagent","threadId":"workflow-child"}' },
    } as never),
  );
  expect(screen.close).not.toHaveBeenCalled();
  expect(screen.container.querySelector('[data-testid="magpie-subagent-context"]')).toBeNull();
  expect(screen.container.textContent).not.toContain("Parent thread");
  for (const [environmentId, threadId, route] of [
    ["other", "child", "/env/thread"],
    ["env", "child", "/env/old"],
    ["env", "thread", "/env/thread"],
    ["env", "child", "/env/thread"],
  ]) {
    act(() =>
      web().onMessage?.({
        nativeEvent: {
          data: JSON.stringify({ type: "openSubagent", environmentId, threadId, route }),
        },
      } as never),
    );
  }
  act(() =>
    web().onMessage?.({
      nativeEvent: { data: '{"type":"viewState","mode":"panel","ready":true}' },
    } as never),
  );
  expect(mocks.surface?.style).toMatchObject({ top: 0, paddingTop: 59, paddingBottom: 96 });
  expect(web().scrollEnabled).toBe(true);
  expect(screen.container.querySelector("button")).toBeNull();
  expect(screen.close).not.toHaveBeenCalled();
  screen.rerender({ visible: false });
  act(() =>
    web().onMessage?.({
      nativeEvent: { data: '{"type":"openSubagent","environmentId":"env","threadId":"stale"}' },
    } as never),
  );
  expect(screen.close).not.toHaveBeenCalled();
});

it("fits the Web side chat above the iOS keyboard without adding the tab inset twice", async () => {
  using screen = await render();
  const show = (mode: string) =>
    act(() =>
      web().onMessage?.({
        nativeEvent: { data: JSON.stringify({ type: "viewState", mode, ready: true }) },
      } as never),
    );
  try {
    mocks.keyboardHeight = 380;
    show("panel");
    expect(mocks.surface?.style).toMatchObject({ paddingBottom: 380, backgroundColor: "#FFFFFF" });
    expect(mocks.surface?.pointerEvents).toBe("auto");
    expect(mocks.surface?.accessibilityViewIsModal).toBe(true);
    show("details");
    expect(mocks.surface?.style).toMatchObject({
      paddingBottom: 96,
      backgroundColor: "transparent",
    });
    mocks.keyboardHeight = 0;
    mocks.scheme = "dark";
    show("panel");
    expect(mocks.surface?.style).toMatchObject({ paddingBottom: 96, backgroundColor: "#0A0A0A" });
    expect(screen.close).not.toHaveBeenCalled();
  } finally {
    mocks.keyboardHeight = 0;
  }
});

it("returns the native sidebar control on panel exit, failure and unmount", async () => {
  {
    using screen = await render();
    const show = (mode: string) =>
      act(() =>
        web().onMessage?.({
          nativeEvent: { data: JSON.stringify({ type: "viewState", mode, ready: true }) },
        } as never),
      );
    show("details");
    expect(mocks.webPanel).not.toHaveBeenCalled();
    show("panel");
    show("details");
    show("panel");
    act(() => web().onContentProcessDidTerminate?.({} as never));
    expect(mocks.webPanel.mock.calls).toEqual([[true], [false], [true], [false]]);
    expect(screen.close).not.toHaveBeenCalled();
  }
  {
    using screen = await render();
    act(() =>
      web().onMessage?.({
        nativeEvent: { data: '{"type":"viewState","mode":"panel","ready":true}' },
      } as never),
    );
    expect(screen.close).not.toHaveBeenCalled();
    expect(mocks.webPanel).toHaveBeenLastCalledWith(true);
  }
  expect(mocks.webPanel).toHaveBeenLastCalledWith(false);
});

it("keeps old web content covered until the new route is ready", async () => {
  using screen = await render();
  act(() =>
    web().onMessage?.({
      nativeEvent: {
        data: '{"type":"viewState","mode":"details","route":"/env/thread","ready":true}',
      },
    } as never),
  );
  expect(screen.container.textContent).not.toContain("Thread");
  screen.rerender({ threadId: "next" });
  expect(screen.container.textContent).toBe("Loading");
  act(() =>
    web().onMessage?.({
      nativeEvent: { data: '{"type":"viewState","mode":"details","ready":true}' },
    } as never),
  );
  expect(screen.container.textContent).toBe("Loading");
  act(() =>
    web().onMessage?.({
      nativeEvent: {
        data: '{"type":"viewState","mode":"details","route":"/env/thread","ready":true}',
      },
    } as never),
  );
  expect(screen.container.textContent).toBe("Loading");
  act(() =>
    web().onMessage?.({
      nativeEvent: {
        data: '{"type":"viewState","mode":"details","route":"/env/next","ready":true}',
      },
    } as never),
  );
  expect(screen.container.textContent).toBe("");
});
