import * as NodeFS from "node:fs";
import { EnvironmentId } from "@t3tools/contracts";
import { PrimaryConnectionTarget, Wakeups } from "@t3tools/client-runtime/connection";
import {
  Persistence,
  PlatformConnectionSource,
  setConnectionEnabledInCatalog,
} from "@t3tools/client-runtime/platform";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";
import type { NetworkState } from "expo-network";
import { NetworkStateType } from "expo-network/build/Network.types";
import { vi } from "vite-plus/test";
import { migrateLegacyConnectionCatalog } from "./migration";
import {
  magpieConnectionTargets,
  type MagpieDeviceWakeupAdapter,
  magpieWakeupStream,
} from "./magpieConnectionSource";

it.effect("publishes the authenticated primary to the original preview subscription", () =>
  Effect.gen(function* () {
    const primary = new PrimaryConnectionTarget({
      environmentId: EnvironmentId.make("desk"),
      label: "Live",
      httpBaseUrl: "https://desk.invalid/",
      wsBaseUrl: "wss://desk.invalid/ws",
      nativeSession: { hostId: "desk", generation: 2 },
    });
    const ready = Promise.withResolvers<() => void>();
    const unsubscribe = vi.fn();
    const transport = {
      directOnly: true,
      primaryTarget: () => primary,
      subscribeWakeups: (listener: () => void) => {
        ready.resolve(listener);
        return unsubscribe;
      },
    };
    const storage = Layer.succeed(Persistence.ConnectionTargetStore, {
      list: Effect.succeed([]),
      listDisabled: Effect.succeed([]),
      listRemoved: Effect.succeed([]),
      listPinned: Effect.succeed([]),
    });
    const fiber = yield* Effect.gen(function* () {
      const source = yield* PlatformConnectionSource.PlatformConnectionSource;
      return yield* source.registrations.pipe(Stream.take(2), Stream.runCollect);
    }).pipe(
      Effect.provide(
        magpieConnectionTargets(primary, true, transport).pipe(Layer.provide(storage)),
      ),
      Effect.forkChild,
    );
    const wake = yield* Effect.promise(() => ready.promise);
    transport.directOnly = false;
    wake();
    const registrations = yield* Fiber.join(fiber);
    expect(registrations).toMatchObject([[], [{ target: primary }]]);
    expect(unsubscribe).toHaveBeenCalledOnce();
  }),
);

it.effect("resets retry backoff on a native wakeup and releases the listener", () =>
  Effect.gen(function* () {
    let subscribed = false;
    const changes = magpieWakeupStream({
      subscribeWakeups(listener) {
        subscribed = true;
        listener();
        return () => {
          subscribed = false;
        };
      },
    });
    const reasons = yield* changes.pipe(Stream.take(1), Stream.runCollect);
    expect(reasons).toEqual(["network-changed"]);
    expect(reasons.every(Wakeups.resetsRetryBackoff)).toBe(true);
    expect(subscribed).toBe(false);
  }),
);

const quietHost = { subscribeWakeups: () => () => {} };

it.effect("wakes for short and long backgrounds even when the network listener fails", () =>
  Effect.gen(function* () {
    using now = vi.spyOn(Date, "now").mockReturnValue(0);
    const remove = vi.fn();
    const changes = magpieWakeupStream(quietHost, {
      currentAppState: () => "background",
      addAppStateListener(listener) {
        now.mockReturnValue(9_999);
        listener("active");
        listener("inactive");
        listener("active");
        listener("background");
        now.mockReturnValue(19_999);
        listener("background");
        listener("active");
        return { remove };
      },
      addNetworkStateListener() {
        throw new Error("Network monitor unavailable");
      },
      getNetworkState: async () => ({}),
    });
    const reasons = yield* changes.pipe(Stream.take(2), Stream.runCollect);
    expect(reasons).toEqual(["application-active-probe", "application-active-long"]);
    expect(remove).toHaveBeenCalledOnce();
  }),
);

