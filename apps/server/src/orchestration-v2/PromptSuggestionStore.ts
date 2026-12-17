import {
  EnvironmentId,
  RunId,
  ThreadId,
  isDelegatedAppThread,
  type OrchestrationV2PromptSuggestion,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { latestExecutedRun } from "@t3tools/shared/orchestrationV2ThreadError";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as EventSink from "./EventSink.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

const capacity = 256;
const lifetime = 24 * 60 * 60 * 1000;
const Entry = Schema.Struct({
  threadId: ThreadId,
  runId: RunId,
  text: Schema.NonEmptyString.check(Schema.isMaxLength(1024)),
  savedAt: Schema.Finite,
});
type Entry = typeof Entry.Type;
const Snapshot = Schema.fromJsonString(
  Schema.Struct({
    environmentId: EnvironmentId,
    entries: Schema.Array(Entry).check(Schema.isMaxLength(capacity)),
  }),
);
const encodeSnapshot = Schema.encodeEffect(Snapshot);
const fresh = (entry: Entry, now: number) => entry.savedAt <= now && now - entry.savedAt < lifetime;

export const make = Effect.gen(function* () {
  const projection = yield* ProjectionStore.ProjectionStoreV2;
  const events = yield* EventSink.EventSinkV2;
  const fs = yield* FileSystem.FileSystem;
  const settings = Option.getOrUndefined(
    yield* Effect.serviceOption(ServerSettings.ServerSettingsService),
  );
  const config = Option.getOrUndefined(yield* Effect.serviceOption(ServerConfig.ServerConfig));
  const identity = Option.getOrUndefined(
    yield* Effect.serviceOption(ServerEnvironment.ServerEnvironmentIdentity),
  );
  const path = Option.getOrUndefined(yield* Effect.serviceOption(Path.Path));
  const environmentId = identity && (yield* identity.getEnvironmentId);
  const filePath = config && path && path.join(config.stateDir, "prompt-suggestions-v1.json");
  const enabled = settings
    ? settings.getSettings.pipe(
        Effect.map((value) => value.promptSuggestionsEnabled),
        Effect.orElseSucceed(() => false),
      )
    : Effect.succeed(false);
  const restored = new Map<ThreadId, Entry>();
  let compact = false;
  if (environmentId && filePath) {
    const snapshot = yield* fs.readFileString(filePath).pipe(
      Effect.flatMap(Schema.decodeEffect(Snapshot)),
      Effect.catchIf(
        (error) => error._tag === "PlatformError" && error.reason._tag === "NotFound",
        () => Effect.undefined,
      ),
      Effect.catch(() =>
        Effect.logWarning("Unable to read the prompt suggestion cache.").pipe(Effect.as(undefined)),
      ),
    );
    const now = yield* Clock.currentTimeMillis;
    if (snapshot?.environmentId === environmentId) {
      if (yield* enabled) {
        for (const entry of snapshot.entries)
          if (fresh(entry, now)) restored.set(entry.threadId, entry);
      }
      compact = snapshot.entries.length !== restored.size;
    }
  }
  const entries = yield* SubscriptionRef.make<ReadonlyMap<ThreadId, Entry>>(restored);
  const save = (next: ReadonlyMap<ThreadId, Entry>) => {
    if (!environmentId || !filePath || !path) return Effect.void;
    return encodeSnapshot({ environmentId, entries: [...next.values()] }).pipe(
      Effect.flatMap((contents) => writeFileStringAtomically({ filePath, contents })),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.catch(() => Effect.logWarning("Unable to update the prompt suggestion cache.")),
    );
  };
  if (compact) yield* save(restored);
  const currentRun = Effect.fn("PromptSuggestionStore.currentRun")(
    function* (threadId: ThreadId) {
      const { thread, runs } = yield* projection.getThreadRecords(threadId, ["runs"], {
        runStatuses: ["queued"],
        includeLatestExecutedRun: true,
      });
      if (
        thread.deletedAt ||
        thread.archivedAt ||
        isDelegatedAppThread(thread) ||
        runs.some((run) => run.status === "queued")
      )
        return null;
      const run = latestExecutedRun(runs);
      if (
        !run ||
        run.delegatedTaskId ||
        (thread.activeProviderThreadId && run.providerThreadId !== thread.activeProviderThreadId)
      )
        return null;
      return run;
    },
    Effect.orElseSucceed(() => null),
  );
  const update = (threadId?: ThreadId, suggestion?: NonNullable<OrchestrationV2PromptSuggestion>) =>
    SubscriptionRef.updateEffect(
      entries,
      Effect.fn("PromptSuggestionStore.update")(function* (current) {
        const now = yield* Clock.currentTimeMillis;
        const next = new Map(current);
        for (const [key, entry] of next) if (!fresh(entry, now)) next.delete(key);
        if (!(yield* enabled)) next.clear();
        else if (threadId) {
          const run = yield* currentRun(threadId);
          if (suggestion && suggestion.runId !== run?.id) return current;
          const previous = next.get(threadId);
          const entry = suggestion
            ? { threadId, runId: suggestion.runId, text: suggestion.text, savedAt: now }
            : previous;
          next.delete(threadId);
          if (entry && entry.runId === run?.id && run.status === "completed") {
            if (previous === entry && next.size + 1 === current.size) return current;
            next.set(threadId, entry);
          }
        }
        while (next.size > capacity) next.delete(next.keys().next().value!);
        if (next.size === current.size && !suggestion) return current;
        yield* save(next);
        return next;
      }),
    );

  if (settings) {
    const afterSequence = yield* events.latestSequence().pipe(Effect.option);
    if (Option.isSome(afterSequence)) {
      for (const eventType of [
        "run.updated",
        "thread.deleted",
        "thread.archived",
        "thread.provider-switched",
      ] as const) {
        yield* events.stream({ afterSequence: afterSequence.value, eventType }).pipe(
          Stream.runForEach(({ event }) =>
            Effect.gen(function* () {
              if ((yield* SubscriptionRef.get(entries)).has(event.threadId))
                yield* update(event.threadId);
            }),
          ),
          Effect.catch(() => Effect.logWarning("Prompt suggestion invalidation stopped.")),
          Effect.forkScoped,
        );
      }
    }
    yield* settings.streamChanges.pipe(
      Stream.runForEach((value) =>
        value.promptSuggestionsEnabled
          ? Effect.void
          : SubscriptionRef.updateEffect(entries, (current) => {
              if (current.size === 0) return Effect.succeed(current);
              const empty = new Map<ThreadId, Entry>();
              return save(empty).pipe(Effect.as(empty));
            }),
      ),
      Effect.forkScoped,
    );
    yield* Effect.forever(Effect.sleep("1 minute").pipe(Effect.andThen(update()))).pipe(
      Effect.forkScoped,
    );
  }

  return {
    publish: Effect.fn("PromptSuggestionStore.publish")(
      function* (threadId: ThreadId, suggestion: NonNullable<OrchestrationV2PromptSuggestion>) {
        if (!suggestion.text.trim() || suggestion.text.length > 1024 || !(yield* enabled)) return;
        const run = yield* currentRun(threadId);
        if (run?.id !== suggestion.runId) return;
        if (run.status !== "completed") {
          const afterSequence = yield* events.latestSequence();
          if ((yield* currentRun(threadId))?.status !== "completed") {
            yield* events.stream({ afterSequence, threadId, eventType: "run.updated" }).pipe(
              Stream.filter(
                ({ event }) =>
                  event.type === "run.updated" &&
                  (event.payload.id !== suggestion.runId || event.payload.completedAt !== null),
              ),
              Stream.runHead,
              Effect.timeoutOption("10 seconds"),
            );
          }
        }
        yield* update(threadId, suggestion);
      },
      Effect.catch(() => Effect.logWarning("Prompt suggestion could not be matched to its run.")),
    ),
    subscribe: (threadId: ThreadId) =>
      SubscriptionRef.changes(entries).pipe(
        Stream.map((snapshot) => snapshot.get(threadId)),
        Stream.changes,
        Stream.mapEffect(
          Effect.fn("PromptSuggestionStore.read")(function* (entry) {
            if (!entry || !fresh(entry, yield* Clock.currentTimeMillis) || !(yield* enabled))
              return null;
            const run = yield* currentRun(threadId);
            return run?.id === entry.runId && run.status === "completed"
              ? { runId: entry.runId, text: entry.text }
              : null;
          }),
        ),
        Stream.changes,
      ),
  };
});
