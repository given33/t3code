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
import type { AppStateStatus } from "react-native";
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

export interface MagpieDeviceWakeupAdapter {
  readonly currentAppState: () => string | null | undefined;
  readonly addAppStateListener: (
    listener: (state: AppStateStatus) => void,
  ) => RemovableSubscription;
  readonly getNetworkState: () => Promise<NetworkState>;
  readonly addNetworkStateListener: (
    listener: (state: NetworkState) => void,
  ) => RemovableSubscription;
}

function deviceWakeups(
  subscribe: (emit: (reason: Wakeups.ConnectionWakeup) => void) => RemovableSubscription,
) {
  return Stream.callback<Wakeups.ConnectionWakeup, void>((queue) =>
    Effect.acquireRelease(
      Effect.try({
        try: () => subscribe((reason) => Queue.offerUnsafe(queue, reason)),
        catch: () => undefined,
      }),
      (subscription) => Effect.sync(() => subscription.remove()),
    ).pipe(Effect.asVoid),
  ).pipe(Stream.catch(() => Stream.empty));
}

export function magpieWakeupStream(
  transport: Pick<MagpieNativeTransport, "subscribeWakeups">,
  device?: MagpieDeviceWakeupAdapter,
) {
  const nativeWakeups = Stream.callback<"network-changed">((queue) =>
    Effect.acquireRelease(
      Effect.sync(() =>
        transport.subscribeWakeups(() => Queue.offerUnsafe(queue, "network-changed")),
      ),
      (unsubscribe) => Effect.sync(unsubscribe),
    ).pipe(Effect.asVoid),
  );
  if (!device) return nativeWakeups;

  return Stream.mergeAll(
    [
      nativeWakeups,
      deviceWakeups((emit) => {
        let backgroundedAtMs = device.currentAppState() === "background" ? Date.now() : null;
        return device.addAppStateListener((state) => {
          if (state === "background") {
            backgroundedAtMs ??= Date.now();
          } else if (state === "active") {
            const reason = mobileApplicationActiveWakeup(backgroundedAtMs, Date.now());
            backgroundedAtMs = null;
            if (reason !== null) emit(reason);
          }
        });
      }),
      deviceWakeups((emit) => {
        let active = true;
        let previous: NetworkState | undefined;
        const subscription = device.addNetworkStateListener((state) => {
          if (!active) return;
          if (
            previous &&
            (previous.isConnected !== state.isConnected || previous.type !== state.type)
          ) {
            emit("network-changed");
          }
          previous = state;
        });
        const seed = async () => {
          const state = await device.getNetworkState();
          if (active) previous ??= state;
        };
        void seed().catch(() => undefined);
        return {
          remove() {
            active = false;
            subscription.remove();
          },
        };
      }),
    ],
    { concurrency: "unbounded" },
  );
}

export const layer = Layer.unwrap(
  Effect.promise(async () => {
    const transport = requireMagpieSessionTransport();
    const [{ authClientMetadata }, ConnectionStorage, EnvironmentOwnedDataCleanup, DeviceWakeups] =
      await Promise.all([
        import("../lib/authClientMetadata"),
        import("./storage"),
        import("./environment-owned-data-cleanup"),
        import("./device-wakeups.magpie"),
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
      Wakeups.layer({
        changes: magpieWakeupStream(transport, DeviceWakeups.magpieDeviceWakeupAdapter),
      }),
    );
  }),
);
