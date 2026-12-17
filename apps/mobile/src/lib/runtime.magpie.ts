import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { DpopProof, ManagedRelay } from "@t3tools/client-runtime/relay";
import * as Dpop from "../features/cloud/dpop";
import * as Persistence from "../persistence/layer";
import * as NativeWebSocket from "../native/nativeWebSocket";
import { requireMagpieSessionTransport } from "../connection/magpieSession";

const unavailable = () => Effect.die(new Error("Managed relay is unavailable in Magpie."));
const relay = Layer.succeed(ManagedRelay.ManagedRelayClient, {
  relayUrl: "https://relay.invalid",
  listEnvironments: unavailable,
  listDevices: unavailable,
  listHostRequests: unavailable,
  approveHostRequest: unavailable,
  rejectHostRequest: unavailable,
  createEnvironmentLinkChallenge: unavailable,
  linkEnvironment: unavailable,
  unlinkEnvironment: unavailable,
  getT3ChatLink: unavailable,
  createT3ChatLinkRequest: unavailable,
  unlinkT3Chat: unavailable,
  getEnvironmentStatus: unavailable,
  connectEnvironment: unavailable,
  registerDevice: unavailable,
  unregisterDevice: unavailable,
  registerLiveActivity: unavailable,
  getAgentActivitySnapshot: unavailable,
  resetTokenCache: Effect.void,
});
export const layer = Layer.unwrap(
  Effect.sync(() => {
    const transport = requireMagpieSessionTransport();
    return Layer.mergeAll(
      Persistence.layer,
      Dpop.layer,
      relay,
      DpopProof.layerSigner({
        keyStore: "expo-secure-store",
        loadOrCreateKey: Dpop.loadOrCreateProofKey(),
      }).pipe(Layer.provide(Dpop.layer)),
      transport.httpLayer,
      transport.socketLayer.pipe(Layer.provide(NativeWebSocket.layer)),
      transport.capabilitiesLayer,
    );
  }),
);
export let runtime = ManagedRuntime.make(layer);
export function replaceMagpieRuntime() {
  const previous = runtime;
  runtime = ManagedRuntime.make(layer);
  return previous.dispose();
}
