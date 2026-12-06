export type {
  AppUpdateCheckState,
  AppUpdateClient,
  AppUpdateEnvironment,
  AppUpdateDeferral,
} from "./app-updates";
export function createAppUpdateDeferral() {
  return { pendingInstall: false, installInProgress: false };
}
export function isAppUpdateCheckAvailable(_client?: unknown): boolean {
  return false;
}
export function registerHiddenUpdateTap(_count: number) {
  return { nextCount: 0, shouldCheck: false };
}
export async function runAppUpdateCheck(
  ..._args: Parameters<typeof import("./app-updates").runAppUpdateCheck>
): Promise<void> {}
export function installAppUpdateChecks(
  ..._args: Parameters<typeof import("./app-updates").installAppUpdateChecks>
): () => void {
  return () => undefined;
}
