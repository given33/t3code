import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  EventId,
  MessageId,
  type OrchestrationV2DomainEvent,
  PEER_LINK_MIRROR_CATALOG_ROUTE,
  PEER_LINK_MIRROR_PUSH_ROUTE,
  PEER_LINK_MIRROR_THREAD_ROUTE,
  PeerMirrorCatalogResult,
  PeerMirrorThreadResult,
  TurnItemId,
  type UnifiedMirrorThreadRecord,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as OrchestrationEventStore from "../../persistence/OrchestrationEventStore.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as PeerLinks from "../PeerLinks.ts";
import { descriptorOf, layerLinkingEnvironment, linkTo, servePeer } from "../PeerLinks.testkit.ts";
import * as LinkMirrorHttp from "./linkMirrorHttp.ts";
import {
  command,
  local,
  now,
  project,
  projection,
  snapshot,
  threadId,
} from "./UnifiedMirror.testkit.ts";
import * as UnifiedMirrorService from "./UnifiedMirrorService.ts";
import * as UnifiedMirrorStore from "./UnifiedMirrorStore.ts";

const laptop = descriptorOf(local.environmentId, local.label, { linkUnifiedMirror: true });
const cloud = descriptorOf("environment-cloud", "Cloud", { linkUnifiedMirror: true });
const services = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, FetchHttpClient.layer);
const destinations = Layer.mergeAll(
  OrchestrationEventStore.layer,
  UnifiedMirrorStore.layer,
  ProjectStore.layer,
  ProjectionStore.layer,
);

const serve = Effect.fn("MirrorTest.serve")(function* (
  descriptor: typeof cloud,
  context: Context.Context<SqlClient.SqlClient | UnifiedMirrorStore.UnifiedMirrorStore>,
) {
  const server = yield* Layer.build(Layer.fresh(NodeHttpServer.layerTest));
  return yield* servePeer(descriptor, Layer.empty, LinkMirrorHttp.layer).pipe(
    Effect.provideContext(server),
    Effect.provideContext(context),
  );
});

const serveCloud = Effect.gen(function* () {
  const context = yield* Layer.build(
    destinations.pipe(Layer.provideMerge(Sqlite.layerMemory), Layer.fresh),
  );
  const peer = yield* serve(cloud, context);
  const events = Context.get(context, OrchestrationEventStore.OrchestrationEventStore);
  return { ...peer, store: Context.get(context, UnifiedMirrorStore.UnifiedMirrorStore), events };
});

const makeLocal = Effect.gen(function* () {
  const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const database = (yield* Path.Path).join(root, "local.sqlite");
  const secrets = yield* Layer.build(
    ServerSecretStore.layer.pipe(
      Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "mirror-local-" })),
    ),
  );
  return Effect.gen(function* () {
    const linking = yield* Layer.build(
      layerLinkingEnvironment(
        laptop,
        Layer.succeedContext(secrets),
        Sqlite.layerFromPath(database).pipe(Layer.provide(NodeServices.layer)),
      ),
    );
    const answers = yield* Queue.unbounded<number>();
    const context = yield* Layer.build(
      UnifiedMirrorService.layer.pipe(
        Layer.provideMerge(destinations),
        Layer.provideMerge(Layer.succeedContext(linking)),
        Layer.provide(
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.tap(yield* HttpClient.HttpClient, (response) =>
              Queue.offer(answers, response.status),
            ),
          ),
        ),
      ),
    );
    const server = yield* serve(laptop, context);
    const links = Context.get(context, PeerLinks.PeerLinks);
    const mirror = Context.get(context, UnifiedMirrorService.UnifiedMirrorService);
    const store = Context.get(context, UnifiedMirrorStore.UnifiedMirrorStore);
    const events = Context.get(context, OrchestrationEventStore.OrchestrationEventStore);
    const projects = Context.get(context, ProjectStore.ProjectStoreV2);
    const projections = Context.get(context, ProjectionStore.ProjectionStoreV2);
    const sql = Context.get(context, SqlClient.SqlClient);
    const append = Effect.fn("MirrorTest.append")(function* (
      changes: ReadonlyArray<OrchestrationV2DomainEvent>,
    ) {
      const stored = yield* sql.withTransaction(
        Effect.gen(function* () {
          const stored = yield* events.appendAgentEvents({ events: changes });
          yield* Effect.forEach(changes, (event) => projections.apply(event));
          return stored;
        }),
      );
      yield* events.publishCommitted(stored);
    });
    const seed = Effect.gen(function* () {
      const timestamp = DateTime.formatIso(now);
      const created = yield* events.appendProjectEvent({
        eventId: EventId.make("event:project"),
        type: "project.created",
        aggregateKind: "project",
        aggregateId: project.id,
        occurredAt: timestamp,
        commandId: null,
        causationEventId: null,
        correlationId: null,
        metadata: {},
        payload: {
          projectId: project.id,
          workspaceRoot: project.workspaceRoot,
          title: project.title,
          scripts: [],
          defaultModelSelection: null,
          createdAt: timestamp,
          updatedAt: timestamp,
        },
      });
      yield* projects.apply(created);
      yield* append([
        {
          id: EventId.make("event:thread"),
          type: "thread.created",
          threadId,
          occurredAt: now,
          payload: projection.thread,
        },
        ...projection.messages.map((payload) => ({
          id: EventId.make(`event:${payload.id}`),
          type: "message.updated" as const,
          threadId,
          occurredAt: now,
          payload,
        })),
        ...projection.turnItems.map((payload) => ({
          id: EventId.make(`event:${payload.id}`),
          type: "turn-item.updated" as const,
          threadId,
          occurredAt: now,
          payload,
        })),
        ...projection.runtimeRequests.map((payload) => ({
          id: EventId.make(`event:${payload.id}`),
          type: "runtime-request.updated" as const,
          threadId,
          occurredAt: now,
          payload,
        })),
      ]);
    });
    return { server, links, mirror, store, seed, append, answers, projections, events };
  });
});

