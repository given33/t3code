import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { MagpieHostInitialProps, MagpieOmniBridge } from "./native/magpieBridge";
const mocks = vi.hoisted(() => ({
  disposeRuntime: vi.fn(async () => {}),
  disposeRegistry: vi.fn(),
  replaceRuntime: vi.fn(async () => {}),
  hydrate: vi.fn<() => Promise<void>>(),
  open: vi.fn(),
  navigation: vi.fn(),
  appearance: vi.fn(),
  embed: vi.fn(),
  installs: Array.from({ length: 6 }, () => vi.fn()),
  releases: Array.from({ length: 6 }, () => vi.fn()),
  notifyFirstPaint: vi.fn(async () => {}),
  notifyRouteChanged: vi.fn(async () => {}),
  frames: [] as FrameRequestCallback[],
  disposed: false,
}));
vi.mock("@effect/atom-react", () => ({
  RegistryContext: { Provider: ({ children }: { children?: ReactNode }) => children },
}));
vi.mock("react-native", () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  StatusBar: () => null,
}));
vi.mock("./MagpieSessionsRoot", () => ({ MagpieConnectingView: () => <span>Connecting</span> }));
vi.mock("./components/ui/Dialog", () => ({ Host: () => <span>dialog</span> }));
vi.mock("./components/ui/OverlayPortal", () => ({ OverlayPortalHost: () => <span>overlay</span> }));
vi.mock("./features/threads/ThreadArrangementSheet", () => ({
  ThreadArrangementHost: () => <span>arrangement</span>,
}));
vi.mock("./native/ProjectChipIconImages", () => ({
  ProjectChipIconRasterizer: () => <span>rasterizer</span>,
}));
vi.mock("./i18n/I18nProvider", () => ({
  I18nProvider: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("./features/settings/appearance/AppearancePreferencesProvider", () => ({
  AppearancePreferencesProvider: (props: { children?: ReactNode }) => {
    mocks.appearance(props);
    return props.children;
  },
  installAppearanceRuntime: () => mocks.installs[1]!(),
}));
vi.mock("./features/connection/permissionUpdateNotice", () => ({
  installPermissionUpdateNotice: () => mocks.installs[2]!(),
}));
vi.mock("./state/composer-attachment-uploads", () => ({
  installComposerAttachmentUploads: () => mocks.installs[3]!(),
}));
vi.mock("./state/threadOutboxDelivery", () => ({
  installThreadOutboxDelivery: () => mocks.installs[4]!(),
}));
vi.mock("./state/use-composer-drafts", () => ({
  subscribeComposerDraftModelReconciliation: () => mocks.installs[5]!(),
}));
vi.mock("./lib/useUiRuntimeMemoryWarningGc", () => ({
  installUiRuntimeMemoryWarningGc: () => mocks.installs[0]!(),
}));
vi.mock("./state/threads", () => ({
  environmentThreadShells: {},
  threadEnvironment: {},
  startOpeningEnvironmentThread: mocks.open,
}));
vi.mock("./state/shell", () => ({ environmentShell: {} }));
vi.mock("./connection/catalog", () => ({ environmentCatalog: {} }));
vi.mock("./state/atom-registry.magpie", () => ({
  replaceMagpieAtomRegistry: () => ({ dispose: mocks.disposeRegistry }),
}));
vi.mock("./lib/runtime.magpie", () => ({
  runtime: { dispose: mocks.disposeRuntime },
  replaceMagpieRuntime: mocks.replaceRuntime,
}));
vi.mock("./lib/useMobileNavigationTheme", () => ({
  useMobileNavigationTheme: () => ({ dark: true }),
}));
vi.mock("./features/layout/workspace/workspace-selection-store", () => ({
  hydrateWorkspaceSelections: mocks.hydrate,
  recordWorkspaceSelections: vi.fn(),
}));
vi.mock("./features/threads/MagpieEmbedContext", () => ({
  MagpieEmbedProvider: (props: { value: unknown; children?: ReactNode }) => {
    mocks.embed(props.value);
    return props.children;
  },
}));
vi.mock("./lib/rootNavigation", () => ({
  attachRootNavigation: vi.fn(),
  flushRootNavigationQueue: vi.fn(),
  rootNavigationRef: { getRootState: () => ({ index: 0, routes: [{ name: "Thread" }] }) },
}));
vi.mock("./Stack", () => ({
  RootStack: {},
  workspaceLocationFromState: () => ({ pathname: "/threads/env/thread" }),
}));
vi.mock("@react-navigation/native", async () => {
  const { useEffect } = await import("react");
  return {
    createPathConfigForStaticNavigation: () => ({ Thread: "threads/:environmentId/:threadId" }),
    getStateFromPath: (path: string) => ({ routes: [{ name: "Thread", params: { path } }] }),
    createStaticNavigation: () =>
      function Navigation(props: { initialState?: unknown; onReady: () => void }) {
        mocks.navigation(props);
        useEffect(() => props.onReady(), []);
        return <span>Thread navigator</span>;
      },
  };
});
vi.mock("./connection/magpieNativeTransport", () => ({
  createMagpieNativeTransport: () => ({
    dispose: () => {
      mocks.disposed = true;
    },
    isActive: () => !mocks.disposed,
    dictation: {
      start: vi.fn(),
      stop: vi.fn(),
      cancel: vi.fn(),
      subscribe: () => ({ remove() {} }),
    },
  }),
}));
import MagpieSessionsApp, { createMagpieSessionsSession } from "./MagpieSessionsApp";
const host: MagpieHostInitialProps = {
  embeddedMode: "magpie-omni",
  hostId: "host",
  environmentId: "env",
  hostLabel: "Host",
  httpBaseUrl: "https://host.invalid/",
  wsUrl: "wss://host.invalid/ws",
  generation: 1,
  initialThreadId: "thread",
  permissions: { readOnly: false, actions: true, terminal: false },
  bottomTabInset: 49,
  colorScheme: "dark",
};
let root: Root, element: HTMLDivElement;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.hydrate.mockResolvedValue(undefined);
  mocks.disposed = false;
  mocks.frames = [];
  mocks.installs.forEach((install, i) => install.mockReturnValue(mocks.releases[i]));
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    mocks.frames.push(callback);
    return mocks.frames.length;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  element = document.createElement("div");
  document.body.append(element);
  root = createRoot(element);
});
afterEach(async () => {
  await act(async () => root.unmount());
  element.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("opens the thread synchronously while storage is pending and cleans the generation services", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  mocks.hydrate.mockReturnValue(new Promise(() => {}));
  const bridge = {
    notifyFirstPaint: mocks.notifyFirstPaint,
    notifyRouteChanged: mocks.notifyRouteChanged,
  } as unknown as MagpieOmniBridge;
  const session = createMagpieSessionsSession(bridge, host);
  await act(async () =>
    root.render(<MagpieSessionsApp host={host} bridge={bridge} session={session} />),
  );
  expect(element.textContent).toContain("Thread navigator");
  expect(element.textContent).toContain("overlay");
  expect(mocks.open).toHaveBeenCalledExactlyOnceWith("env", "thread");
  expect(mocks.appearance).toHaveBeenCalledWith(
    expect.objectContaining({ hostColorScheme: "dark" }),
  );
  expect(mocks.navigation).toHaveBeenCalledWith(
    expect.objectContaining({
      initialState: { routes: [{ name: "Thread", params: { path: "/threads/env/thread" } }] },
    }),
  );
  expect(mocks.notifyRouteChanged).toHaveBeenCalledWith({
    hostId: "host",
    generation: 1,
    threadId: "thread",
    route: "/threads/env/thread",
  });
  expect(mocks.notifyFirstPaint).not.toHaveBeenCalled();
  await act(async () => {
    mocks.frames.shift()!(0);
    mocks.navigation.mock.lastCall![0].onReady();
  });
  expect(mocks.notifyFirstPaint).toHaveBeenCalledExactlyOnceWith({ hostId: "host", generation: 1 });
  await act(async () => {
    session.dispose();
    session.dispose();
  });
  expect(mocks.disposed).toBe(true);
  expect(mocks.disposeRegistry).toHaveBeenCalledOnce();
  expect(mocks.disposeRuntime).toHaveBeenCalledOnce();
  for (const install of mocks.installs) expect(install).toHaveBeenCalledOnce();
  for (const release of mocks.releases) expect(release).toHaveBeenCalledOnce();
});
it("restores the cached thread and reports only first paint for a direct-only launch", async () => {
  const bridge = {
    notifyFirstPaint: mocks.notifyFirstPaint,
    notifyRouteChanged: mocks.notifyRouteChanged,
  } as unknown as MagpieOmniBridge;
  const session = createMagpieSessionsSession(bridge, host, true);
  try {
    await act(async () =>
      root.render(<MagpieSessionsApp host={host} bridge={bridge} session={session} />),
    );
    await act(async () => mocks.frames.shift()!(0));
    expect(mocks.navigation).toHaveBeenCalledWith(
      expect.objectContaining({ initialState: expect.any(Object) }),
    );
    expect(mocks.open).toHaveBeenCalledWith(host.environmentId, host.initialThreadId);
    expect(mocks.notifyFirstPaint).toHaveBeenCalledOnce();
    expect(mocks.notifyRouteChanged).not.toHaveBeenCalled();
  } finally {
    await act(async () => session.dispose());
  }
});
it("ignores a delayed frame after the session is disposed", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const bridge = {
    notifyFirstPaint: mocks.notifyFirstPaint,
    notifyRouteChanged: mocks.notifyRouteChanged,
  } as unknown as MagpieOmniBridge;
  const session = createMagpieSessionsSession(bridge, host);
  await act(async () =>
    root.render(<MagpieSessionsApp host={host} bridge={bridge} session={session} />),
  );
  await act(async () => session.dispose());
  act(() => {
    mocks.frames.shift()!(0);
    vi.advanceTimersByTime(50);
  });
  expect(element.textContent).not.toContain("Thread navigator");
  expect(mocks.notifyFirstPaint).not.toHaveBeenCalled();
});

it("opens default navigation without a thread and reports paint at 50ms if frames stall", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const bridge = {
    notifyFirstPaint: mocks.notifyFirstPaint,
    notifyRouteChanged: mocks.notifyRouteChanged,
  } as unknown as MagpieOmniBridge;
  const session = createMagpieSessionsSession(bridge, { ...host, initialThreadId: undefined });
  await act(async () =>
    root.render(<MagpieSessionsApp host={host} bridge={bridge} session={session} />),
  );
  expect(mocks.navigation).toHaveBeenCalledWith(
    expect.objectContaining({ initialState: undefined }),
  );
  expect(mocks.disposed).toBe(false);
  expect(mocks.disposeRegistry).not.toHaveBeenCalled();
  expect(mocks.disposeRuntime).not.toHaveBeenCalled();
  await act(async () => {
    vi.advanceTimersByTime(50);
    expect(mocks.notifyFirstPaint).toHaveBeenCalledOnce();
    mocks.frames.shift()!(0);
  });
  expect(mocks.notifyFirstPaint).toHaveBeenCalledExactlyOnceWith({ hostId: "host", generation: 1 });
});

