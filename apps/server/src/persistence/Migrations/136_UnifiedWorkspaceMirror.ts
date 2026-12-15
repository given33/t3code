import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE peer_environment_links ADD COLUMN mirror_bound INTEGER NOT NULL DEFAULT 0`;
  yield* sql`CREATE TABLE unified_mirror_threads (
    source_environment_id TEXT NOT NULL,
    source_thread_id TEXT NOT NULL,
    canonical_thread_id TEXT NOT NULL,
    owner_environment_id TEXT NOT NULL,
    ownership_epoch INTEGER NOT NULL,
    source_sequence INTEGER NOT NULL,
    project_json TEXT NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL,
    catalog_json TEXT NOT NULL,
    record_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    mirrored_at TEXT NOT NULL,
    PRIMARY KEY (source_environment_id, source_thread_id)
  )`;
  yield* sql`CREATE INDEX unified_mirror_canonical ON unified_mirror_threads(canonical_thread_id, ownership_epoch DESC)`;
  yield* sql`CREATE INDEX unified_mirror_owner ON unified_mirror_threads(owner_environment_id)`;
  yield* sql`CREATE INDEX unified_mirror_updated ON unified_mirror_threads(updated_at DESC)`;
  yield* sql`CREATE TABLE unified_mirror_outbox (
    target_environment_id TEXT NOT NULL,
    source_thread_id TEXT NOT NULL,
    canonical_thread_id TEXT NOT NULL,
    source_sequence INTEGER NOT NULL,
    ownership_epoch INTEGER NOT NULL,
    payload_json TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_retry_at TEXT NOT NULL,
    last_error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (target_environment_id, source_thread_id)
  )`;
  yield* sql`CREATE INDEX unified_mirror_due ON unified_mirror_outbox(next_retry_at, target_environment_id)`;
  yield* sql`CREATE TRIGGER unified_mirror_unlinked AFTER DELETE ON peer_environment_links BEGIN
    DELETE FROM unified_mirror_outbox WHERE target_environment_id = OLD.environment_id;
  END`;
});
