import { Persistence, PlatformConnectionSource } from "@t3tools/client-runtime/platform";
import {
  PrimaryConnectionRegistration,
  type PrimaryConnectionTarget,
  Wakeups,
} from "@t3tools/client-runtime/connection";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type { NetworkState } from "expo-network";
import type { AppStateStatus } from "react-native";
import { mobileApplicationActiveWakeup } from "./app-state-wakeups";
import type { MagpieNativeTransport } from "./magpieSession";
import type { RemovableSubscription } from "./network-state";

export function magpieConnectionTargets(
  primary: PrimaryConnectionTarget,
  directOnly: boolean,
  transport?: Pick<MagpieNativeTransport, "directOnly" | "subscribeWakeups" | "primaryTarget"> &
    Partial<Pick<MagpieNativeTransport, "pairedTargets">>,
) {
  const includeSaved = (id: string) =>
    ((transport?.directOnly ?? directOnly) || id !== primary.environmentId) &&
    !transport?.pairedTargets?.().some((target) => target.environmentId === id);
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
      registrations: transport
        ? Stream.callback<ReadonlyArray<PrimaryConnectionRegistration>>((queue) =>
            Effect.acquireRelease(
              Effect.sync(() => {
                const publish = () =>
                  Queue.offerUnsafe(
                    queue,
                    [
                      ...(transport.directOnly ? [] : [transport.primaryTarget()]),
                      ...(transport.pairedTargets?.() ?? []),
                    ].map((target) => new PrimaryConnectionRegistration({ target })),
                  );
                const unsubscribe = transport.subscribeWakeups(publish);
                publish();
                return unsubscribe;
              }),
              (unsubscribe) => Effect.sync(unsubscribe),
            ).pipe(Effect.asVoid),
          )
        : Stream.succeed(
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
