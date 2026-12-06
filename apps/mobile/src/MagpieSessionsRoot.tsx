import { createContext, use, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { T } from "gt-react-native";
import { StyleSheet, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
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
      <Text>
        <T>Connecting…</T>
      </Text>
    </View>
  );
}
interface ActiveSession {
  readonly host: MagpieHostInitialProps;
  readonly bridge: MagpieOmniBridge;
  readonly session: MagpieSessionsSession;
}

export default function MagpieSessionsRoot(_props: MagpieHostInitialProps) {
  const [active, setActive] = useState<ActiveSession | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- native host state owns the lifetime of this embedded application
  useEffect(() => {
    const bridge = getMagpieOmniBridge();
    if (!bridge || !integration) return;
    const configured = integration;
    let current: ActiveSession | null = null;
    let generation = 0;
    let revision = 0;
    let disposed = false;
    const retire = () => {
      const previous = current;
      current = null;
      previous?.session.dispose();
      setActive(null);
    };
    const accept = (value: MagpieHostInitialProps | null) => {
      if (disposed) return;
      if (value === null) {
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
      if (host.generation <= generation) return;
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
      accept(host);
    });
    const initialRevision = revision;
    void bridge.getHostState().then(
      (host) => {
        if (revision === initialRevision) accept(host);
      },
      () => {
        if (!disposed && revision === initialRevision) retire();
      },
    );
    return () => {
      disposed = true;
      subscription.remove();
      current?.session.dispose();
      current = null;
    };
  }, []);
  const Sessions = integration?.Sessions;
  const Provider = integration?.Provider;
  const sessions =
    active && Sessions ? (
      <Sessions key={active.host.generation} {...active} />
    ) : (
      <MagpieConnectingView />
    );
  return (
    <GestureHandlerRootView style={styles.fill}>
      <KeyboardProvider>
        <View testID="magpie-sessions-frame" style={styles.fill}>
          <SafeAreaProvider>
            <NativeLayoutMetricsProvider>
              <CloudAuthProvider>
                {active ? (
                  <HostContext value={active.host}>
                    {Provider ? <Provider host={active.host}>{sessions}</Provider> : sessions}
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
