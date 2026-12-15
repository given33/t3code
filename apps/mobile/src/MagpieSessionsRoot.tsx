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
  activateHost?(host: MagpieHostInitialProps): void;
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
  readonly key: number;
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
      const directOnly =
        host.generation === 1 &&
        host.permissions.readOnly &&
        !host.permissions.actions &&
        !host.permissions.terminal;
      if (directOnly && !integration.createDirectSession) return null;
      return {
        key: 0,
        host,
        bridge,
        directOnly,
        session: directOnly
          ? integration.createDirectSession!(bridge, host)
          : createConfiguredSession(integration, bridge, host),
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
    let generation = current?.host.generation ?? 0;
    let key = 0;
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
        if (snapshot && current?.directOnly) return;
        retire();
        return;
      }
      let host: MagpieHostInitialProps;
      try {
        host = normalizeHostState(value);
      } catch {
        retire();
        return;
      }
      if (host.generation < generation || (!current && host.generation === generation)) return;
      const sameIdentity =
        current &&
        host.hostId === current.host.hostId &&
        host.environmentId === current.host.environmentId;
      generation = host.generation;
      try {
        if (current && sameIdentity && current.session.activateHost) {
          current.session.activateHost(host);
          current = { ...current, host, directOnly: false };
          setActive(current);
          return;
        }
        if (
          current &&
          sameIdentity &&
          !current.directOnly &&
          host.generation === current.host.generation
        )
          return;
        retire();
        const session = createConfiguredSession(configured, bridge, host);
        current = { key: ++key, host, bridge, session };
        setActive(current);
      } catch {
        retire();
      }
    };
    const subscription = bridge.addListener("hostStateChanged", (host) => {
      revision += 1;
      accept(host);
    });
    const initialRevision = revision;
    void bridge.getHostState().then(
      (host) => {
        if (revision === initialRevision) accept(host, true);
      },
      () => {
        if (!disposed && revision === initialRevision && !current?.directOnly) retire();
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
  const [layout, setLayout] = useState({ session: active?.session, inset: measuredBottomInset });
  const freezeInset = keyboardVisible && layout.session === active?.session;
  const bottomTabInset = freezeInset ? layout.inset : measuredBottomInset;
  if (layout.session !== active?.session || layout.inset !== bottomTabInset) {
    setLayout({ session: active?.session, inset: bottomTabInset });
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
      <Sessions host={effectiveHost} bridge={active.bridge} session={active.session} />
    ) : (
      <MagpieConnectingView />
    );
  return (
    <MagpieSessionsErrorBoundary key={active?.key ?? "disconnected"}>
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
