import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { RegistryContext } from "@effect/atom-react";
import {
  createPathConfigForStaticNavigation,
  createStaticNavigation,
  getStateFromPath,
  type InitialState,
  type NavigationState,
} from "@react-navigation/native";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { StatusBar, View } from "react-native";
import * as Dialog from "./components/ui/Dialog";
import { OverlayPortalHost } from "./components/ui/OverlayPortal";
import { createMagpieNativeTransport } from "./connection/magpieNativeTransport";
import { environmentCatalog } from "./connection/catalog";
import { attachMagpieSessionTransport } from "./connection/magpieSession";
import { createMagpieEmbedConfig } from "./connection/magpieEmbedConfig";
import { installPermissionUpdateNotice } from "./features/connection/permissionUpdateNotice";
import {
  hydrateWorkspaceSelections,
  recordWorkspaceSelections,
} from "./features/layout/workspace/workspace-selection-store";
import {
  AppearancePreferencesProvider,
  installAppearanceRuntime,
} from "./features/settings/appearance/AppearancePreferencesProvider";
import { MagpieEmbedProvider } from "./features/threads/MagpieEmbedContext";
import { ThreadArrangementHost } from "./features/threads/ThreadArrangementSheet";
import { I18nProvider } from "./i18n/I18nProvider";
import { replaceMagpieRuntime, runtime } from "./lib/runtime.magpie";
import {
  attachRootNavigation,
  flushRootNavigationQueue,
  rootNavigationRef,
} from "./lib/rootNavigation";
import { useMobileNavigationTheme } from "./lib/useMobileNavigationTheme";
import { installUiRuntimeMemoryWarningGc } from "./lib/useUiRuntimeMemoryWarningGc";
import { MagpieConnectingView, type MagpieSessionsSession } from "./MagpieSessionsRoot";
import { ProjectChipIconRasterizer } from "./native/ProjectChipIconImages";
import type { MagpieHostInitialProps, MagpieOmniBridge } from "./native/magpieBridge";
import { RootStack, workspaceLocationFromState } from "./Stack";
import { replaceMagpieAtomRegistry } from "./state/atom-registry.magpie";
import { installComposerAttachmentUploads } from "./state/composer-attachment-uploads";
import { environmentShell } from "./state/shell";
import { installThreadOutboxDelivery } from "./state/threadOutboxDelivery";
import {
  environmentThreadShells,
  startOpeningEnvironmentThread,
  threadEnvironment,
} from "./state/threads";
import { subscribeComposerDraftModelReconciliation } from "./state/use-composer-drafts";

const Navigation = createStaticNavigation(RootStack);
const pathConfig = { screens: createPathConfigForStaticNavigation(RootStack) ?? {} };
const sessions = new WeakMap<MagpieSessionsSession, ReturnType<typeof makeSession>>();
function makeSession(bridge: MagpieOmniBridge, host: MagpieHostInitialProps, directOnly: boolean) {
  const transport = createMagpieNativeTransport(
    bridge,
    host,
    () => registry.get(environmentCatalog.catalogValueAtom),
    directOnly,
  );
  const detach = attachMagpieSessionTransport(transport);
  const registry = replaceMagpieAtomRegistry();
  void replaceMagpieRuntime();
  const managedRuntime = runtime;
  const embed: ReturnType<typeof createMagpieEmbedConfig> = directOnly
    ? {
        embeddedMode: host.embeddedMode,
        environmentId: host.environmentId,
        bottomTabInset: host.bottomTabInset,
        permissions: { readOnly: true, actions: false, terminal: false },
        initialThreadId: host.initialThreadId ?? null,
        onNotifyFirstPaint: createMagpieEmbedConfig(bridge, host, transport).onNotifyFirstPaint,
      }
    : createMagpieEmbedConfig(bridge, host, transport);
  const cleanups = new Set<() => void>();
  const disposedListeners = new Set<() => void>();
  let disposed = false;
  return {
    transport,
    registry,
    embed,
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
      registry.dispose();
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
function MagpieSessionProviders(props: {
  readonly host: MagpieHostInitialProps;
  readonly session: ReturnType<typeof makeSession>;
}) {
  const embed = useMemo(
    () => ({ ...props.session.embed, bottomTabInset: props.host.bottomTabInset }),
    [props.session.embed, props.host.bottomTabInset],
  );
  return (
    <RegistryContext.Provider value={props.session.registry}>
      <MagpieEmbedProvider value={embed}>
        <AppearancePreferencesProvider
          {...(props.host.colorScheme ? { hostColorScheme: props.host.colorScheme } : {})}
        >
          <I18nProvider>
            <SessionsContent session={props.session} />
          </I18nProvider>
        </AppearancePreferencesProvider>
      </MagpieEmbedProvider>
    </RegistryContext.Provider>
  );
}
function buildInitialMagpieState(
  embed: ReturnType<typeof createMagpieEmbedConfig>,
): InitialState | undefined {
  const { environmentId, initialThreadId } = embed;
  if (!environmentId || !initialThreadId) return undefined;
  startOpeningEnvironmentThread(environmentId as EnvironmentId, initialThreadId as ThreadId);
  return getStateFromPath(
    `/threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(initialThreadId)}`,
    pathConfig,
  );
}
function SessionsContent({ session }: { readonly session: ReturnType<typeof makeSession> }) {
  const theme = useMobileNavigationTheme();
  const [initialState] = useState(() => buildInitialMagpieState(session.embed));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Own native runtime listeners and registry subscriptions for the mounted session.
  useEffect(() => {
    void hydrateWorkspaceSelections();
    const releases = [
      installUiRuntimeMemoryWarningGc,
      installAppearanceRuntime,
      installPermissionUpdateNotice,
      installComposerAttachmentUploads,
      installThreadOutboxDelivery,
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
  useEffect(() => () => paint.current?.cancel(), []);
  const onStateChange = (state: NavigationState | undefined) =>
    notifySessionNavigation(session, state);
  const onReady = () => {
    flushRootNavigationQueue();
    onStateChange(rootNavigationRef.getRootState());
    if (paint.current || session.isDisposed()) return;
    let notified = false;
    const notify = () => {
      if (notified || session.isDisposed()) return;
      notified = true;
      cancel();
      session.embed.onNotifyFirstPaint?.();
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
  return (
    <View style={{ flex: 1 }}>
      <StatusBar barStyle={theme.dark ? "light-content" : "dark-content"} />
      <Navigation
        ref={attachRootNavigation}
        initialState={initialState}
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
  recordWorkspaceSelections(state);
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
