import { addNetworkStateListener, getNetworkStateAsync } from "expo-network";
import { AppState } from "react-native";
import type { MagpieDeviceWakeupAdapter } from "./platform.magpie";

export const magpieDeviceWakeupAdapter: MagpieDeviceWakeupAdapter = {
  currentAppState: () => AppState.currentState,
  addAppStateListener: (listener) => AppState.addEventListener("change", listener),
  getNetworkState: getNetworkStateAsync,
  addNetworkStateListener,
};