const read = Effect.fn("MirrorTest.read")(function* (url: string, token: string) {
  const client = yield* HttpClient.HttpClient;
  const response = yield* client.execute(
    HttpClientRequest.get(url).pipe(
      HttpClientRequest.setHeader("authorization", `Bearer ${token}`),
    ),
  );
  expect(response.status).toBe(200);
  return yield* response.json;
});

it.live(
  "A: reads the complete live mirror from Cloud after closing Local without starting a run",
  () =>
    Effect.gen(function* () {
      const peer = yield* serveCloud;
      const open = yield* makeLocal;
      const token = yield* Effect.scoped(
        Effect.gen(function* () {
          const source = yield* open;
          yield* linkTo(source.links, peer);
          const resolved = yield* source.links.resolve(cloud.environmentId);
          yield* source.mirror.start_();
          yield* source.seed;
          expect(yield* Queue.take(source.answers)).toBe(200);
          yield* source.mirror.flushOutbox();
          expect(yield* source.store.listDueOutbox(cloud.environmentId, true)).toEqual([]);
          return resolved.token;
        }),
      );
      const catalog = yield* read(peer.url + PEER_LINK_MIRROR_CATALOG_ROUTE, token).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(PeerMirrorCatalogResult)),
      );
      expect(catalog.threads).toMatchObject([
        { ownerEnvironmentId: local.environmentId, project, title: projection.thread.title },
      ]);
      const query = new URLSearchParams({ environmentId: local.environmentId, threadId });
      const { thread } = yield* read(
        `${peer.url}${PEER_LINK_MIRROR_THREAD_ROUTE}?${query}`,
        token,
      ).pipe(Effect.flatMap(Schema.decodeUnknownEffect(PeerMirrorThreadResult)));
      expect(thread).toMatchObject({
        ownerEnvironmentId: local.environmentId,
        ownershipEpoch: 0,
        messages: [
          { text: "Check my change", attachments: [{ name: "notes.txt", sizeBytes: 42 }] },
        ],
        executionState: {
          activeCommandStatus: "completed",
          modifiedFiles: ["src/main.ts"],
          pendingApprovals: [{ summary: "Allow tests?" }],
          pendingUserInputs: [{ summary: "Which branch?" }],
        },
      });
      expect(thread?.turnItems).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ input: "vp test", output: "tests passed" }),
          expect.objectContaining({ toolName: "review", output: '{"ok":true}' }),
          expect.objectContaining({
            fileName: "src/main.ts",
            output: "+export const ready = true;",
          }),
        ]),
      );
      expect(yield* peer.events.latestAgentSequence()).toBe(0);
    }).pipe(Effect.scoped, Effect.provide(services)),
);

