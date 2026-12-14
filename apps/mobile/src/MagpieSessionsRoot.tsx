import { msg } from "gt-react-native";
import { m } from "./i18n/messages";
import {
  Component,
  createContext,
  use,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider, useKeyboardState } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { NativeLayoutMetricsProvider } from "./native/native-layout-metrics";
import { CloudAuthProvider } from "./features/cloud/CloudAuthProvider.magpie";
import { magpieHostState } from "./connection/magpieNativeTransport";
import {
  getMagpieOmniBridge,
  type MagpieHostInitialProps,
  type MagpieOmniBridge,
} from "./native/magpieBridge";
import "../global.css";

export type { MagpieHostInitialProps } from "./native/magpieBridge";
export interface MagpieSessionsSession {
  dispose(): void;
}
export interface MagpieSessionsIntegration {
  readonly Provider?: ComponentType<{
    readonly host: MagpieHostInitialProps;
    readonly children: ReactNode;
  }>;
  readonly createSession?: (
    bridge: MagpieOmniBridge,
    host: MagpieHostInitialProps,
  ) => MagpieSessionsSession;
  readonly createDirectSession?: MagpieSessionsIntegration["createSession"];
  readonly Sessions: ComponentType<{
    readonly host: MagpieHostInitialProps;
    readonly bridge: MagpieOmniBridge;
    readonly session: MagpieSessionsSession;
  }>;
}
let integration: MagpieSessionsIntegration | undefined;
export function configureMagpieSessionsRoot(next: MagpieSessionsIntegration): void {
  integration = Object.freeze({ ...next });
}
const HostContext = createContext<MagpieHostInitialProps | null>(null);
export function useMagpieHostInitialProps(): MagpieHostInitialProps {
  const host = use(HostContext);
  if (!host) throw new Error("T3Sessions requires MagpieSessionsRoot.");
  return host;
}
export function MagpieConnectingView() {
  return (
    <View
      testID="magpie-sessions-connecting"
      style={styles.connecting}
      accessibilityRole="progressbar"
    >
      {/* oxlint-disable-next-line t3code/no-untranslated-copy -- this bootstrap view renders before GTProvider mounts */}
      <Text>Connecting…</Text>
    </View>
  );
}
interface ActiveSession {
  readonly host: MagpieHostInitialProps;
  readonly bridge: MagpieOmniBridge;
  readonly session: MagpieSessionsSession;
  readonly directOnly?: boolean;
}

class MagpieSessionsErrorBoundary extends Component<
  { readonly children: ReactNode },
  { readonly failed: boolean; readonly title: string; readonly retry: string }
> {
  override state = { failed: false, title: "", retry: "" };
  static getDerivedStateFromError() {
    // This boundary also covers the locale provider. Resolve copy without requiring its context.
    return { failed: true, title: m(msg("Something went wrong.")), retry: m(msg("Try again")) };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <View testID="magpie-sessions-recovery" style={styles.connecting} accessibilityRole="alert">
        <Text>{this.state.title}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={this.state.retry}
          onPress={() => this.setState({ failed: false })}
          style={{ padding: 16 }}
        >
          <Text>{this.state.retry}</Text>
        </Pressable>
      </View>
    );
  }
}

export default function MagpieSessionsRoot(props: MagpieHostInitialProps) {
  return (
    <MagpieSessionsErrorBoundary>
      <MagpieSessionsApp {...props} />
    </MagpieSessionsErrorBoundary>
  );
}

