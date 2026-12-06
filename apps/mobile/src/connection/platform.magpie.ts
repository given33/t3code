import {
  ClientCapabilities,
  Persistence,
  PlatformConnectionSource,
  ThreadTriageOutboxStore,
} from "@t3tools/client-runtime/platform";
import { TokenStore } from "@t3tools/client-runtime/authorization";
import {
  ConnectionBlockedError,
  CredentialStore,
  ProfileStore,
  PullRequestRoutingPermissions,
  makePullRequestRoutingPermissions,
  PrimaryConnectionRegistration,
  Connectivity,
  Wakeups,
} from "@t3tools/client-runtime/connection";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { authClientMetadata } from "../lib/authClientMetadata";
import { mobileThreadTriageOutboxStore } from "../state/thread-triage-outbox-storage";
import { requireMagpieSessionTransport } from "./magpieSession";

const blocked = () =>
  Effect.fail(
    new ConnectionBlockedError({
      reason: "unsupported",
      detail: "Connections are managed by the Magpie host.",
    }),
  );
const persistenceBlocked = () =>
  Effect.fail(
    new Persistence.ConnectionPersistenceError({
      operation: "set-connection-routes",
      message: "Native host routes cannot be changed by the client.",
    }),
  );
export const layer = Layer.unwrap(
  Effect.sync(() => {
    const transport = requireMagpieSessionTransport();
    return Layer.mergeAll(
      transport.capabilitiesLayer,
      Layer.succeed(Persistence.ConnectionTargetStore, {
        list: Effect.succeed([]),
        listDisabled: Effect.succeed([]),
      }),
      Layer.succeed(Persistence.ConnectionRegistrationStore, {
        register: persistenceBlocked,
        setRoutes: persistenceBlocked,
        remove: persistenceBlocked,
        setEnabled: persistenceBlocked,
      }),
      Layer.succeed(ProfileStore.ConnectionProfileStore, {
        get: Effect.fn("magpie.connection.get")(() => Effect.succeedNone),
        put: blocked,
        remove: blocked,
      }),
      Layer.succeed(CredentialStore.ConnectionCredentialStore, {
        get: Effect.fn("magpie.connection.get")(() => Effect.succeedNone),
        put: blocked,
        remove: blocked,
      }),
      Layer.succeed(TokenStore.RemoteDpopAccessTokenStore, {
        get: Effect.fn("magpie.connection.get")(() => Effect.succeedNone),
        put: blocked,
        remove: blocked,
      }),
      Layer.effect(
        PullRequestRoutingPermissions,
        makePullRequestRoutingPermissions({ read: Effect.succeed([]), write: blocked }),
      ),
      Layer.succeed(ThreadTriageOutboxStore, mobileThreadTriageOutboxStore),
      Layer.succeed(ClientCapabilities.ClientPresentation, { metadata: authClientMetadata() }),
      Layer.succeed(ClientCapabilities.SshEnvironmentGateway, {
        provision: blocked,
        prepare: blocked,
        disconnect: Effect.fn("magpie.ssh.disconnect")(() => Effect.void),
      }),
      Connectivity.layer({ status: Effect.succeed("online"), changes: Stream.empty }),
      Wakeups.layer({ changes: Stream.empty }),
      Layer.succeed(PlatformConnectionSource.PlatformConnectionSource, {
        registrations: Stream.succeed([
          new PrimaryConnectionRegistration({ target: transport.primaryTarget() }),
        ]),
      }),
    );
  }),
);
