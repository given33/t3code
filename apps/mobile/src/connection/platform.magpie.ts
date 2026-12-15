import { ClientCapabilities } from "@t3tools/client-runtime/platform";
import { ConnectionBlockedError, Connectivity, Wakeups } from "@t3tools/client-runtime/connection";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { authClientMetadata } from "../lib/authClientMetadata";
import * as ConnectionStorage from "./storage";
import * as EnvironmentOwnedDataCleanup from "./environment-owned-data-cleanup";
import { magpieDeviceWakeupAdapter } from "./device-wakeups.magpie";
import { requireMagpieSessionTransport } from "./magpieSession";
import { magpieConnectionTargets, magpieWakeupStream } from "./magpieConnectionSource";
export * from "./magpieConnectionSource";

const blocked = () =>
  Effect.fail(
    new ConnectionBlockedError({
      reason: "unsupported",
      detail: "Connections are managed by the Magpie host.",
    }),
  );
export const layer = Layer.unwrap(
  Effect.sync(() => {
    const transport = requireMagpieSessionTransport();
    const storage = magpieConnectionTargets(
      transport.primaryTarget(),
      transport.directOnly,
      transport,
    ).pipe(Layer.provideMerge(ConnectionStorage.layer));
    return Layer.mergeAll(
      transport.capabilitiesLayer,
      storage,
      EnvironmentOwnedDataCleanup.layer,
      Layer.succeed(ClientCapabilities.ClientPresentation, { metadata: authClientMetadata() }),
      Layer.succeed(ClientCapabilities.SshEnvironmentGateway, {
        provision: blocked,
        prepare: blocked,
        disconnect: Effect.fn("magpie.ssh.disconnect")(() => Effect.void),
      }),
      Connectivity.layer({ status: Effect.succeed("online"), changes: Stream.empty }),
      Wakeups.layer({ changes: magpieWakeupStream(transport, magpieDeviceWakeupAdapter) }),
    );
  }),
);