it("updates embed layout and appearance props without rebuilding the session", async () => {
  const bridge = {
    notifyFirstPaint: mocks.notifyFirstPaint,
    notifyRouteChanged: mocks.notifyRouteChanged,
  } as unknown as MagpieOmniBridge;
  const session = createMagpieSessionsSession(bridge, host);
  await act(async () =>
    root.render(<MagpieSessionsApp host={host} bridge={bridge} session={session} />),
  );
  const updatedHost = { ...host, bottomTabInset: 83, colorScheme: "dark" as const };
  await act(async () =>
    root.render(<MagpieSessionsApp host={updatedHost} bridge={bridge} session={session} />),
  );
  expect(mocks.embed).toHaveBeenLastCalledWith(expect.objectContaining({ bottomTabInset: 83 }));
  expect(mocks.appearance).toHaveBeenLastCalledWith(
    expect.objectContaining({ hostColorScheme: "dark" }),
  );
  expect(mocks.hydrate).toHaveBeenCalledOnce();
  for (const install of mocks.installs) expect(install).toHaveBeenCalledOnce();
  expect(mocks.disposed).toBe(false);
  expect(mocks.disposeRegistry).not.toHaveBeenCalled();
  expect(mocks.disposeRuntime).not.toHaveBeenCalled();
});

it("renders the connecting view after a disposed session is rendered again", async () => {
  const bridge = {
    notifyFirstPaint: mocks.notifyFirstPaint,
    notifyRouteChanged: mocks.notifyRouteChanged,
  } as unknown as MagpieOmniBridge;
  const session = createMagpieSessionsSession(bridge, host);
  await act(async () =>
    root.render(<MagpieSessionsApp host={host} bridge={bridge} session={session} />),
  );
  const appearanceCalls = mocks.appearance.mock.calls.length;
  await act(async () => session.dispose());
  expect(element.textContent).toContain("Connecting");
  expect(element.textContent).not.toContain("Thread navigator");
  expect(mocks.appearance).toHaveBeenCalledTimes(appearanceCalls);
  await act(async () =>
    root.render(
      <MagpieSessionsApp
        host={{ ...host, bottomTabInset: 83, colorScheme: "light" }}
        bridge={bridge}
        session={session}
      />,
    ),
  );
  expect(element.textContent).toContain("Connecting");
  expect(mocks.appearance).toHaveBeenCalledTimes(appearanceCalls);
});
