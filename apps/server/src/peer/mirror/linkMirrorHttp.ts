import {
  PEER_LINK_MIRROR_CATALOG_ROUTE,
  PEER_LINK_MIRROR_PUSH_ROUTE,
  PEER_LINK_MIRROR_THREAD_ROUTE,
  PeerMirrorPushInput,
  PeerMirrorThreadInput,
  type PeerMirrorPushResult,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as SqlClient from "effect/sql/SqlClient";

import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as UnifiedMirrorStore from "./UnifiedMirrorStore.ts";

const respond = (body: unknown, status = 200) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });
const refuse = (status: number) => HttpServerResponse.empty({ status });
const decodePush = Schema.decodeUnknownEffect(PeerMirrorPushInput);
const decodeThread = Schema.decodeUnknownOption(PeerMirrorThreadInput);

const route = (method: "GET" | "POST", path: `/${string}`) =>
  HttpRouter.add(
    method,
    path,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const settings = yield* ServerSettings.ServerSettingsService;
      if (
        request.headers.origin !== undefined ||
        settings.managedPolicy?.limits?.linkedEnvironments === false
      )
        return refuse(403);
      const auth = yield* EnvironmentAuth.EnvironmentAuth;
      const client = yield* auth.authenticateMcpClient(request).pipe(Effect.option);
      if (Option.isNone(client)) return refuse(401);
      const session = client.value;
      if (session.peerLink !== true) return refuse(403);
      const store = yield* UnifiedMirrorStore.UnifiedMirrorStore;
      if (method === "POST") {
        const source = session.peerEnvironmentId;
        if (source === undefined) return refuse(403);
        const input = yield* request.json.pipe(Effect.flatMap(decodePush), Effect.option);
        if (Option.isNone(input)) return refuse(400);
        const { records } = input.value;
        if (records.some((record) => record.sourceEnvironmentId !== source)) return refuse(403);
        const sql = yield* SqlClient.SqlClient;
        const mirroredAt = DateTime.formatIso(yield* DateTime.now);
        const accepted = yield* sql.withTransaction(
          Effect.forEach(records, (record) =>
            store.upsertMirroredRecord({ ...record, mirroredAt }).pipe(
              Effect.as({
                sourceThreadId: record.sourceThreadId,
                acceptedSequence: record.sourceSequence,
              }),
            ),
          ),
        );
        const response = respond({ accepted } satisfies PeerMirrorPushResult);
        return session.linkExpiresAt === undefined
          ? response
          : HttpServerResponse.setHeader(
              response,
              McpInvocationContext.LINK_EXPIRES_AT_HEADER,
              DateTime.formatIso(session.linkExpiresAt),
            );
      }
      if (path === PEER_LINK_MIRROR_CATALOG_ROUTE)
        return respond({ threads: yield* store.listMirroredCatalog() });
      const params = new URLSearchParams(request.url.split("?", 2)[1]);
      const input = decodeThread({
        environmentId: params.get("environmentId"),
        threadId: params.get("threadId"),
      });
      if (Option.isNone(input)) return refuse(400);
      return respond({ thread: yield* store.getMirroredThread(input.value) });
    }).pipe(Effect.orElseSucceed(() => refuse(500))),
  );

export const layer = Layer.mergeAll(
  route("POST", PEER_LINK_MIRROR_PUSH_ROUTE),
  route("GET", PEER_LINK_MIRROR_CATALOG_ROUTE),
  route("GET", PEER_LINK_MIRROR_THREAD_ROUTE),
);
