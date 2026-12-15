import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Sqlite from "../../persistence/Sqlite.ts";
import { local, snapshot, threadId } from "./UnifiedMirror.testkit.ts";
import * as UnifiedMirrorStore from "./UnifiedMirrorStore.ts";

it.live(
  "rejects independent sequence and epoch regressions and reopens only the latest unacknowledged snapshot",
  () =>
    Effect.gen(function* () {
      const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const database = (yield* Path.Path).join(root, "mirror.sqlite");
      const target = EnvironmentId.make("environment-cloud");
      const latest = { ...snapshot(7), ownershipEpoch: 2 };
      const open = () =>
        UnifiedMirrorStore.layer.pipe(Layer.provide(Sqlite.layerFromPath(database)));
      yield* Effect.gen(function* () {
        const store = yield* UnifiedMirrorStore.UnifiedMirrorStore;
        yield* store.upsertMirroredRecord(latest);
        yield* store.upsertMirroredRecord({ ...snapshot(6), ownershipEpoch: 3 });
        yield* store.upsertMirroredRecord({ ...snapshot(8), ownershipEpoch: 1 });
        yield* store.upsertMirroredRecord({ ...latest, title: "duplicate" });
        yield* store.enqueueOutbox(target, snapshot(1));
        const [old] = yield* store.listDueOutbox();
        yield* store.enqueueOutbox(target, latest);
        yield* store.enqueueOutbox(target, snapshot(2));
        yield* store.ackOutbox(target, threadId, 1);
        yield* store.markOutboxRetry(old!, "late response");
      }).pipe(Effect.provide(open()), Effect.scoped);
      yield* Effect.gen(function* () {
        const store = yield* UnifiedMirrorStore.UnifiedMirrorStore;
        expect(
          yield* store.getMirroredThread({ environmentId: local.environmentId, threadId }),
        ).toEqual(latest);
        expect(yield* store.getMirroredByCanonicalId(latest.canonicalThreadId)).toEqual(latest);
        const catalog = yield* store.listMirroredCatalog();
        expect(catalog).toHaveLength(1);
        expect(catalog[0]).not.toHaveProperty("messages");
        const queued = yield* store.listDueOutbox();
        expect(queued).toEqual([{ targetEnvironmentId: target, record: latest, attempts: 0 }]);
        yield* store.markOutboxRetry(queued[0]!, "offline");
        expect(yield* store.listDueOutbox()).toEqual([]);
        expect(yield* store.listDueOutbox(target, true)).toMatchObject([{ attempts: 1 }]);
        yield* store.ackOutbox(target, threadId, 7);
        expect(yield* store.listDueOutbox(target, true)).toEqual([]);
      }).pipe(Effect.provide(open()), Effect.scoped);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
