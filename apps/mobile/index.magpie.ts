// Deliberately independent of index.ts/App.tsx and their standalone launch services.
import "./src/i18n/intl-polyfills";
import "./src/features/files/text-decoder-polyfill";
import "react-native-gesture-handler";
import { AppRegistry } from "react-native";
import { featureFlags } from "react-native-screens";
import MagpieSessionsRoot, { configureMagpieSessionsRoot } from "./src/MagpieSessionsRoot";
import MagpieSessionsApp, { createMagpieSessionsSession } from "./src/MagpieSessionsApp";

configureMagpieSessionsRoot({
  Sessions: MagpieSessionsApp,
  createSession: createMagpieSessionsSession,
  createDirectSession: (bridge, host) => createMagpieSessionsSession(bridge, host, true),
});
featureFlags.experiment.synchronousScreenUpdatesEnabled = true;
AppRegistry.registerComponent("T3Sessions", () => MagpieSessionsRoot);
