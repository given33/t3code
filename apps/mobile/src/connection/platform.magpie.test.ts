import { EnvironmentId } from "@t3tools/contracts";
import { PrimaryConnectionTarget } from "@t3tools/client-runtime/connection";
import { Persistence, PlatformConnectionSource } from "@t3tools/client-runtime/platform";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import { MobileSecureStorage } from "../persistence/mobile-secure-storage";
import { LEGACY_CONNECTIONS_KEY } from "./catalog-store";
import { layer } from "./platform.magpie";

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("expo-secure-store", () => ({}));
vi.mock("../lib/authClientMetadata", () => ({ authClientMetadata: () => ({ surface: "mobile" }) }));
vi.mock("./environment-owned-data-cleanup", async () => ({
  layer: (await import("effect/Layer")).empty,
}));
vi.mock("../state/thread-triage-outbox-storage", () => ({ mobileThreadTriageOutboxStore: {} }));
const host = vi.hoisted(() => ({ id: "desk", directOnly: false }));
vi.mock("./magpieSession", () => ({
  requireMagpieSessionTransport: () => ({
    directOnly: host.directOnly,
    primaryTarget: () =>
      new PrimaryConnectionTarget({
        environmentId: EnvironmentId.make(host.id),
        label: "Native",
        httpBaseUrl: "https://native.invalid",
        wsBaseUrl: "wss://native.invalid",
        nativeSession: { hostId: "pinned", generation: 1 },
      }),
    capabilitiesLayer: Layer.empty,
  }),
}));

it.effect(
  "restores official bearer targets and disabled flags without replacing or erasing the pinned host",
  () => {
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
    const values = new Map([[LEGACY_CONNECTIONS_KEY, JSON.stringify({ connections })]]);
    const storage = Layer.succeed(MobileSecureStorage, {
      getItem: (key) => Effect.sync(() => values.get(key) ?? null),
      setItem: (key, value) =>
        Effect.sync(() => {
          values.set(key, value);
        }),
      removeItem: (key) =>
        Effect.sync(() => {
          values.delete(key);
        }),
    });
    const read = Effect.gen(function* () {
      const source = yield* PlatformConnectionSource.PlatformConnectionSource;
      const [registrations] = yield* Stream.runCollect(source.registrations);
      const targets = yield* Persistence.ConnectionTargetStore;
      const saved = yield* Persistence.ConnectionRegistrationStore;
      yield* saved.setEnabled(EnvironmentId.make("desk"), false);
      yield* saved.setEnabled(EnvironmentId.make("other"), false);
      return {
        primary: registrations?.map((registration) => registration.target.environmentId),
        direct: (yield* targets.list).map((target) => [target._tag, target.environmentId]),
        disabled: yield* targets.listDisabled,
      };
    }).pipe(Effect.provide(layer.pipe(Layer.provide(storage))));
    return Effect.gen(function* () {
      expect(yield* read).toEqual({
        primary: ["desk"],
        direct: [
          ["BearerConnectionTarget", "cloud"],
          ["BearerConnectionTarget", "other"],
        ],
        disabled: ["other"],
      });
      host.id = "cloud";
      expect(yield* read).toEqual({
        primary: ["cloud"],
        direct: [
          ["BearerConnectionTarget", "desk"],
          ["BearerConnectionTarget", "other"],
        ],
        disabled: ["desk", "other"],
      });
      host.directOnly = true;
      const offline = yield* read;
      expect(offline.primary).toEqual([]);
      expect(offline.direct.map(([, id]) => id)).toEqual(["desk", "other"]);
    });
  },
);
