import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type {
  MagpieBridgeEvents,
  MagpieHostInitialProps,
  MagpieOmniBridge,
} from "./native/magpieBridge";
const native = vi.hoisted(() => ({ bridge: null as MagpieOmniBridge | null }));
vi.mock("./native/magpieBridge", () => ({ getMagpieOmniBridge: () => native.bridge }));
vi.mock("../global.css", () => ({}));
vi.mock("react-native", () => ({
  View: ({
    children,
    style,
    testID,
  }: {
    children?: ReactNode;
    style?: object;
    testID?: string;
  }) => (
    <div data-testid={testID} data-style={JSON.stringify(style)}>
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
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaProvider: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("./native/native-layout-metrics", () => ({
  NativeLayoutMetricsProvider: ({ children }: { children?: ReactNode }) => children,
}));
import MagpieSessionsRoot, {
  configureMagpieSessionsRoot,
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
  it("waits for verified native state, consumes the inset once, immediately disposes on null and recreates only a newer generation", async () => {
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
    await act(async () => root.render(<MagpieSessionsRoot {...host} />));
    expect(element.querySelector('[data-testid="magpie-sessions-connecting"]')).not.toBeNull();
    expect(created).toHaveLength(0);
    await act(async () => resolve(host));
    expect(element.textContent).toContain("host:1:inset=49");
    expect(
      JSON.parse(
        element.querySelector('[data-testid="magpie-sessions-frame"]')!.getAttribute("data-style")!,
      ),
    ).toEqual({ flex: 1 });
    await act(async () => {
      h.emit("hostStateChanged", null);
      expect(created[0]!.dispose).toHaveBeenCalledOnce();
      expect(created[0]!.transport.isActive()).toBe(false);
    });
    expect(element.textContent).not.toContain("host:1");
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
    expect(createSession).not.toHaveBeenCalled();
    expect(element.textContent).not.toContain("old host");
  });
  it("rejects an invalid host before opening any transport", async () => {
    const h = harness();
    native.bridge = h.bridge;
    h.bridge.getHostState.mockResolvedValue({ ...host, httpBaseUrl: "http://host.invalid" });
    const createSession = vi.fn(() => ({ dispose() {} }));
    configureMagpieSessionsRoot({ createSession, Sessions: () => <span>invalid</span> });
    await act(async () => root.render(<MagpieSessionsRoot {...host} />));
    expect(createSession).not.toHaveBeenCalled();
    expect(element.querySelector('[data-testid="magpie-sessions-connecting"]')).not.toBeNull();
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
