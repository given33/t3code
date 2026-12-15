import { EnvironmentId } from "@t3tools/contracts";
import { PrimaryConnectionTarget, Wakeups } from "@t3tools/client-runtime/connection";
import {
  Persistence,
  PlatformConnectionSource,
  setConnectionEnabledInCatalog,
} from "@t3tools/client-runtime/platform";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";
import { migrateLegacyConnectionCatalog } from "./migration";
import { magpieConnectionTargets, magpieWakeupStream } from "./platform.magpie";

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
