import { getMagpieOmniBridge } from "../../native/magpieBridge";
import { getMagpieSessionTransport } from "../../connection/magpieSession";
// Start off until the saved connection-traces preference loads.
let sending = false;
let changedSinceLoad = false;

export const connectionTracesEnabled = () => sending;
export function setConnectionTracesEnabled(enabled: boolean): void {
  changedSinceLoad = true;
  sending = enabled;
}

// Imported lazily so the persistence graph never runs ahead of the imports `index.ts` orders first.
void import("../../persistence/imperative")
  .then(({ loadPreferences }) =>
    getMagpieOmniBridge() !== null && !getMagpieSessionTransport()?.isActive()
      ? null
      : loadPreferences(),
  )
  .then((preferences) => {
    if (preferences !== null && !changedSinceLoad)
      sending = preferences.connectionTracesEnabled !== false;
  })
  .catch((error: unknown) => {
    console.warn("[tracing] could not read the connection traces setting", error);
  });
