import type { NavigationState } from "@react-navigation/native";
export function republishAppShortcuts(): void {}
export function recordAppShortcutNavigationState(_state: NavigationState): void {}
export function installAppShortcuts(_navigate: (href: string) => void): () => void {
  return () => undefined;
}
