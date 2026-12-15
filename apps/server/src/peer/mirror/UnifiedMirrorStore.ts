import {
  EnvironmentId,
  PeerLinkError,
  type PeerMirrorThreadInput,
  type ThreadId,
  UnifiedMirrorCatalogEntry,
  UnifiedMirrorProjectRecord,
  UnifiedMirrorThreadRecord,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export interface OutboxEntry {
  readonly targetEnvironmentId: EnvironmentId;
  readonly record: UnifiedMirrorThreadRecord;
  readonly attempts: number;
}

type Stored<Result> = Effect.Effect<Result, PeerLinkError>;

export class UnifiedMirrorStore extends Context.Service<
  UnifiedMirrorStore,
  {
    readonly listTargets: () => Stored<ReadonlyArray<EnvironmentId>>;
    readonly upsertMirroredRecord: (record: UnifiedMirrorThreadRecord) => Stored<void>;
    readonly listMirroredCatalog: () => Stored<ReadonlyArray<UnifiedMirrorCatalogEntry>>;
    readonly getMirroredThread: (
      input: PeerMirrorThreadInput,
    ) => Stored<UnifiedMirrorThreadRecord | null>;
    readonly getMirroredByCanonicalId: (
      canonicalThreadId: string,
    ) => Stored<UnifiedMirrorThreadRecord | null>;
    readonly enqueueOutbox: (
      targetEnvironmentId: EnvironmentId,
      record: UnifiedMirrorThreadRecord,
    ) => Stored<void>;
    readonly listDueOutbox: (
      targetEnvironmentId?: EnvironmentId,
      includeDeferred?: boolean,
    ) => Stored<ReadonlyArray<OutboxEntry>>;
    readonly ackOutbox: (
      targetEnvironmentId: EnvironmentId,
      threadId: ThreadId,
      acceptedSequence: number,
    ) => Stored<void>;
    readonly markOutboxRetry: (entry: OutboxEntry, reason: string) => Stored<void>;
  }
>()("t3/peer/mirror/UnifiedMirrorStore") {}

const storageError = () =>
  new PeerLinkError({
    reason: "storage",
    message: "Could not read or write the workspace mirror.",
  });
const encodeRecord = Schema.encodeEffect(Schema.fromJsonString(UnifiedMirrorThreadRecord));
const decodeRecord = Schema.decodeUnknownEffect(Schema.fromJsonString(UnifiedMirrorThreadRecord));
const encodeCatalog = Schema.encodeEffect(Schema.fromJsonString(UnifiedMirrorCatalogEntry));
const encodeProject = Schema.encodeEffect(Schema.fromJsonString(UnifiedMirrorProjectRecord));
const decodeCatalog = Schema.decodeUnknownEffect(Schema.fromJsonString(UnifiedMirrorCatalogEntry));
const decodeFirst = (rows: ReadonlyArray<{ readonly record_json: string }>) =>
  rows[0] ? decodeRecord(rows[0].record_json) : Effect.succeed(null);

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const listTargets = Effect.fn("UnifiedMirrorStore.listTargets")(function* () {
    const rows = yield* sql<{
      environment_id: string;
    }>`SELECT environment_id FROM peer_environment_links
      WHERE mirror_bound = 1 AND fenced = 1 AND expires_at > ${DateTime.formatIso(yield* DateTime.now)}`;
    return rows.map((row) => EnvironmentId.make(row.environment_id));
  }, Effect.mapError(storageError));
  const upsertMirroredRecord = Effect.fn("UnifiedMirrorStore.upsertMirroredRecord")(function* (
    record: UnifiedMirrorThreadRecord,
  ) {
    const payload = yield* encodeRecord(record);
    const catalog = yield* encodeCatalog(record);
    yield* sql`INSERT INTO unified_mirror_threads (
      source_environment_id, source_thread_id, canonical_thread_id, owner_environment_id,
      ownership_epoch, source_sequence, project_json, title, status, catalog_json, record_json, updated_at, mirrored_at
    ) VALUES (
      ${record.sourceEnvironmentId}, ${record.sourceThreadId}, ${record.canonicalThreadId}, ${record.ownerEnvironmentId},
      ${record.ownershipEpoch}, ${record.sourceSequence}, ${yield* encodeProject(record.project)}, ${record.title}, ${record.status},
      ${catalog}, ${payload}, ${record.updatedAt}, ${record.mirroredAt}
    ) ON CONFLICT(source_environment_id, source_thread_id) DO UPDATE SET
      canonical_thread_id = excluded.canonical_thread_id, owner_environment_id = excluded.owner_environment_id,
      ownership_epoch = excluded.ownership_epoch, source_sequence = excluded.source_sequence,
      project_json = excluded.project_json, title = excluded.title, status = excluded.status,
      catalog_json = excluded.catalog_json, record_json = excluded.record_json,
      updated_at = excluded.updated_at, mirrored_at = excluded.mirrored_at
    WHERE excluded.ownership_epoch >= ownership_epoch AND excluded.source_sequence >= source_sequence
      AND (excluded.source_sequence > source_sequence OR excluded.ownership_epoch > ownership_epoch)`;
  }, Effect.mapError(storageError));

  const listMirroredCatalog = Effect.fn("UnifiedMirrorStore.listMirroredCatalog")(function* () {
    const rows = yield* sql<{
      catalog_json: string;
    }>`SELECT catalog_json FROM unified_mirror_threads
      ORDER BY updated_at DESC, source_environment_id, source_thread_id`;
    return yield* Effect.forEach(rows, (row) => decodeCatalog(row.catalog_json));
  }, Effect.mapError(storageError));

  const getMirroredThread = Effect.fn("UnifiedMirrorStore.getMirroredThread")(function* (
    input: PeerMirrorThreadInput,
  ) {
    return yield* sql<{ record_json: string }>`SELECT record_json FROM unified_mirror_threads
      WHERE source_environment_id = ${input.environmentId} AND source_thread_id = ${input.threadId}`.pipe(
      Effect.flatMap(decodeFirst),
    );
  }, Effect.mapError(storageError));

  const getMirroredByCanonicalId = Effect.fn("UnifiedMirrorStore.getMirroredByCanonicalId")(
    function* (canonicalThreadId: string) {
      return yield* sql<{ record_json: string }>`SELECT record_json FROM unified_mirror_threads
      WHERE canonical_thread_id = ${canonicalThreadId} ORDER BY ownership_epoch DESC, source_sequence DESC LIMIT 1`.pipe(
        Effect.flatMap(decodeFirst),
      );
    },
    Effect.mapError(storageError),
  );

  const enqueueOutbox = Effect.fn("UnifiedMirrorStore.enqueueOutbox")(function* (
    target: EnvironmentId,
    record: UnifiedMirrorThreadRecord,
  ) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const payload = yield* encodeRecord(record);
    yield* sql`INSERT INTO unified_mirror_outbox (
      target_environment_id, source_thread_id, canonical_thread_id, source_sequence, ownership_epoch,
      payload_json, next_retry_at, created_at, updated_at
    ) VALUES (${target}, ${record.sourceThreadId}, ${record.canonicalThreadId}, ${record.sourceSequence},
      ${record.ownershipEpoch}, ${payload}, ${now}, ${now}, ${now})
    ON CONFLICT(target_environment_id, source_thread_id) DO UPDATE SET
      canonical_thread_id = excluded.canonical_thread_id, source_sequence = excluded.source_sequence,
      ownership_epoch = excluded.ownership_epoch, payload_json = excluded.payload_json, updated_at = excluded.updated_at
    WHERE excluded.source_sequence >= source_sequence AND excluded.ownership_epoch >= ownership_epoch
      AND (excluded.source_sequence > source_sequence OR excluded.ownership_epoch > ownership_epoch)`;
  }, Effect.mapError(storageError));

  const listDueOutbox = Effect.fn("UnifiedMirrorStore.listDueOutbox")(function* (
    target?: EnvironmentId,
    includeDeferred = false,
  ) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const rows = yield* sql<{
      target_environment_id: string;
      payload_json: string;
      attempts: number;
    }>`
      SELECT target_environment_id, payload_json, attempts FROM unified_mirror_outbox
      WHERE (${target ?? null} IS NULL OR target_environment_id = ${target ?? null})
        AND (${includeDeferred ? 1 : 0} OR next_retry_at <= ${now})
      ORDER BY next_retry_at, created_at, source_thread_id LIMIT 16`;
    return yield* Effect.forEach(rows, (row) =>
      decodeRecord(row.payload_json).pipe(
        Effect.map((record) => ({
          targetEnvironmentId: EnvironmentId.make(row.target_environment_id),
          record,
          attempts: row.attempts,
        })),
      ),
    );
  }, Effect.mapError(storageError));

  const ackOutbox = Effect.fn("UnifiedMirrorStore.ackOutbox")(function* (
    target: EnvironmentId,
    threadId: ThreadId,
    acceptedSequence: number,
  ) {
    yield* sql`DELETE FROM unified_mirror_outbox WHERE target_environment_id = ${target}
      AND source_thread_id = ${threadId} AND source_sequence <= ${acceptedSequence}`;
  }, Effect.mapError(storageError));

  const markOutboxRetry = Effect.fn("UnifiedMirrorStore.markOutboxRetry")(function* (
    entry: OutboxEntry,
    reason: string,
  ) {
    const now = yield* DateTime.now;
    const seconds = Math.min(300, 2 ** Math.min(9, entry.attempts + 1));
    yield* sql`UPDATE unified_mirror_outbox SET attempts = attempts + 1,
      next_retry_at = ${DateTime.formatIso(DateTime.add(now, { seconds }))},
      last_error = ${reason.slice(0, 128)}, updated_at = ${DateTime.formatIso(now)}
      WHERE target_environment_id = ${entry.targetEnvironmentId} AND source_thread_id = ${entry.record.sourceThreadId}
        AND source_sequence = ${entry.record.sourceSequence} AND attempts = ${entry.attempts}`;
  }, Effect.mapError(storageError));

  return UnifiedMirrorStore.of({
    listTargets,
    upsertMirroredRecord,
    getMirroredThread,
    getMirroredByCanonicalId,
    listMirroredCatalog,
    enqueueOutbox,
    listDueOutbox,
    ackOutbox,
    markOutboxRetry,
  });
});

export const layer = Layer.effect(UnifiedMirrorStore, make);
