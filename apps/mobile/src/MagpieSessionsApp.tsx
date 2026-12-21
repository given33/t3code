import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { RegistryContext } from "@effect/atom-react";
import { Atom, AsyncResult } from "effect/reactivity";
import * as Option from "effect/Option";
import {
  installThreadPrefetch,
  liveEnvironmentIdsKey,
  ThreadPrefetchContext,
} from "./features/threads/threadPrefetch";
import {
  createPathConfigForStaticNavigation,
  createStaticNavigation,
  getStateFromPath,
  type InitialState,
  type NavigationState,
} from "@react-navigation/native";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppState, Settings, StatusBar, View } from "react-native";
import * as Dialog from "./components/ui/Dialog";
import { AppActivityIndicator } from "./components/ui/AppActivityIndicator";
import { OverlayPortalHost } from "./components/ui/OverlayPortal";
import { createMagpieNativeTransport } from "./connection/magpieNativeTransport";
import { environmentCatalog } from "./connection/catalog";
import { attachMagpieSessionTransport } from "./connection/magpieSession";
import { createMagpieEmbedConfig } from "./connection/magpieEmbedConfig";
import { installPermissionUpdateNotice } from "./features/connection/permissionUpdateNotice";
import { resolveMagpieLaunch } from "./features/home/MagpieEnvironmentFocus";
import { workspaceConnections, workspaceStateAtom } from "./state/workspace";
import {
  currentWorkspaceSelections,
  hydrateWorkspaceSelections,
  markWorkspaceThreadReopened,
  recordMagpieWorkspaceSelections,
  workspaceSelectionCheck,
} from "./features/layout/workspace/workspace-selection-store";
import {
  AppearancePreferencesProvider,
  installAppearanceRuntime,
} from "./features/settings/appearance/AppearancePreferencesProvider";
import { MagpieEmbedProvider } from "./features/threads/MagpieEmbedContext";
import { MagpieTaskProvider } from "./features/threads/MagpieTaskProvider";
import { ThreadArrangementHost } from "./features/threads/ThreadArrangementSheet";
import { I18nProvider } from "./i18n/I18nProvider";
import { replaceMagpieRuntime, runtime } from "./lib/runtime.magpie";
import {
  attachRootNavigation,
  flushRootNavigationQueue,
  rootNavigationRef,
} from "./lib/rootNavigation";
import { useMobileNavigationTheme } from "./lib/useMobileNavigationTheme";
import { normalizeMobileThemeMode } from "./lib/mobileTheme";
import { installUiRuntimeMemoryWarningGc } from "./lib/useUiRuntimeMemoryWarningGc";
import { MagpieConnectingView, type MagpieSessionsSession } from "./MagpieSessionsRoot";
import { ProjectChipIconRasterizer } from "./native/ProjectChipIconImages";
import type { MagpieHostInitialProps, MagpieOmniBridge } from "./native/magpieBridge";
import { RootStack, workspaceLocationFromState } from "./Stack";
import {
  isCurrentMagpieAtomRegistry,
  replaceMagpieAtomRegistry,
} from "./state/atom-registry.magpie";
import { installComposerAttachmentUploads } from "./state/composer-attachment-uploads";
import { environmentShell } from "./state/shell";
import { installThreadOutboxDelivery } from "./state/threadOutboxDelivery";
import {
  environmentThreadShells,
  environmentThreads,
  startOpeningEnvironmentThread,
  threadEnvironment,
} from "./state/threads";
import {
  ensureComposerDraftsLoaded,
  flushComposerDrafts,
  replaceComposerDraftsRegistry,
  subscribeComposerDraftModelReconciliation,
} from "./state/use-composer-drafts";

