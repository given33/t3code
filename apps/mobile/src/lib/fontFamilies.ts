import { Platform } from "react-native";

// RCTFont resolves System to SF. Menlo is the supported shared fallback until the host
// exposes UIFont.monospacedSystemFont; ui-monospace falls back to proportional text in RN.
export const FONT_FAMILIES = {
  regular: Platform.OS === "ios" ? "System" : "DMSans-Regular",
  medium: Platform.OS === "ios" ? "System" : "DMSans-Medium",
  semibold: Platform.OS === "ios" ? "System" : "DMSans-Medium",
  bold: Platform.OS === "ios" ? "System" : "DMSans-Bold",
  monospace: Platform.OS === "ios" ? "Menlo" : "monospace",
} as const;
