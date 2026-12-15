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
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type { NetworkState } from "expo-network";
import { mobileApplicationActiveWakeup } from "./app-state-wakeups";
import { type MagpieNativeTransport, requireMagpieSessionTransport } from "./magpieSession";
import type { RemovableSubscription } from "./network-state";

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

function deviceWakeups(
  subscribe: (emit: (reason: Wakeups.ConnectionWakeup) => void) => Promise<RemovableSubscription>,
) {
  return Stream.callback<Wakeups.ConnectionWakeup, void>((queue) =>
    Effect.acquireRelease(
      Effect.tryPromise({
        try: () => subscribe((reason) => Queue.offerUnsafe(queue, reason)),
        catch: () => undefined,
      }),
      (subscription) => Effect.sync(() => subscription.remove()),
    ).pipe(Effect.asVoid),
  ).pipe(Stream.catch(() => Stream.empty));
}

export function magpieWakeupStream(transport: Pick<MagpieNativeTransport, "subscribeWakeups">) {
  return Stream.mergeAll(
    [
      Stream.callback<"network-changed">((queue) =>
        Effect.acquireRelease(
          Effect.sync(() =>
            transport.subscribeWakeups(() => Queue.offerUnsafe(queue, "network-changed")),
          ),
          (unsubscribe) => Effect.sync(unsubscribe),
        ).pipe(Effect.asVoid),
      ),
      deviceWakeups(async (emit) => {
        const { AppState } = await import("react-native");
        let backgroundedAtMs = AppState.currentState === "background" ? Date.now() : null;
        return AppState.addEventListener("change", (state) => {
          if (state === "background") {
            backgroundedAtMs ??= Date.now();
          } else if (state === "active") {
            const reason = mobileApplicationActiveWakeup(backgroundedAtMs, Date.now());
            backgroundedAtMs = null;
            if (reason !== null) emit(reason);
          }
        });
      }),
      deviceWakeups(async (emit) => {
        const network = await import("expo-network");
        let previous: NetworkState | undefined;
        const subscription = network.addNetworkStateListener((state) => {
          if (
            previous &&
            (previous.isConnected !== state.isConnected || previous.type !== state.type)
          ) {
            emit("network-changed");
          }
          previous = state;
        });
        void network
          .getNetworkStateAsync()
          .then((state) => {
            previous ??= state;
          })
          .catch(() => undefined);
        return subscription;
      }),
    ],
    { concurrency: "unbounded" },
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
      Wakeups.layer({ changes: magpieWakeupStream(transport) }),
    );
  }),
);
