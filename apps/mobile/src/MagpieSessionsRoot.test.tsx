import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type {
  MagpieBridgeEvents,
  MagpieHostInitialProps,
  MagpieOmniBridge,
} from "./native/magpieBridge";
const native = vi.hoisted(() => ({
  bridge: null as MagpieOmniBridge | null,
  keyboardVisible: false,
}));
vi.mock("./native/magpieBridge", () => ({ getMagpieOmniBridge: () => native.bridge }));
vi.mock("../global.css", () => ({}));
vi.mock("gt-react-native", () => {
  const outsideProvider = () => {
    throw new Error("GTContext was accessed outside of a <GTProvider>");
  };
  return {
    msg: (text: string) => text,
    T: outsideProvider,
    useGT: outsideProvider,
    useMessages: outsideProvider,
    useLocale: outsideProvider,
  };
});
vi.mock("./i18n/messages", () => ({ m: (text: string) => text }));
vi.mock("react-native", () => ({
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    onPress: () => void;
    accessibilityLabel: string;
  }) => (
    <button aria-label={accessibilityLabel} onClick={onPress}>
      {children}
    </button>
  ),
  View: ({
    children,
    style,
    testID,
    accessibilityRole,
  }: {
    children?: ReactNode;
    style?: object;
    testID?: string;
    accessibilityRole?: "progressbar";
  }) => (
    <div data-testid={testID} data-style={JSON.stringify(style)} role={accessibilityRole}>
      {children}
    </div>
  ),
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  StyleSheet: { create: (value: object) => value },
}));
vi.mock("react-native-gesture-handler", () => ({
  GestureHandlerRootView: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardProvider: ({ children }: { children?: ReactNode }) => children,
  useKeyboardState: (select: (state: { isVisible: boolean }) => boolean) =>
    select({ isVisible: native.keyboardVisible }),
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaProvider: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("./native/native-layout-metrics", () => ({
  NativeLayoutMetricsProvider: ({ children }: { children?: ReactNode }) => children,
}));
import MagpieSessionsRoot, {
  configureMagpieSessionsRoot,
  useMagpieHostInitialProps,
  type MagpieSessionsSession,
} from "./MagpieSessionsRoot";
import { createMagpieNativeTransport } from "./connection/magpieNativeTransport";
import { createMagpieEmbedConfig } from "./connection/magpieEmbedConfig";
import { MagpieEmbedProvider, useMagpieEmbed } from "./features/threads/MagpieEmbedContext";
import { attachMagpieSessionTransport, localizeMagpieAssetUrl } from "./connection/magpieSession";

const host: MagpieHostInitialProps = {
  embeddedMode: "magpie-omni",
  hostId: "host",
  environmentId: "env",
  hostLabel: "Host",
  httpBaseUrl: "https://host.invalid/t3-local/",
  wsUrl: "wss://host.invalid/t3-local/ws",
  generation: 1,
  initialThreadId: "thread",
  permissions: { readOnly: false, actions: true, terminal: true },
  bottomTabInset: 49,
};
function harness() {
  const listeners = new Map<keyof MagpieBridgeEvents, Set<(event: unknown) => void>>();
  const bridge = {
    prepareWebSurface: vi.fn(async () => ({ url: "http://127.0.0.1:1234/__magpie_enter/fixture" })),
    getHostState: vi.fn(async (): Promise<MagpieHostInitialProps | null> => host),
    fetch: vi.fn(async (request) => ({ ...request, status: 200, headers: {}, bodyBase64: "" })),
    cancelFetch: vi.fn(async () => {}),
    downloadToTempFile: vi.fn(async (request) => ({
      ...request,
      fileUri: "file:///private/native-media",
      byteLength: 12,
    })),
    uploadFromFile: vi.fn(async (request) => ({
      ...request,
      status: 200,
      headers: {},
      bodyBase64: "",
    })),
    wsOpen: vi.fn(async () => {}),
    wsSend: vi.fn(async () => {}),
    wsClose: vi.fn(async () => {}),
    dictationStart: vi.fn(async () => {}),
    dictationStop: vi.fn(async () => {}),
    dictationCancel: vi.fn(async () => {}),
    notifyRouteChanged: vi.fn(async () => {}),
    notifyFirstPaint: vi.fn(async () => {}),
    requestHostAction: vi.fn(async () => {}),
    addListener(name, listener) {
      const set = listeners.get(name) ?? new Set();
      const wrapped = listener as (event: unknown) => void;
      set.add(wrapped);
      listeners.set(name, set);
      return {
        remove: () => {
          set.delete(wrapped);
        },
      };
    },
  } satisfies MagpieOmniBridge;
  return {
    bridge,
    emit<K extends keyof MagpieBridgeEvents>(name: K, event: MagpieBridgeEvents[K]) {
      for (const listener of listeners.get(name) ?? []) listener(event);
    },
  };
}
let root: Root, element: HTMLDivElement;
beforeEach(() => {
  native.keyboardVisible = false;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  element = document.createElement("div");
  document.body.append(element);
  root = createRoot(element);
});
afterEach(async () => {
  await act(async () => root.unmount());
  element.remove();
  native.bridge = null;
});
describe("Magpie embedded root host gate", () => {
  it("retires even a preview on an explicit reset and ignores the late empty snapshot", async () => {
    const harnessState = harness();
    native.bridge = harnessState.bridge;
    let resolve!: (state: MagpieHostInitialProps | null) => void;
    harnessState.bridge.getHostState.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const direct = { dispose: vi.fn() };
    const dispose = vi.fn();
    const createSession = vi.fn(() => ({ dispose }));
    configureMagpieSessionsRoot({
      createSession,
      createDirectSession: () => direct,
      Sessions: ({ session }) => <span>{session === direct ? "direct" : "native"}</span>,
    });
    await act(async () =>
      root.render(
        <MagpieSessionsRoot
          {...host}
          permissions={{ readOnly: true, actions: false, terminal: false }}
        />,
      ),
    );
    await act(async () => harnessState.emit("hostStateChanged", null));
    expect(dispose).not.toHaveBeenCalled();
    expect(element.textContent).toContain("Connecting");
    await act(async () => resolve(null));
    expect(createSession).not.toHaveBeenCalled();
    await act(async () => harnessState.emit("hostStateChanged", null));
    expect(direct.dispose).toHaveBeenCalledOnce();
    expect(element.textContent).toContain("Connecting");
  });
  it.each([1, 2])(
    "upgrades a single cold preview in place at generation %s",
    async (generation) => {
      const harnessState = harness();
      native.bridge = harnessState.bridge;
      harnessState.bridge.getHostState.mockResolvedValue(null);
      const direct = { dispose: vi.fn(), activateHost: vi.fn() };
      const createDirectSession = vi.fn(() => direct);
      const dispose = vi.fn();
      configureMagpieSessionsRoot({
        createSession: () => ({ dispose }),
        createDirectSession,
        Sessions: ({ session, host: current }) => (
          <span>
            {session === direct ? "same" : "native"}:{String(current.permissions.readOnly)}
          </span>
        ),
      });
      await act(async () =>
        root.render(
          <MagpieSessionsRoot
            {...host}
            permissions={{ readOnly: true, actions: false, terminal: false }}
          />,
        ),
      );
      expect(dispose).not.toHaveBeenCalled();
      expect(element.textContent).toBe("same:true");
      const mounted = element.querySelector("span");
      await act(async () => harnessState.emit("hostStateChanged", { ...host, generation }));
      expect(direct.activateHost).toHaveBeenCalledWith(expect.objectContaining({ generation }));
      expect(element.querySelector("span")).toBe(mounted);
      expect(element.textContent).toBe("same:false");
      expect(direct.dispose).not.toHaveBeenCalled();
      await act(async () =>
        harnessState.emit("hostStateChanged", { ...host, generation: 3, environmentId: "other" }),
      );
      expect(direct.dispose).toHaveBeenCalledOnce();
      expect(element.textContent).toBe("native:false");
      await act(async () => harnessState.emit("hostStateChanged", null));
      expect(createDirectSession).toHaveBeenCalledOnce();
      expect(element.textContent).toContain("Connecting");
    },
  );
  it("opens from validated native props before the bridge reply, consumes the inset once, immediately disposes on null and recreates only a newer generation", async () => {
    const h = harness();
    native.bridge = h.bridge;
    let resolve!: (value: MagpieHostInitialProps | null) => void;
    h.bridge.getHostState.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const created: {
      host: MagpieHostInitialProps;
      transport: ReturnType<typeof createMagpieNativeTransport>;
      dispose: ReturnType<typeof vi.fn>;
    }[] = [];
    const embeds = new WeakMap<MagpieSessionsSession, ReturnType<typeof createMagpieEmbedConfig>>();
    function Content() {
      const embed = useMagpieEmbed();
      return (
        <span>
          {embed.hostId}:{embed.generation}:inset={embed.bottomTabInset}
        </span>
      );
    }
    configureMagpieSessionsRoot({
      createSession: (bridge, next) => {
        const transport = createMagpieNativeTransport(bridge, next);
        const session = { host: next, transport, dispose: vi.fn(() => transport.dispose()) };
        embeds.set(session, createMagpieEmbedConfig(bridge, next, transport));
        created.push(session);
        return session;
      },
      Sessions: ({ session }) => (
        <MagpieEmbedProvider value={embeds.get(session)!}>
          <Content />
        </MagpieEmbedProvider>
      ),
    });
    await expect(
      act(async () => root.render(<MagpieSessionsRoot {...host} />)),
    ).resolves.not.toThrow();
    expect(element.querySelector('[data-testid="magpie-sessions-connecting"]')).toBeNull();
    expect(element.textContent).toContain("host:1:inset=49");
    expect(created).toHaveLength(1);
    await act(async () => resolve(host));
    expect(created).toHaveLength(1);
    expect(
      JSON.parse(
        element.querySelector('[data-testid="magpie-sessions-frame"]')!.getAttribute("data-style")!,
      ),
    ).toEqual({ flex: 1 });
    await expect(
      act(async () => {
        h.emit("hostStateChanged", null);
        expect(created[0]!.dispose).toHaveBeenCalledOnce();
        expect(created[0]!.transport.isActive()).toBe(false);
      }),
    ).resolves.not.toThrow();
    expect(element.textContent).not.toContain("host:1");
    expect(element.querySelector('[role="progressbar"]')?.textContent).toBe("Connecting…");
    expect(element.querySelector('[data-testid="magpie-sessions-connecting"]')).not.toBeNull();
    await act(async () => h.emit("hostStateChanged", host));
    expect(created).toHaveLength(1);
    await act(async () => h.emit("hostStateChanged", { ...host, generation: 2, hostId: "next" }));
    expect(created).toHaveLength(2);
    expect(element.textContent).toContain("next:2:inset=49");
    await act(async () => root.unmount());
    expect(created[1]!.dispose).toHaveBeenCalledOnce();
    root = createRoot(element);
  });
  it("does not resurrect an old initial getHostState response after a null event", async () => {
    const h = harness();
    native.bridge = h.bridge;
    let resolve!: (value: MagpieHostInitialProps | null) => void;
    h.bridge.getHostState.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const createSession = vi.fn(() => ({ dispose() {} }));
    configureMagpieSessionsRoot({ createSession, Sessions: () => <span>old host</span> });
    await act(async () => root.render(<MagpieSessionsRoot {...host} />));
    await act(async () => {
      h.emit("hostStateChanged", null);
      resolve(host);
    });
    expect(createSession).toHaveBeenCalledOnce();
    expect(element.textContent).not.toContain("old host");
  });
  it("rejects an invalid host before opening any transport", async () => {
    const h = harness();
    native.bridge = h.bridge;
    h.bridge.getHostState.mockResolvedValue({ ...host, httpBaseUrl: "http://host.invalid" });
    const createSession = vi.fn(() => ({ dispose() {} }));
    configureMagpieSessionsRoot({ createSession, Sessions: () => <span>invalid</span> });
    await act(async () =>
      root.render(<MagpieSessionsRoot {...host} httpBaseUrl="http://host.invalid" />),
    );
    expect(createSession).not.toHaveBeenCalled();
    expect(element.querySelector('[data-testid="magpie-sessions-connecting"]')).not.toBeNull();
  });
  it("retires a provisional session when the first native snapshot has a different identity", async () => {
    const h = harness();
    native.bridge = h.bridge;
    const createSession = vi.fn(() => ({ dispose: vi.fn() }));
    configureMagpieSessionsRoot({
      createSession,
      Sessions: ({ host }) => <span>{host.hostId}</span>,
    });
    await act(async () => root.render(<MagpieSessionsRoot {...host} hostId="previous" />));
    expect(createSession).toHaveBeenCalledTimes(2);
    expect(createSession.mock.results[0]!.value?.dispose).toHaveBeenCalledOnce();
    expect(element.textContent).toBe(host.hostId);
  });
  it("applies updated UIKit inset and color scheme props without recreating the verified session", async () => {
    const h = harness();
    native.bridge = h.bridge;
    const nativeHost = { ...host, bottomTabInset: 0, colorScheme: undefined };
    h.bridge.getHostState.mockResolvedValue(nativeHost);
    const createSession = vi.fn((bridge: MagpieOmniBridge, next: MagpieHostInitialProps) => ({
      dispose: vi.fn(),
      next,
    }));
    function Content() {
      const embed = useMagpieEmbed();
      const currentHost = useMagpieHostInitialProps();
      return (
        <span>
          inset={embed.bottomTabInset}|scheme={currentHost.colorScheme ?? "none"}|host=
          {currentHost.hostId}
        </span>
      );
    }
    configureMagpieSessionsRoot({
      createSession,
      Sessions: ({ host: currentHost, session }) => (
        <MagpieEmbedProvider
          value={{ embeddedMode: "magpie-omni", bottomTabInset: currentHost.bottomTabInset }}
        >
          <Content />
          <span data-testid="session-identity">
            {session === createSession.mock.results[0]?.value ? "same" : "changed"}
          </span>
        </MagpieEmbedProvider>
      ),
    });
    await act(async () => root.render(<MagpieSessionsRoot {...host} bottomTabInset={0} />));
    expect(element.textContent).toContain("inset=0|scheme=none|host=host");
    await act(async () =>
      root.render(<MagpieSessionsRoot {...host} bottomTabInset={83} colorScheme="dark" />),
    );
    expect(element.textContent).toContain("inset=83|scheme=dark|host=host");
    native.keyboardVisible = true;
    for (const bottomTabInset of [0, 34, 274, 85]) {
      await act(async () =>
        root.render(
          <MagpieSessionsRoot {...host} bottomTabInset={bottomTabInset} colorScheme="dark" />,
        ),
      );
      expect(element.textContent).toContain("inset=83|scheme=dark|host=host");
    }
    native.keyboardVisible = false;
    await act(async () => root.render(<MagpieSessionsRoot {...host} bottomTabInset={85} />));
    expect(element.textContent).toContain("inset=85|scheme=none|host=host");
    expect(element.textContent).toContain("same");
    expect(createSession).toHaveBeenCalledOnce();
    expect(createSession.mock.results[0]?.value?.dispose).not.toHaveBeenCalled();
  });
  it("keeps verified host identity when presentation props contain network or generation values", async () => {
    const h = harness();
    native.bridge = h.bridge;
    const createSession = vi.fn((bridge: MagpieOmniBridge, next: MagpieHostInitialProps) => ({
      dispose: vi.fn(),
      next,
    }));
    configureMagpieSessionsRoot({
      createSession,
      Sessions: ({ host: currentHost }) => (
        <span>
          {currentHost.hostId}:{currentHost.generation}:{currentHost.httpBaseUrl}
        </span>
      ),
    });
    await act(async () => root.render(<MagpieSessionsRoot {...host} />));
    const malicious = {
      ...host,
      hostId: "attacker",
      generation: 999,
      httpBaseUrl: "https://attacker.invalid/",
      wsUrl: "wss://attacker.invalid/ws",
    };
    await act(async () => root.render(<MagpieSessionsRoot {...malicious} />));
    expect(createSession).toHaveBeenCalledOnce();
    expect(createSession).toHaveBeenCalledWith(
      h.bridge,
      expect.objectContaining({
        hostId: host.hostId,
        generation: host.generation,
        httpBaseUrl: host.httpBaseUrl,
        wsUrl: host.wsUrl,
      }),
    );
    expect(element.textContent).toContain(`${host.hostId}:${host.generation}:${host.httpBaseUrl}`);
    expect(element.textContent).not.toContain("attacker");
  });
});
it("adapts dictation code to error, forwards calls and detaches the native subscription", async () => {
  const h = harness(),
    transport = createMagpieNativeTransport(h.bridge, host);
  const config = createMagpieEmbedConfig(h.bridge, host, transport),
    adapter = config.dictationAdapter!,
    listener = vi.fn();
  const remove = adapter.subscribe(listener);
  await adapter.start({ requestId: "voice", locale: "zh-CN" });
  expect(h.bridge.dictationStart).toHaveBeenCalledWith({ requestId: "voice", locale: "zh-CN" });
  h.emit("dictationEvent", {
    hostId: host.hostId,
    generation: 1,
    requestId: "voice",
    type: "error",
    code: "permissionDenied",
  });
  expect(listener).toHaveBeenCalledWith(
    expect.objectContaining({ type: "error", error: "permissionDenied" }),
  );
  expect(listener.mock.calls[0]![0]).not.toHaveProperty("code");
  remove();
  await adapter.start({ requestId: "voice2" });
  await adapter.stop("voice2");
  await adapter.cancel("voice2");
  h.emit("dictationEvent", {
    hostId: host.hostId,
    generation: 1,
    requestId: "voice2",
    type: "final",
    text: "ignored",
  });
  expect(listener).toHaveBeenCalledOnce();
  expect(h.bridge.dictationStop).toHaveBeenCalledWith("voice2");
  expect(h.bridge.dictationCancel).toHaveBeenCalledWith("voice2");
  transport.dispose();
});
it("notifies first paint once per generation and validates route ownership", () => {
  const h = harness(),
    transport = createMagpieNativeTransport(h.bridge, host);
  const config = createMagpieEmbedConfig(h.bridge, host, transport);
  config.onNotifyFirstPaint?.();
  config.onNotifyFirstPaint?.();
  expect(h.bridge.notifyFirstPaint).toHaveBeenCalledExactlyOnceWith({
    hostId: "host",
    generation: 1,
  });
  config.onNotifyRouteChanged?.({ threadId: null, route: "/threads/env/thread" });
  config.onNotifyRouteChanged?.({ threadId: "thread", route: "/threads/other/thread" });
  config.onNotifyRouteChanged?.({ threadId: "thread", route: "/threads/env/other" });
  config.onNotifyRouteChanged?.({ threadId: "thread", route: "/threads/%XX/thread" });
  expect(h.bridge.notifyRouteChanged).not.toHaveBeenCalled();
  config.onNotifyRouteChanged?.({ threadId: "thread", route: "/threads/env/thread" });
  expect(h.bridge.notifyRouteChanged).toHaveBeenCalledExactlyOnceWith({
    hostId: "host",
    generation: 1,
    threadId: "thread",
    route: "/threads/env/thread",
  });
  transport.dispose();
  config.onNotifyRouteChanged?.({ threadId: "thread", route: "/threads/env/thread" });
  expect(h.bridge.notifyRouteChanged).toHaveBeenCalledOnce();
  const next = createMagpieNativeTransport(h.bridge, { ...host, generation: 2 });
  createMagpieEmbedConfig(h.bridge, { ...host, generation: 2 }, next).onNotifyFirstPaint?.();
  expect(h.bridge.notifyFirstPaint).toHaveBeenCalledTimes(2);
  next.dispose();
});
it("materializes protected URLs via native download, rejects other origins and refuses fallback after disconnect", async () => {
  const h = harness(),
    transport = createMagpieNativeTransport(h.bridge, host),
    detach = attachMagpieSessionTransport(transport);
  expect(await localizeMagpieAssetUrl("https://host.invalid/t3-local/api/assets/image")).toBe(
    "file:///private/native-media",
  );
  expect(h.bridge.downloadToTempFile).toHaveBeenCalledWith(
    expect.objectContaining({ hostId: "host", generation: 1 }),
  );
  await expect(localizeMagpieAssetUrl("https://other.invalid/image")).rejects.toThrow();
  transport.dispose();
  detach();
  await expect(
    localizeMagpieAssetUrl("https://host.invalid/t3-local/api/assets/image"),
  ).rejects.toThrow("unavailable");
});

it("recovers a render exception without needing the locale provider and disposes the failed session", async () => {
  const h = harness();
  native.bridge = h.bridge;
  let broken = true;
  const disposed = vi.fn();
  configureMagpieSessionsRoot({
    createSession: () => ({ dispose: disposed }),
    Sessions: () => {
      if (broken) throw new Error("test render failed");
      return <span>recovered session</span>;
    },
  });
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await act(async () => root.render(<MagpieSessionsRoot {...host} />));
    expect(element.querySelector('[data-testid="magpie-sessions-recovery"]')).not.toBeNull();
    broken = false;
    await act(async () =>
      element.querySelector<HTMLButtonElement>('[aria-label="Try again"]')!.click(),
    );
    expect(element.textContent).toContain("recovered session");
    expect(element.querySelector('[data-testid="magpie-sessions-recovery"]')).toBeNull();
    await act(async () => root.unmount());
    expect(disposed).toHaveBeenCalled();
    root = createRoot(element);
  } finally {
    logged.mockRestore();
  }
});