const Navigation = createStaticNavigation(RootStack);
const pathConfig = { screens: createPathConfigForStaticNavigation(RootStack) ?? {} };
const sessions = new WeakMap<MagpieSessionsSession, ReturnType<typeof makeSession>>();
function makeSession(bridge: MagpieOmniBridge, host: MagpieHostInitialProps, directOnly: boolean) {
  const transport = createMagpieNativeTransport(
    bridge,
    host,
    () => registry.get(environmentCatalog.catalogValueAtom),
    directOnly,
    false,
  );
  const detach = attachMagpieSessionTransport(transport);
  const registry = replaceComposerDraftsRegistry(replaceMagpieAtomRegistry);
  void replaceMagpieRuntime();
  const managedRuntime = runtime;
  ensureComposerDraftsLoaded();
  const selectionsReady = hydrateWorkspaceSelections();
  const embed = createMagpieEmbedConfig(bridge, host, transport);
  const cleanups = new Set<() => void>();
  const disposedListeners = new Set<() => void>();
  let disposed = false;
  return {
    transport,
    registry,
    embed,
    selectionsReady,
    paintedGeneration: 0,
    reportFirstPaint() {
      const { generation } = transport.getHostState();
      if (disposed || this.paintedGeneration === generation) return;
      this.paintedGeneration = generation;
      this.embed.onNotifyFirstPaint?.();
    },
    activateHost(next: MagpieHostInitialProps) {
      if (disposed) return;
      const changed = transport.activateHost(next);
      if (!changed) return;
      this.embed = createMagpieEmbedConfig(bridge, next, transport);
      if (!this.paintedGeneration) return;
      this.reportFirstPaint();
      if (rootNavigationRef.isReady())
        notifySessionNavigation(this, rootNavigationRef.getRootState());
    },
    isDisposed: () => disposed,
    subscribeDisposed(listener: () => void) {
      disposedListeners.add(listener);
      return () => {
        disposedListeners.delete(listener);
      };
    },
    own(cleanup: () => void) {
      let active = true;
      const release = () => {
        if (!active) return;
        active = false;
        cleanups.delete(release);
        cleanup();
      };
      if (disposed) release();
      else cleanups.add(release);
      return release;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      transport.dispose();
      const listeners = [...disposedListeners];
      for (const listener of listeners) listener();
      for (const cleanup of [...cleanups].reverse()) cleanup();
      detach();
      if (isCurrentMagpieAtomRegistry(registry)) {
        void flushComposerDrafts().catch(() => {});
        replaceComposerDraftsRegistry(replaceMagpieAtomRegistry);
      } else {
        registry.dispose();
      }
      void managedRuntime.dispose();
    },
  };
}
export function createMagpieSessionsSession(
  bridge: MagpieOmniBridge,
  host: MagpieHostInitialProps,
  directOnly = false,
): MagpieSessionsSession {
  const session = makeSession(bridge, host, directOnly);
  sessions.set(session, session);
  return session;
}
export default function MagpieSessionsApp(props: {
  readonly host: MagpieHostInitialProps;
  readonly bridge: MagpieOmniBridge;
  readonly session: MagpieSessionsSession;
}) {
  const session = sessions.get(props.session);
  if (!session) throw new Error("Magpie session was not initialized.");
  const sessionDisposed = useSyncExternalStore(session.subscribeDisposed, session.isDisposed);
  if (sessionDisposed) return <MagpieConnectingView />;
  return <MagpieSessionProviders host={props.host} session={session} />;
}
const modeKey = "magpie.appearance.mode";
const accentKey = "magpie.appearance.accent";
const appearanceListeners = new Set<() => void>();

function subscribeAppearance(listener: () => void) {
  const watch = Settings.watchKeys([modeKey, accentKey], listener);
  appearanceListeners.add(listener);
  return () => {
    Settings.clearWatch(watch);
    appearanceListeners.delete(listener);
  };
}

function setAppearance(key: typeof modeKey | typeof accentKey, value: string) {
  Settings.set({ [key]: value });
  for (const listener of appearanceListeners) listener();
}

function readAccent() {
  const value: unknown = Settings.get(accentKey);
  return typeof value === "string" && /^[0-9a-f]{6}$/i.test(value) ? value : "indigo";
}