function MagpieSessionsApp(props: MagpieHostInitialProps) {
  const [active, setActive] = useState<ActiveSession | null>(() => {
    const bridge = getMagpieOmniBridge();
    if (!bridge || !integration) return null;
    try {
      const host = normalizeHostState(props);
      return {
        host,
        bridge,
        session: createConfiguredSession(integration, bridge, host),
      };
    } catch {
      return null;
    }
  });
  const initial = useRef(active);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- native host state owns the lifetime of this embedded application
  useEffect(() => {
    const bridge = getMagpieOmniBridge();
    if (!bridge || !integration) return;
    const configured = integration;
    let current = initial.current;
    initial.current = null;
    const preview =
      current?.host.generation === 1 &&
      current.host.permissions.readOnly &&
      !current.host.permissions.actions &&
      !current.host.permissions.terminal
        ? current.host
        : null;
    let awaitingInitialSnapshot = true;
    let generation = current?.host.generation ?? 0;
    let revision = 0;
    let disposed = false;
    const retire = () => {
      const previous = current;
      current = null;
      previous?.session.dispose();
      setActive(null);
    };
    const accept = (value: MagpieHostInitialProps | null, snapshot = false) => {
      if (disposed) return;
      if (value === null) {
        if (
          preview &&
          current?.host === preview &&
          (!snapshot || current.directOnly || !configured.createDirectSession)
        )
          return;
        retire();
        if (snapshot && preview && configured.createDirectSession) {
          try {
            const session = configured.createDirectSession(bridge, preview);
            current = { host: preview, bridge, session, directOnly: true };
            setActive(current);
          } catch {
            retire();
          }
        }
        return;
      }
      let host: MagpieHostInitialProps;
      try {
        host = normalizeHostState(value);
      } catch {
        retire();
        return;
      }
      // The first native snapshot is authoritative even if the surface was created from stale props.
      if (
        host.generation <= generation &&
        !(
          snapshot &&
          current &&
          (host.hostId !== current.host.hostId ||
            host.environmentId !== current.host.environmentId ||
            host.httpBaseUrl !== current.host.httpBaseUrl ||
            host.wsUrl !== current.host.wsUrl ||
            host.permissions.actions !== current.host.permissions.actions ||
            host.permissions.terminal !== current.host.permissions.terminal ||
            host.permissions.readOnly !== current.host.permissions.readOnly)
        )
      )
        return;
      retire();
      generation = host.generation;
      try {
        const session = createConfiguredSession(configured, bridge, host);
        current = { host, bridge, session };
        setActive(current);
      } catch {
        retire();
      }
    };
    const subscription = bridge.addListener("hostStateChanged", (host) => {
      revision += 1;
      if (host !== null) awaitingInitialSnapshot = false;
      accept(host);
    });
    const initialRevision = revision;
    void bridge.getHostState().then(
      (host) => {
        if (revision === initialRevision || (awaitingInitialSnapshot && !host && preview))
          accept(host, true);
        awaitingInitialSnapshot = false;
      },
      () => {
        if (!disposed && revision === initialRevision && !preview) retire();
      },
    );
    return () => {
      disposed = true;
      initial.current = null;
      subscription.remove();
      current?.session.dispose();
      current = null;
    };
  }, []);
  const measuredBottomInset =
    typeof props.bottomTabInset === "number" &&
    Number.isFinite(props.bottomTabInset) &&
    (props.bottomTabInset > 0 || (props.bottomTabInset === 0 && active?.host.bottomTabInset === 0))
      ? props.bottomTabInset
      : (active?.host.bottomTabInset ?? 0);
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  const [layout, setLayout] = useState({ session: active, inset: measuredBottomInset });
  const freezeInset = keyboardVisible && layout.session === active;
  const bottomTabInset = freezeInset ? layout.inset : measuredBottomInset;
  if (layout.session !== active || layout.inset !== bottomTabInset) {
    setLayout({ session: active, inset: bottomTabInset });
  }
  const propColorScheme =
    props.colorScheme === "light" || props.colorScheme === "dark" ? props.colorScheme : undefined;
  const effectiveHost = useMemo(() => {
    if (!active) return null;
    const colorScheme = propColorScheme ?? active.host.colorScheme;
    if (bottomTabInset === active.host.bottomTabInset && colorScheme === active.host.colorScheme) {
      return active.host;
    }
    return Object.freeze({
      ...active.host,
      bottomTabInset,
      ...(colorScheme ? { colorScheme } : {}),
    });
  }, [active, bottomTabInset, propColorScheme]);
  const Sessions = integration?.Sessions;
  const Provider = integration?.Provider;
  const sessions =
    active && effectiveHost && Sessions ? (
      <Sessions
        key={JSON.stringify([active.host.hostId, active.host.generation])}
        host={effectiveHost}
        bridge={active.bridge}
        session={active.session}
      />
    ) : (
      <MagpieConnectingView />
    );
  return (
    <MagpieSessionsErrorBoundary
      key={
        active
          ? JSON.stringify([active.host.hostId, active.host.generation, active.directOnly])
          : "disconnected"
      }
    >
      <GestureHandlerRootView style={styles.fill}>
        <KeyboardProvider statusBarTranslucent>
          <View testID="magpie-sessions-frame" style={styles.fill}>
            <SafeAreaProvider>
              <NativeLayoutMetricsProvider>
                <CloudAuthProvider>
                  {active && effectiveHost ? (
                    <HostContext value={effectiveHost}>
                      {Provider ? <Provider host={effectiveHost}>{sessions}</Provider> : sessions}
                    </HostContext>
                  ) : (
                    sessions
                  )}
                </CloudAuthProvider>
              </NativeLayoutMetricsProvider>
            </SafeAreaProvider>
          </View>
        </KeyboardProvider>
      </GestureHandlerRootView>
    </MagpieSessionsErrorBoundary>
  );
}
const styles = StyleSheet.create({
  fill: { flex: 1 },
  connecting: { flex: 1, alignItems: "center", justifyContent: "center" },
});

function normalizeHostState(value: MagpieHostInitialProps): MagpieHostInitialProps {
  const safe = magpieHostState(value);
  return Object.freeze({
    ...safe,
    permissions: Object.freeze(safe.permissions),
    bottomTabInset: Math.max(0, Number.isFinite(safe.bottomTabInset) ? safe.bottomTabInset : 0),
  });
}

function createConfiguredSession(
  configured: MagpieSessionsIntegration,
  bridge: MagpieOmniBridge,
  host: MagpieHostInitialProps,
) {
  return configured.createSession?.(bridge, host) ?? { dispose() {} };
}