it.effect("resets backoff for connectivity and path changes and ignores late network results", () =>
  Effect.gen(function* () {
    const wifi = { isConnected: true, type: NetworkStateType.WIFI };
    for (const { next, delayedRead } of [
      { next: { ...wifi, isConnected: false }, delayedRead: false },
      { next: { ...wifi, type: NetworkStateType.CELLULAR }, delayedRead: true },
    ]) {
      const initial = Promise.withResolvers<NetworkState>();
      const ready = Promise.withResolvers<(state: NetworkState) => void>();
      const remove = vi.fn();
      const device: MagpieDeviceWakeupAdapter = {
        currentAppState: () => "active",
        addAppStateListener() {
          throw new Error("AppState unavailable");
        },
        addNetworkStateListener(listener) {
          ready.resolve(listener);
          return { remove };
        },
        getNetworkState: () => initial.promise,
      };
      const fiber = yield* magpieWakeupStream(quietHost, device).pipe(
        Stream.take(1),
        Stream.runCollect,
        Effect.forkChild,
      );
      const notify = yield* Effect.promise(() => ready.promise);
      if (delayedRead) {
        notify(wifi);
      } else {
        initial.resolve(wifi);
        yield* Effect.promise(() => initial.promise);
      }
      notify(next);
      const reasons = yield* Fiber.join(fiber);
      expect(reasons).toEqual(["network-changed"]);
      expect(reasons.every(Wakeups.resetsRetryBackoff)).toBe(true);
      expect(remove).toHaveBeenCalledOnce();
      if (delayedRead) {
        initial.resolve(wifi);
        yield* Effect.promise(() => initial.promise);
      }
      const readConnected = vi.fn(() => true);
      notify({
        get isConnected() {
          return readConnected();
        },
      });
      expect(readConnected).not.toHaveBeenCalled();
    }
  }),
);

it("keeps Metro from enumerating native module getters through dynamic imports", () => {
  for (const file of ["platform.magpie.ts", "device-wakeups.magpie.ts"]) {
    const source = NodeFS.readFileSync(new URL(file, import.meta.url), "utf8");
    expect(source).not.toMatch(/\bimport\s*\(\s*["'`](?:react-native|expo-network)["'`]/);
    expect(source).not.toMatch(/\bimport\s*\(/);
  }
});

it.effect(
  "restores official bearer targets and disabled flags without replacing or erasing the pinned host",
  () =>
    Effect.gen(function* () {
      const connections = ["desk", "cloud", "other"].map((environmentId) => ({
        environmentId,
        environmentLabel: environmentId,
        pairingUrl: `https://${environmentId}.invalid/pair`,
        displayUrl: `https://${environmentId}.invalid`,
        httpBaseUrl: `https://${environmentId}.invalid`,
        wsBaseUrl: `wss://${environmentId}.invalid`,
        bearerToken: "fixture",
        authenticationMethod: "bearer",
      }));
      const migrated = yield* migrateLegacyConnectionCatalog(JSON.stringify({ connections }));
      const catalog = setConnectionEnabledInCatalog(
        setConnectionEnabledInCatalog(migrated, EnvironmentId.make("desk"), false),
        EnvironmentId.make("other"),
        false,
      );
      const storage = Layer.succeed(Persistence.ConnectionTargetStore, {
        list: Effect.succeed(catalog.targets),
        listDisabled: Effect.succeed(catalog.disabledEnvironmentIds),
        listRemoved: Effect.succeed(catalog.removedEnvironmentIds ?? []),
        listPinned: Effect.succeed(catalog.pinnedEnvironmentIds),
      });
      const read = (id: string, directOnly = false) => {
        const primary = new PrimaryConnectionTarget({
          environmentId: EnvironmentId.make(id),
          label: "Native",
          httpBaseUrl: "https://native.invalid",
          wsBaseUrl: "wss://native.invalid",
          nativeSession: { hostId: "pinned", generation: 1 },
        });
        return Effect.gen(function* () {
          const source = yield* PlatformConnectionSource.PlatformConnectionSource;
          const [registrations] = yield* Stream.runCollect(source.registrations);
          const targets = yield* Persistence.ConnectionTargetStore;
          return {
            primary: registrations?.map((registration) => registration.target.environmentId),
            direct: (yield* targets.list).map((target) => [target._tag, target.environmentId]),
            disabled: yield* targets.listDisabled,
          };
        }).pipe(
          Effect.provide(magpieConnectionTargets(primary, directOnly).pipe(Layer.provide(storage))),
        );
      };
      expect(yield* read("desk")).toEqual({
        primary: ["desk"],
        direct: [
          ["BearerConnectionTarget", "cloud"],
          ["BearerConnectionTarget", "other"],
        ],
        disabled: ["other"],
      });
      expect(yield* read("cloud")).toEqual({
        primary: ["cloud"],
        direct: [
          ["BearerConnectionTarget", "desk"],
          ["BearerConnectionTarget", "other"],
        ],
        disabled: ["desk", "other"],
      });
      const offline = yield* read("cloud", true);
      expect(offline.primary).toEqual([]);
      expect(offline.direct.map(([, id]) => id)).toEqual(["desk", "cloud", "other"]);
      expect(offline.disabled).toEqual(["desk", "other"]);
      expect((yield* read("desk", true)).disabled).toEqual(["desk", "other"]);
    }),
);