it.live("B: coalesces offline changes, reopens Local SQLite, then delivers once on reconnect", () =>
  Effect.gen(function* () {
    const peer = yield* serveCloud;
    const open = yield* makeLocal;
    const queued = yield* Effect.scoped(
      Effect.gen(function* () {
        const source = yield* open;
        yield* linkTo(source.links, peer);
        yield* Ref.set(peer.asleep, true);
        yield* source.seed;
        yield* source.mirror.captureThread(threadId);
        yield* source.mirror.flushOutbox();
        yield* source.append([
          {
            id: EventId.make("event:offline-message"),
            type: "message.updated",
            threadId,
            occurredAt: now,
            payload: {
              ...projection.messages[0]!,
              id: MessageId.make("message:offline"),
              text: "Continue offline",
            },
          },
          {
            id: EventId.make("event:offline-tool"),
            type: "turn-item.updated",
            threadId,
            occurredAt: now,
            payload: {
              ...command,
              type: "command_execution",
              ordinal: 6,
              id: TurnItemId.make("item:offline"),
              input: "check",
              output: "in progress",
              status: "running",
              completedAt: null,
            },
          },
        ]);
        yield* source.mirror.captureThread(threadId);
        const rows = yield* source.store.listDueOutbox(cloud.environmentId, true);
        expect(rows).toMatchObject([
          {
            attempts: 1,
            record: { sourceSequence: yield* source.events.latestAgentSequence(threadId) },
          },
        ]);
        expect(rows[0]?.record.messages).toHaveLength(2);
        expect(rows[0]?.record.turnItems).toHaveLength(6);
        expect(rows[0]?.record.executionState.completedSteps).toContainEqual({
          title: "check",
          status: "in_progress",
        });
        return rows;
      }),
    );
    expect(yield* peer.store.listMirroredCatalog()).toEqual([]);
    const reopened = yield* open;
    expect(yield* reopened.store.listDueOutbox(cloud.environmentId, true)).toEqual(queued);
    yield* Ref.set(peer.asleep, false);
    yield* reopened.mirror.flushOutbox(cloud.environmentId);
    yield* reopened.mirror.flushOutbox(cloud.environmentId);
    expect(yield* reopened.store.listDueOutbox(cloud.environmentId, true)).toEqual([]);
    const received = yield* peer.store.getMirroredThread({
      environmentId: local.environmentId,
      threadId,
    });
    expect(received).toEqual({ ...queued[0]!.record, mirroredAt: received?.mirroredAt });
    expect(yield* peer.store.listMirroredCatalog()).toHaveLength(1);
    expect(yield* peer.events.latestAgentSequence()).toBe(0);
  }).pipe(Effect.scoped, Effect.provide(services)),
);

it.live(
  "C: rejects mixed sources atomically, unbound legacy peers, invalid and revoked bearers",
  () =>
    Effect.gen(function* () {
      const peer = yield* serveCloud;
      const source = yield* yield* makeLocal;
      const client = yield* HttpClient.HttpClient;
      const send = (token: string, records: readonly UnifiedMirrorThreadRecord[]) =>
        client
          .execute(
            HttpClientRequest.post(peer.url + PEER_LINK_MIRROR_PUSH_ROUTE).pipe(
              HttpClientRequest.setHeader("authorization", `Bearer ${token}`),
              HttpClientRequest.bodyJsonUnsafe({ records }),
            ),
          )
          .pipe(Effect.map((response) => response.status));
      const record = snapshot(1);
      yield* linkTo(source.links, peer);
      const linked = yield* source.links.resolve(cloud.environmentId);
      expect(
        yield* send(linked.token, [
          record,
          { ...record, sourceEnvironmentId: EnvironmentId.make("other") },
        ]),
      ).toBe(403);
      expect(yield* send("invalid", [record])).toBe(401);
      const [session] = yield* peer.linkedSessions;
      expect(yield* peer.auth.revokeSession(session!.sessionId)).toBe(true);
      expect(yield* send(linked.token, [record])).toBe(401);
      yield* Ref.set(peer.descriptor, descriptorOf(cloud.environmentId, cloud.label));
      yield* linkTo(source.links, peer);
      const legacy = yield* source.links.resolve(cloud.environmentId);
      expect(yield* send(legacy.token, [record])).toBe(403);
      expect(yield* source.store.listTargets()).toEqual([]);
      expect(yield* peer.store.listMirroredCatalog()).toEqual([]);
      expect(yield* peer.events.latestAgentSequence()).toBe(0);
    }).pipe(Effect.scoped, Effect.provide(services)),
);