function MagpieSessionProviders(props: {
  readonly host: MagpieHostInitialProps;
  readonly session: ReturnType<typeof makeSession>;
}) {
  const embed = useMemo(
    () => ({ ...props.session.embed, bottomTabInset: props.host.bottomTabInset }),
    [props.session.embed, props.host.bottomTabInset],
  );
  const mode = useSyncExternalStore(subscribeAppearance, () =>
    normalizeMobileThemeMode(Settings.get(modeKey)),
  );
  const accent = useSyncExternalStore(subscribeAppearance, readAccent);
  return (
    <RegistryContext.Provider value={props.session.registry}>
      <MagpieEmbedProvider value={embed}>
        <AppearancePreferencesProvider
          {...(props.host.colorScheme ? { hostColorScheme: props.host.colorScheme } : {})}
          hostAppearance={{
            mode,
            accent,
            setMode: (value) => setAppearance(modeKey, value),
            setAccent: (value) => setAppearance(accentKey, value),
          }}
        >
          <I18nProvider>
            <ThreadPrefetchContext value={true}>
              <MagpieTaskProvider embed={embed}>
                <SessionsContent session={props.session} />
              </MagpieTaskProvider>
            </ThreadPrefetchContext>
          </I18nProvider>
        </AppearancePreferencesProvider>
      </MagpieEmbedProvider>
    </RegistryContext.Provider>
  );
}
function buildInitialMagpieState(
  target: { environmentId: EnvironmentId; threadId: ThreadId } | null,
) {
  markWorkspaceThreadReopened(target ?? undefined);
  if (!target) return null;
  const { environmentId, threadId } = target;
  startOpeningEnvironmentThread(environmentId, threadId);
  return (
    getStateFromPath(
      `/threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`,
      pathConfig,
    ) ?? null
  );
}
const liveEnvironments = Atom.make((get) =>
  liveEnvironmentIdsKey(get(environmentCatalog.catalogValueAtom), (id) =>
    get(environmentShell.statusAtom(id)),
  ),
);

function installSessionPrefetch({ registry }: ReturnType<typeof makeSession>) {
  return installThreadPrefetch({
    active: AppState.currentState === "active",
    threads: () =>
      registry
        .get(environmentThreadShells.quietThreadShellsAtom)
        .filter(
          (thread) =>
            registry.get(environmentShell.statusAtom(thread.environmentId)) === "live" &&
            !registry
              .get(threadEnvironment.pendingThreadIdsAtom(thread.environmentId))
              .has(thread.id),
        ),
    subscribe: (schedule) => {
      const shells = registry.subscribe(environmentThreadShells.quietThreadShellsAtom, schedule);
      const live = registry.subscribe(liveEnvironments, schedule);
      return () => {
        shells();
        live();
      };
    },
    warm: ({ environmentId, threadId }, done) => {
      const atom = environmentThreads.stateAtom(environmentId, threadId);
      return registry.subscribe(
        atom,
        (result) => {
          if (
            AsyncResult.isFailure(result) ||
            (AsyncResult.isSuccess(result) &&
              (result.value.status === "live" ||
                result.value.status === "deleted" ||
                Option.isSome(result.value.error)))
          )
            done();
        },
        { immediate: true },
      );
    },
    onActivity: (update, lowMemory) => {
      const activity = AppState.addEventListener("change", (state) => update(state === "active"));
      const memory = AppState.addEventListener("memoryWarning", lowMemory);
      return () => {
        activity.remove();
        memory.remove();
      };
    },
    onNetwork: (update) => {
      let disposed = false;
      let subscription: { remove: () => void } | undefined;
      let received = false;
      void import("expo-network")
        .then(async (network) => {
          if (disposed) return;
          subscription = network.addNetworkStateListener((state) => {
            received = true;
            update(state);
          });
          const state = await network.getNetworkStateAsync();
          if (!disposed && !received) update(state);
        })
        .catch(() => {
          if (!disposed && !received) update({});
        });
      return () => {
        disposed = true;
        subscription?.remove();
      };
    },
  });
}

