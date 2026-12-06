import { RegistryContext } from "@effect/atom-react";
import {
  createPathConfigForStaticNavigation,
  createStaticNavigation,
  getStateFromPath,
  type InitialState,
  type NavigationState,
} from "@react-navigation/native";
import { useEffect, useRef, useState } from "react";
import { StatusBar, View } from "react-native";
import * as Dialog from "./components/ui/Dialog";
import { OverlayPortalHost } from "./components/ui/OverlayPortal";
import { createMagpieNativeTransport } from "./connection/magpieNativeTransport";
import { attachMagpieSessionTransport } from "./connection/magpieSession";
import { createMagpieEmbedConfig } from "./connection/magpieEmbedConfig";
import { installPermissionUpdateNotice } from "./features/connection/permissionUpdateNotice";
import {
  launchWorkspaceURL,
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
import { environmentThreadShells, threadEnvironment } from "./state/threads";
import { subscribeComposerDraftModelReconciliation } from "./state/use-composer-drafts";

const Navigation = createStaticNavigation(RootStack);
const pathConfig = { screens: createPathConfigForStaticNavigation(RootStack) ?? {} };
const sessions = new WeakMap<MagpieSessionsSession, ReturnType<typeof makeSession>>();
function makeSession(bridge: MagpieOmniBridge, host: MagpieHostInitialProps) {
  const transport = createMagpieNativeTransport(bridge, host);
  const detach = attachMagpieSessionTransport(transport);
  const registry = replaceMagpieAtomRegistry();
  void replaceMagpieRuntime();
  const managedRuntime = runtime;
  const embed = createMagpieEmbedConfig(bridge, host, transport);
  const cleanups = new Set<() => void>();
  let disposed = false;
  return {
    transport,
    registry,
    embed,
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
): MagpieSessionsSession {
  const session = makeSession(bridge, host);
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
  return (
    <RegistryContext.Provider value={session.registry}>
      <MagpieEmbedProvider value={session.embed}>
        <AppearancePreferencesProvider
          {...(props.host.colorScheme ? { hostColorScheme: props.host.colorScheme } : {})}
        >
          <I18nProvider>
            <SessionsContent session={session} />
          </I18nProvider>
        </AppearancePreferencesProvider>
      </MagpieEmbedProvider>
    </RegistryContext.Provider>
  );
}
function SessionsContent({ session }: { readonly session: ReturnType<typeof makeSession> }) {
  const theme = useMobileNavigationTheme();
  const [launch, setLaunch] = useState<{ state: InitialState | undefined } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- register generation-scoped runtime services and resolve the initial navigation before mounting the navigator
  useEffect(() => {
    let active = true;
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
    void launchWorkspaceURL(session.embed)
      .then((url) => {
        if (!active || !session.transport.isActive()) return;
        const path = url ? new URL(url).pathname : null;
        setLaunch({ state: path ? getStateFromPath(path, pathConfig) : undefined });
      })
      .catch(() => {
        if (active) session.dispose();
      });
    return () => {
      active = false;
      for (const release of releases.reverse()) release();
    };
  }, [session]);
  const frame = useRef<number | undefined>(undefined);
  const onStateChange = (state: NavigationState | undefined) =>
    notifySessionNavigation(session, state);
  const onReady = () => {
    flushRootNavigationQueue();
    onStateChange(rootNavigationRef.getRootState());
    frame.current = requestAnimationFrame(() => {
      frame.current = requestAnimationFrame(() => session.embed.onNotifyFirstPaint?.());
    });
    session.own(() => {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    });
  };
  return (
    <View style={{ flex: 1 }}>
      <StatusBar barStyle={theme.dark ? "light-content" : "dark-content"} />
      {launch ? (
        <Navigation
          ref={attachRootNavigation}
          initialState={launch.state}
          theme={theme}
          onReady={onReady}
          onStateChange={onStateChange}
        />
      ) : (
        <MagpieConnectingView />
      )}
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
