import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { MagpieHostInitialProps, MagpieOmniBridge } from "./native/magpieBridge";
const mocks = vi.hoisted(() => ({
  settings: new Map<string, string>(),
  watchers: new Map<number, () => void>(),
  disposeRuntime: vi.fn(async () => {}),
  disposeRegistry: vi.fn(),
  unsubscribePrefetch: vi.fn(),
  currentRegistry: undefined as { dispose: () => void } | undefined,
  ensureDrafts: vi.fn(),
  flushDrafts: vi.fn(async () => {}),
  listen: vi.fn<(_event: string, listener: (next: string) => void) => { remove: () => void }>(),
  removeListener: vi.fn(),
  replaceRuntime: vi.fn(async () => {}),
  hydrate: vi.fn<() => Promise<void>>(),
  selections: vi.fn<() => { threads?: { environmentId: string; threadId: string } }>(),
  record: vi.fn(),
  unsubscribeLaunch: vi.fn(),
  unsubscribeEnvironments: vi.fn(),
  environments: [],
  workspace: { hasConnections: true, hasLoadedShellSnapshot: true },
  open: vi.fn(),
  navigation: vi.fn(),
  navigationReady: vi.fn(() => true),
  getRootState: vi.fn(() => ({ index: 0, routes: [{ name: "Thread" }] })),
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
  Settings: {
    get: (key: string) => mocks.settings.get(key),
    set: (values: Record<string, string>) => {
      for (const [key, value] of Object.entries(values)) mocks.settings.set(key, value);
    },
    watchKeys: (_keys: string[], callback: () => void) => {
      const id = mocks.watchers.size + 1;
      mocks.watchers.set(id, callback);
      return id;
    },
    clearWatch: (id: number) => mocks.watchers.delete(id),
  },
  AppState: { addEventListener: mocks.listen },
  ActivityIndicator: () => <span role="progressbar" />,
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
  ensureComposerDraftsLoaded: mocks.ensureDrafts,
  flushComposerDrafts: mocks.flushDrafts,
  replaceComposerDraftsRegistry: (replace: () => unknown) => replace(),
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
vi.mock("./state/workspace", () => ({
  workspaceStateAtom: mocks.workspace,
  workspaceConnections: { environmentsAtom: mocks.environments },
}));
vi.mock("./connection/catalog", () => ({ environmentCatalog: {} }));
vi.mock("./state/atom-registry.magpie", () => ({
  isCurrentMagpieAtomRegistry: (registry: unknown) => mocks.currentRegistry === registry,
  replaceMagpieAtomRegistry: () => {
    mocks.currentRegistry?.dispose();
    const registry = {
      dispose: mocks.disposeRegistry,
      get: (atom: unknown) => atom,
      subscribe: (atom: unknown) => {
        if (atom === mocks.workspace) return mocks.unsubscribeLaunch;
        if (atom === mocks.environments) return mocks.unsubscribeEnvironments;
        return mocks.unsubscribePrefetch;
      },
    };
    mocks.currentRegistry = registry;
    return mocks.currentRegistry;
  },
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
  currentWorkspaceSelections: mocks.selections,
  markWorkspaceThreadReopened: vi.fn(),
  recordMagpieWorkspaceSelections: mocks.record,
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
  rootNavigationRef: { isReady: mocks.navigationReady, getRootState: mocks.getRootState },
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
  createMagpieNativeTransport: (
    _bridge: MagpieOmniBridge,
    initial: MagpieHostInitialProps,
    _catalog: unknown,
    preview: boolean,
  ) => {
    let current = initial;
    let directOnly = preview;
    const listeners = new Set<() => void>();
    return {
      get directOnly() {
        return directOnly;
      },
      getHostState: () => current,
      subscribeWakeups(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      nativeSessionForEnvironment(environmentId: string) {
        const state = current.pairedHosts?.find((peer) => peer.environmentId === environmentId);
        return state && { state, dictation: this.dictation };
      },
      activateHost(next: MagpieHostInitialProps) {
        current = next;
        directOnly = false;
        for (const listener of listeners) listener();
        return true;
      },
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
    };
  },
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
  mocks.settings.clear();
  mocks.watchers.clear();
  mocks.currentRegistry = undefined;
  mocks.hydrate.mockResolvedValue(undefined);
  mocks.selections.mockReturnValue({});
  mocks.listen.mockReturnValue({ remove: mocks.removeListener });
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
it("bounds storage waits before using the native fallback and cleans the generation services", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  mocks.hydrate.mockReturnValue(new Promise(() => {}));
  const bridge = {
    notifyFirstPaint: mocks.notifyFirstPaint,
    notifyRouteChanged: mocks.notifyRouteChanged,
  } as unknown as MagpieOmniBridge;
  const session = createMagpieSessionsSession(bridge, host);
  expect(mocks.ensureDrafts).toHaveBeenCalledOnce();
  expect(mocks.hydrate).toHaveBeenCalledOnce();
  await act(async () =>
    root.render(<MagpieSessionsApp host={host} bridge={bridge} session={session} />),
  );
  expect(element.querySelector('[role="progressbar"]')).not.toBeNull();
  expect(mocks.navigation).not.toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTime(1800));
  expect(element.textContent).toContain("Thread navigator");
  expect(element.textContent).toContain("overlay");
  expect(mocks.ensureDrafts).toHaveBeenCalledOnce();
  const [event, change] = mocks.listen.mock.calls[0]!;
  expect(event).toBe("change");
  change("active");
  expect(mocks.flushDrafts).not.toHaveBeenCalled();
  change("inactive");
  expect(mocks.flushDrafts).toHaveBeenCalledOnce();
  change("background");
  expect(mocks.flushDrafts).toHaveBeenCalledTimes(2);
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
  expect(mocks.flushDrafts).toHaveBeenCalledTimes(3);
  expect(mocks.flushDrafts.mock.invocationCallOrder[2]).toBeLessThan(
    mocks.disposeRegistry.mock.invocationCallOrder[0]!,
  );
  expect(mocks.listen.mock.calls.map(([event]) => event)).toEqual([
    "change",
    "change",
    "memoryWarning",
  ]);
  expect(mocks.removeListener).toHaveBeenCalledTimes(3);
  expect(mocks.unsubscribePrefetch).toHaveBeenCalledTimes(2);
  expect(mocks.unsubscribeLaunch).toHaveBeenCalledOnce();
  expect(mocks.unsubscribeEnvironments).toHaveBeenCalledOnce();
  expect(mocks.disposeRuntime).toHaveBeenCalledOnce();
  for (const install of mocks.installs) expect(install).toHaveBeenCalledOnce();
  for (const release of mocks.releases) expect(release).toHaveBeenCalledOnce();
});
it("waits for the navigator when a cached host becomes live before mount", async () => {
  const bridge = {
    notifyFirstPaint: mocks.notifyFirstPaint,
    notifyRouteChanged: mocks.notifyRouteChanged,
  } as unknown as MagpieOmniBridge;
  const session = createMagpieSessionsSession(bridge, host, true);
  const live = { ...host, generation: 2 };
  try {
    session.activateHost!(live);
    expect(mocks.getRootState).not.toHaveBeenCalled();
    expect(mocks.notifyFirstPaint).not.toHaveBeenCalled();
    expect(mocks.notifyRouteChanged).not.toHaveBeenCalled();
    await act(async () =>
      root.render(<MagpieSessionsApp host={live} bridge={bridge} session={session} />),
    );
    expect(mocks.notifyRouteChanged).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ generation: 2, threadId: "thread" }),
    );
    await act(async () => mocks.frames.shift()!(0));
    expect(mocks.notifyFirstPaint).toHaveBeenCalledExactlyOnceWith({
      hostId: "host",
      generation: 2,
    });
  } finally {
    await act(async () => session.dispose());
  }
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
    const previewRegistry = mocks.currentRegistry;
    const live = {
      ...host,
      generation: 2,
      permissions: { readOnly: false, actions: true, terminal: true },
    };
    await act(async () => {
      session.activateHost!(live);
      root.render(<MagpieSessionsApp host={live} bridge={bridge} session={session} />);
    });
    expect(mocks.embed.mock.lastCall?.[0]).toMatchObject({
      generation: 2,
      permissions: live.permissions,
    });
    expect(mocks.currentRegistry).toBe(previewRegistry);
    expect(mocks.disposeRuntime).not.toHaveBeenCalled();
    expect(mocks.replaceRuntime).toHaveBeenCalledOnce();
    expect(mocks.open).toHaveBeenCalledOnce();
    expect(mocks.notifyRouteChanged).toHaveBeenCalledWith(
      expect.objectContaining({ generation: 2, threadId: "thread" }),
    );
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

it("restores the selected peer before mounting navigation, even when the host updates later", async () => {
  const storage = Promise.withResolvers<void>();
  mocks.hydrate.mockReturnValue(storage.promise);
  const bridge = {
    notifyFirstPaint: mocks.notifyFirstPaint,
    notifyRouteChanged: mocks.notifyRouteChanged,
  } as unknown as MagpieOmniBridge;
  const preview = {
    ...host,
    initialThreadId: "stale-primary",
    pairedHosts: [{ ...host, hostId: "desk", environmentId: "local" }],
  };
  const session = createMagpieSessionsSession(bridge, preview, true);
  try {
    await act(async () =>
      root.render(<MagpieSessionsApp host={preview} bridge={bridge} session={session} />),
    );
    expect(mocks.navigation).not.toHaveBeenCalled();
    expect(mocks.notifyFirstPaint).not.toHaveBeenCalled();
    mocks.selections.mockReturnValue({ threads: { environmentId: "local", threadId: "work:1" } });
    await act(async () => storage.resolve());
    expect(mocks.open).toHaveBeenCalledExactlyOnceWith("local", "work:1");
    expect(mocks.embed.mock.lastCall?.[0].pairedHosts.get("local")).toMatchObject({
      hostId: "desk",
      generation: 1,
      permissions: host.permissions,
    });
    const live = { ...preview, generation: 2, initialThreadId: "stale" };
    await act(async () => {
      session.activateHost!(live);
      root.render(<MagpieSessionsApp host={live} bridge={bridge} session={session} />);
    });
    expect(mocks.notifyFirstPaint).not.toHaveBeenCalled();
    await act(async () => mocks.frames.shift()!(0));
    const updated = {
      ...live,
      pairedHosts: [
        {
          ...preview.pairedHosts[0]!,
          generation: 3,
          permissions: { ...host.permissions, actions: false },
        },
      ],
    };
    await act(async () => {
      session.activateHost!(updated);
      root.render(<MagpieSessionsApp host={updated} bridge={bridge} session={session} />);
    });
    expect(mocks.embed.mock.lastCall?.[0].pairedHosts.get("local")).toMatchObject({
      generation: 3,
      permissions: { actions: false },
    });
    const unpaired = { ...live, pairedHosts: [] };
    await act(async () => {
      session.activateHost!(unpaired);
      root.render(<MagpieSessionsApp host={unpaired} bridge={bridge} session={session} />);
    });
    expect(mocks.embed.mock.lastCall?.[0].pairedHosts.size).toBe(0);
    expect(mocks.notifyFirstPaint).toHaveBeenCalledExactlyOnceWith({
      hostId: host.hostId,
      generation: 2,
    });
    expect(mocks.record).not.toHaveBeenCalled();
    expect(mocks.open).toHaveBeenCalledOnce();
    for (const [props] of mocks.navigation.mock.calls) {
      expect(props.initialState.routes[0].params.path).toBe("/threads/local/work%3A1");
    }
  } finally {
    await act(async () => session.dispose());
  }
});

it("retries rejected first paint and resends for a promoted host while navigation reattaches", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const bridge = {
    notifyFirstPaint: mocks.notifyFirstPaint.mockRejectedValueOnce(new Error("not ready")),
    notifyRouteChanged: mocks.notifyRouteChanged,
  } as unknown as MagpieOmniBridge;
  const session = createMagpieSessionsSession(bridge, host, true);
  try {
    await act(async () =>
      root.render(<MagpieSessionsApp host={host} bridge={bridge} session={session} />),
    );
    await act(async () => mocks.frames.shift()!(0));
    await vi.advanceTimersByTimeAsync(500);
    expect(mocks.notifyFirstPaint).toHaveBeenCalledTimes(2);
    mocks.navigationReady.mockReturnValue(false);
    session.activateHost!({ ...host, generation: 2 });
    expect(mocks.notifyFirstPaint).toHaveBeenLastCalledWith({ hostId: "host", generation: 2 });
    await vi.advanceTimersByTimeAsync(2000);
    expect(mocks.notifyFirstPaint).toHaveBeenCalledTimes(3);
  } finally {
    mocks.navigationReady.mockReturnValue(true);
    await act(async () => session.dispose());
  }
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
  await act(async () => {
    mocks.settings.set("magpie.appearance.accent", "009688");
    for (const callback of mocks.watchers.values()) callback();
  });
  const appearance = mocks.appearance.mock.lastCall?.[0].hostAppearance;
  expect(appearance.accent).toBe("009688");
  await act(async () => appearance.setMode("light"));
  expect(mocks.settings.get("magpie.appearance.mode")).toBe("light");
  expect(mocks.appearance.mock.lastCall?.[0].hostAppearance.mode).toBe("light");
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
