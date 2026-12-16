import * as Digest from "effect/crypto/Digest";
import {
  type EnvironmentId,
  PEER_LINK_MIRROR_PUSH_ROUTE,
  PeerLinkError,
  PeerMirrorPushResult,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as OrchestrationEventStore from "../../persistence/OrchestrationEventStore.ts";
import { forkParked } from "../../serverActivation.ts";
import * as PeerLinks from "../PeerLinks.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import { metadataRevision, type Dependencies } from "../handoff/HandoffWorkspaceArchive.ts";
import { projectUnifiedMirror } from "./UnifiedMirrorProjector.ts";
import * as UnifiedMirrorStore from "./UnifiedMirrorStore.ts";

export class UnifiedMirrorService extends Context.Service<
  UnifiedMirrorService,
  {
    readonly captureThread: (threadId: ThreadId) => Effect.Effect<void, PeerLinkError>;
    readonly flushOutbox: (
      targetEnvironmentId?: EnvironmentId,
    ) => Effect.Effect<void, PeerLinkError>;
    readonly start_: () => Effect.Effect<void, never, Scope.Scope>;
  }
>()("t3/peer/mirror/UnifiedMirrorService") {}

const decodeAck = Schema.decodeUnknownEffect(PeerMirrorPushResult);
export const workspaceRevision = Effect.fn("UnifiedMirrorService.workspaceRevision")(
  function* (cwd: string) {
    const vcs = yield* VcsProcess.VcsProcess;
    const git = (...args: string[]) =>
      vcs.run({
        operation: "workspaceRevision",
        cwd,
        command: "git",
        args: ["--no-optional-locks", "-c", "core.fsmonitor=false", ...args],
        timeoutMs: 1200,
        maxOutputBytes: 256 * 1024,
      });
    const head = yield* git("rev-parse", "--verify", "HEAD").pipe(Effect.option);
    if (Option.isNone(head) || !head.value.stdout.trim()) return yield* metadataRevision(cwd);
    const status = yield* git("status", "--porcelain=v1", "-z", "--ignore-submodules=all");
    if (status.stdoutTruncated) return null;
    return yield* (yield* Digest.Digest).digestHex(
      Digest.sha256,
      Buffer.from(head.value.stdout + status.stdout),
    );
  },
  Effect.timeout("2 seconds"),
  Effect.orElseSucceed(() => null),
);

const make = Effect.gen(function* () {
  const workspaceServices = yield* Effect.context<Dependencies | VcsProcess.VcsProcess>();
  const store = yield* UnifiedMirrorStore.UnifiedMirrorStore;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const events = yield* OrchestrationEventStore.OrchestrationEventStore;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const links = yield* PeerLinks.PeerLinks;
  const http = yield* HttpClient.HttpClient;
  const sql = yield* SqlClient.SqlClient;
  const wake = yield* Queue.dropping<void>(1);
  const flushing = yield* Semaphore.make(1);

  const captureThread = Effect.fn("UnifiedMirrorService.captureThread")(
    function* (threadId: ThreadId) {
      if (links.disabled !== undefined) return;
      const targets = yield* store.listTargets();
      if (targets.length === 0) return;
      const self = yield* environment.getDescriptor;
      const { projection, sourceSequence, project } = yield* sql.withTransaction(
        Effect.gen(function* () {
          const projection = yield* projections.getThreadProjection(threadId);
          const project = yield* projects.get(projection.thread.projectId, {
            includeDeleted: true,
          });
          const sourceSequence = yield* events.latestAgentSequence(threadId);
          return { projection, project, sourceSequence };
        }),
      );
      if (Option.isNone(project)) return;
      const { projectId, title, workspaceRoot } = project.value;
      const record = projectUnifiedMirror(
        self,
        { id: projectId, title, workspaceRoot },
        projection,
        sourceSequence,
        DateTime.formatIso(yield* DateTime.now),
        yield* workspaceRevision(projection.thread.worktreePath ?? workspaceRoot).pipe(
          Effect.provideContext(workspaceServices),
        ),
      );
      yield* Effect.forEach(targets, (target) => store.enqueueOutbox(target, record), {
        discard: true,
      });
      yield* Queue.offer(wake, undefined);
    },
    Effect.mapError(
      (cause) =>
        new PeerLinkError({
          reason: "storage",
          message: "Could not capture the thread mirror.",
          cause,
        }),
    ),
  );

  const push = Effect.fn("UnifiedMirrorService.push")(
    function* (target: EnvironmentId, batch: ReadonlyArray<UnifiedMirrorStore.OutboxEntry>) {
      const resolved = yield* links.resolve(target);
      if (resolved.capabilities.linkUnifiedMirror !== true) return null;
      const request = HttpClientRequest.post(`${resolved.url}${PEER_LINK_MIRROR_PUSH_ROUTE}`).pipe(
        HttpClientRequest.setHeaders({ authorization: `Bearer ${resolved.token}` }),
        HttpClientRequest.bodyJsonUnsafe({ records: batch.map((entry) => entry.record) }),
      );
      const response = yield* http
        .execute(request)
        .pipe(Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }));
      if (response.status !== 200) return null;
      const result = yield* response.json.pipe(Effect.flatMap(decodeAck));
      const expiry = Option.flatMap(
        Option.fromNullishOr(response.headers[McpInvocationContext.LINK_EXPIRES_AT_HEADER]),
        DateTime.make,
      );
      if (Option.isSome(expiry)) yield* links.recordExpiry(target, expiry.value);
      return result;
    },
    Effect.timeout("30 seconds"),
    Effect.orElseSucceed(() => null),
  );

  const flushOutbox = Effect.fn("UnifiedMirrorService.flushOutbox")(function* (
    targetEnvironmentId?: EnvironmentId,
  ) {
    if (links.disabled !== undefined) return;
    const targets = yield* store.listTargets();
    yield* Effect.forEach(
      targets.filter((target) => !targetEnvironmentId || target === targetEnvironmentId),
      (target) =>
        Effect.gen(function* () {
          while (true) {
            const batch = yield* store.listDueOutbox(target, targetEnvironmentId !== undefined);
            if (batch.length === 0) return;
            const result = yield* push(target, batch);
            let retry = false;
            for (const entry of batch) {
              const { sourceThreadId, sourceSequence } = entry.record;
              if (
                result?.accepted.some(
                  (ack) =>
                    ack.sourceThreadId === sourceThreadId &&
                    ack.acceptedSequence === sourceSequence,
                )
              ) {
                yield* store.ackOutbox(target, sourceThreadId, sourceSequence);
              } else {
                retry = true;
                yield* store.markOutboxRetry(entry, "mirror_not_acknowledged");
              }
            }
            if (retry || batch.length < 16) return;
          }
        }),
      { concurrency: 2, discard: true },
    );
  }, flushing.withPermits(1));

  const start_ = Effect.fn("UnifiedMirrorService.start")(function* () {
    if (links.disabled !== undefined) return;
    yield* forkParked(
      Stream.fromQueue(wake).pipe(
        Stream.merge(Stream.tick("5 seconds")),
        Stream.runForEach(() => flushOutbox().pipe(Effect.ignore({ log: true }))),
      ),
    );
    yield* forkParked(
      Effect.gen(function* () {
        const afterSequence = yield* events.latestApplicationSequence;
        yield* events
          .streamProjectedApplicationEvents({
            afterSequence,
            project: (stored) => ({
              sequence: stored.sequence,
              threadId: "event" in stored ? stored.event.threadId : null,
            }),
          })
          .pipe(
            Stream.groupedWithin(256, "350 millis"),
            Stream.runForEach((batch) =>
              Effect.forEach(
                new Set(batch.flatMap((entry) => (entry.threadId ? [entry.threadId] : []))),
                (threadId) => captureThread(threadId).pipe(Effect.ignore({ log: true })),
                { discard: true },
              ),
            ),
          );
      }).pipe(
        Effect.retry({ schedule: Schedule.spaced("5 seconds"), times: 5 }),
        Effect.ignore({ log: true }),
      ),
    );
  });
  return UnifiedMirrorService.of({ captureThread, flushOutbox, start_ });
});

export const layer = Layer.effect(UnifiedMirrorService, make).pipe(Layer.provide(VcsProcess.layer));
