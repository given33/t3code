import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

export function useMagpieCanvasColor() {
  return useAppearancePreferences().themeAppearance === "dark" ? "#0A0A0A" : "#FFFFFF";
}
