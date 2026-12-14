import {
  ClientCapabilities,
  Persistence,
  PlatformConnectionSource,
} from "@t3tools/client-runtime/platform";
import {
  ConnectionBlockedError,
  PrimaryConnectionRegistration,
  type PrimaryConnectionTarget,
  Connectivity,
  Wakeups,
} from "@t3tools/client-runtime/connection";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { requireMagpieSessionTransport } from "./magpieSession";

const blocked = () =>
  Effect.fail(
    new ConnectionBlockedError({
      reason: "unsupported",
      detail: "Connections are managed by the Magpie host.",
    }),
  );
export function magpieConnectionTargets(primary: PrimaryConnectionTarget, directOnly: boolean) {
  const includeSaved = (id: string) => directOnly || id !== primary.environmentId;
  return Layer.merge(
    Layer.effect(
      Persistence.ConnectionTargetStore,
      Effect.map(Persistence.ConnectionTargetStore, (store) => ({
        list: store.list.pipe(
          Effect.map((targets) =>
            targets.filter(
              (target) =>
                target._tag === "BearerConnectionTarget" && includeSaved(target.environmentId),
            ),
          ),
        ),
        listDisabled: store.listDisabled.pipe(Effect.map((ids) => ids.filter(includeSaved))),
        listRemoved: store.listRemoved.pipe(Effect.map((ids) => ids.filter(includeSaved))),
        listPinned: store.listPinned.pipe(Effect.map((ids) => ids.filter(includeSaved))),
      })),
    ),
    Layer.succeed(PlatformConnectionSource.PlatformConnectionSource, {
      registrations: Stream.succeed(
        directOnly ? [] : [new PrimaryConnectionRegistration({ target: primary })],
      ),
    }),
  );
}

export const layer = Layer.unwrap(
  Effect.promise(async () => {
    const transport = requireMagpieSessionTransport();
    const [{ authClientMetadata }, ConnectionStorage, EnvironmentOwnedDataCleanup] =
      await Promise.all([
        import("../lib/authClientMetadata"),
        import("./storage"),
        import("./environment-owned-data-cleanup"),
      ]);
    const storage = magpieConnectionTargets(transport.primaryTarget(), transport.directOnly).pipe(
      Layer.provideMerge(ConnectionStorage.layer),
    );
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
    );
  }),
);