function SessionsContent({ session }: { readonly session: ReturnType<typeof makeSession> }) {
  const theme = useMobileNavigationTheme();
  const [initialState, setInitialState] = useState<InitialState | null>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Own native runtime listeners and registry subscriptions for the mounted session.
  useEffect(() => {
    const releases = [
      () =>
        resolveMagpieLaunch(
          session,
          {
            environments: workspaceConnections.environmentsAtom,
            state: workspaceStateAtom,
            selections: currentWorkspaceSelections,
            canReopen: (target) => workspaceSelectionCheck.thread(target),
          },
          (target) => setInitialState(buildInitialMagpieState(target)),
        ),
      () => {
        const subscription = AppState.addEventListener("change", (state) => {
          if (state === "inactive" || state === "background") {
            void flushComposerDrafts().catch(() => {});
          }
        });
        return () => subscription.remove();
      },
      installUiRuntimeMemoryWarningGc,
      () => installAppearanceRuntime({ hostOwnsAppearance: true }),
      installPermissionUpdateNotice,
      installComposerAttachmentUploads,
      installThreadOutboxDelivery,
      () => installSessionPrefetch(session),
      () =>
        subscribeComposerDraftModelReconciliation({
          registry: session.registry,
          threadShellAtom: environmentThreadShells.threadShellAtom,
          threadRefsAtom: environmentThreadShells.threadRefsAtom,
          shellStateAtom: environmentShell.stateAtom,
          pendingThreadIdsAtom: threadEnvironment.pendingThreadIdsAtom,
        }),
    ].map((install) => session.own(install()));
    return () => {
      for (const release of releases.reverse()) release();
    };
  }, [session]);
  const paint = useRef<{ cancel: () => void } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel pending native frame and fallback timer when the surface unmounts.
  useEffect(
    () => () => {
      paint.current?.cancel();
      paint.current = null;
    },
    [],
  );
  const onStateChange = (state: NavigationState | undefined) => {
    if (!state || !session.transport.isActive()) return;
    recordMagpieWorkspaceSelections(state);
    notifySessionNavigation(session, state);
  };
  const schedulePaint = () => {
    if (session.isDisposed() || paint.current) return;
    const readyEmbed = session.embed;
    let notified = false;
    const notify = () => {
      if (notified || session.isDisposed()) return;
      notified = true;
      cancel();
      session.reportFirstPaint();
      if (readyEmbed !== session.embed && rootNavigationRef.isReady())
        notifySessionNavigation(session, rootNavigationRef.getRootState());
    };
    const frame = requestAnimationFrame(notify);
    const fallback = setTimeout(notify, 50);
    const cancel = session.own(() => {
      notified = true;
      cancelAnimationFrame(frame);
      clearTimeout(fallback);
    });
    paint.current = { cancel };
  };
  const onReady = () => {
    if (session.isDisposed()) return;
    schedulePaint();
    flushRootNavigationQueue();
    notifySessionNavigation(session, rootNavigationRef.getRootState());
  };
  if (initialState === undefined) {
    return (
      <View className="flex-1 items-center justify-center bg-screen">
        <AppActivityIndicator size="small" />
      </View>
    );
  }
  return (
    <View
      style={{ flex: 1 }}
      onLayout={() => {
        if (rootNavigationRef.isReady()) schedulePaint();
      }}
    >
      <StatusBar barStyle={theme.dark ? "light-content" : "dark-content"} />
      <Navigation
        ref={attachRootNavigation}
        initialState={initialState ?? undefined}
        theme={theme}
        onReady={onReady}
        onStateChange={onStateChange}
      />
      <Dialog.Host />
      <OverlayPortalHost />
      <ThreadArrangementHost />
      <ProjectChipIconRasterizer />
    </View>
  );
}

function notifySessionNavigation(
  session: ReturnType<typeof makeSession>,
  state: NavigationState | undefined,
) {
  if (!state || !session.transport.isActive()) return;
  if (session.transport.directOnly) return;
  const { pathname } = workspaceLocationFromState(state);
  const match = /^\/threads\/[^/]+\/([^/?#]+)/.exec(pathname);
  if (match) {
    try {
      session.embed.onNotifyRouteChanged?.({
        threadId: decodeURIComponent(match[1]!),
        route: pathname,
      });
    } catch {
      return;
    }
  }
}
