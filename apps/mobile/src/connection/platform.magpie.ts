import {
  ClientCapabilities,
  Persistence,
  PlatformConnectionSource,
} from "@t3tools/client-runtime/platform";
import {
  ConnectionBlockedError,
  PrimaryConnectionRegistration,
  Connectivity,
  Wakeups,
} from "@t3tools/client-runtime/connection";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { authClientMetadata } from "../lib/authClientMetadata";
import * as ConnectionStorage from "./storage";
import * as EnvironmentOwnedDataCleanup from "./environment-owned-data-cleanup";
import { requireMagpieSessionTransport } from "./magpieSession";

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
    const primary = transport.primaryTarget();
    const storage = Layer.effect(
      Persistence.ConnectionTargetStore,
      Effect.map(Persistence.ConnectionTargetStore, (store) => ({
        list: store.list.pipe(
          Effect.map((targets) =>
            targets.filter(
              (target) =>
                target._tag === "BearerConnectionTarget" &&
                target.environmentId !== primary.environmentId,
            ),
          ),
        ),
        listDisabled: store.listDisabled.pipe(
          Effect.map((ids) => ids.filter((id) => id !== primary.environmentId)),
        ),
        listRemoved: store.listRemoved.pipe(
          Effect.map((ids) => ids.filter((id) => id !== primary.environmentId)),
        ),
        listPinned: store.listPinned.pipe(
          Effect.map((ids) => ids.filter((id) => id !== primary.environmentId)),
        ),
      })),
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
      Wakeups.layer({ changes: Stream.empty }),
      Layer.succeed(PlatformConnectionSource.PlatformConnectionSource, {
        registrations: Stream.succeed(
          transport.directOnly ? [] : [new PrimaryConnectionRegistration({ target: primary })],
        ),
      }),
    );
  }),
);
