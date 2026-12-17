import {
  ChatAttachment,
  type EnvironmentId,
  GitRefName,
  NodeId,
  OrchestrationV2FileSearchResult,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2ThreadHistoryPage,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadStreamItem,
  type OrchestrationV2TurnItem,
  OrchestrationV2TurnItemStatus,
  OrchestrationV2WebSearchResult,
  type PeerLinkClientPairingResult,
  PlanId,
  ProviderInstanceId,
  RuntimeRequestId,
  type ThreadId,
  threadMoveMessageId,
  TurnItemId,
  type UnifiedMirrorCatalogEntry,
  type UnifiedMirrorThreadRecord,
  type UnifiedMirrorTurnItemRecord,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { mFallback, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { threadKey } from "./state/entities.ts";
import type { EnvironmentThreadShell } from "./state/models.ts";
import {
  deriveRunlessWorkStartedAt,
  deriveThreadStructureRuntime,
} from "./state/threadExecution.ts";
import {
  EMPTY_EARLIER_HISTORY_CONTINUATION_BUDGET,
  nextEarlierHistoryContinuationBudget,
  type EarlierHistoryContinuationBudget,
} from "./state/threadHistoryMerge.ts";
import {
  applyThreadHistoryPage,
  applyThreadStreamItem,
  initialThreadStreamState,
  prependThreadHistory,
  type ThreadStreamState,
} from "./state/threadStream.ts";

export interface MirroredCatalogEntry {
  readonly viaEnvironmentId: EnvironmentId;
  readonly entry: UnifiedMirrorCatalogEntry;
}

export function dedupeMirroredCatalogEntries(
  live: ReadonlyArray<
    Pick<EnvironmentThreadShell, "environmentId" | "id" | "canonicalThreadId" | "ownershipEpoch">
  >,
  mirrors: ReadonlyArray<MirroredCatalogEntry>,
): MirroredCatalogEntry[] {
  const sources = new Set<string>();
  const epochs = new Map<string, number>();
  for (const shell of live) {
    sources.add(threadKey({ environmentId: shell.environmentId, threadId: shell.id }));
    if (shell.canonicalThreadId) {
      epochs.set(
        shell.canonicalThreadId,
        Math.max(epochs.get(shell.canonicalThreadId) ?? 0, shell.ownershipEpoch ?? 0),
      );
    }
  }
  const latest = new Map<string, MirroredCatalogEntry>();
  for (const mirror of mirrors) {
    const { entry } = mirror;
    if (
      entry.deletedAt !== null ||
      sources.has(
        threadKey({ environmentId: entry.sourceEnvironmentId, threadId: entry.sourceThreadId }),
      ) ||
      (epochs.get(entry.canonicalThreadId) ?? -1) >= entry.ownershipEpoch
    )
      continue;
    const previous = latest.get(entry.canonicalThreadId)?.entry;
    if (
      !previous ||
      previous.ownershipEpoch < entry.ownershipEpoch ||
      (previous.ownershipEpoch === entry.ownershipEpoch &&
        previous.sourceSequence < entry.sourceSequence)
    ) {
      latest.set(entry.canonicalThreadId, mirror);
    }
  }
  return [...latest.values()];
}

const mirrorDate = (value: string) =>
  Option.getOrElse(DateTime.make(value), () => DateTime.makeUnsafe(0));
const optionalMirrorDate = (value: string | null) => (value === null ? null : mirrorDate(value));
const isAttachment = Schema.is(ChatAttachment);
const isBranch = Schema.is(GitRefName);
const isItemStatus = Schema.is(OrchestrationV2TurnItemStatus);
const mirrorProvider = ProviderInstanceId.make("mirror");
const isFileResults = Schema.is(Schema.Array(OrchestrationV2FileSearchResult));
const isWebResults = Schema.is(Schema.Array(OrchestrationV2WebSearchResult));

function mirrorValue(text: string | undefined): unknown {
  if (text?.startsWith("[") || text?.startsWith("{")) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}

function mirrorTurnItem(
  threadId: ThreadId,
  item: UnifiedMirrorTurnItemRecord,
  message: OrchestrationV2ConversationMessage | undefined,
): OrchestrationV2TurnItem {
  const base = {
    id: item.id,
    threadId,
    runId: item.runId,
    parentItemId: item.parentItemId,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    nodeId: null,
    ordinal: item.ordinal,
    title: item.title,
    status: isItemStatus(item.status) ? item.status : ("idle" as const),
    startedAt: optionalMirrorDate(item.startedAt),
    completedAt: optionalMirrorDate(item.completedAt),
    updatedAt: mirrorDate(item.updatedAt),
  };
  if (message) {
    const content = {
      ...base,
      messageId: message.id,
      text: message.text,
      attachments: message.attachments,
    };
    if (message.role === "user")
      return {
        ...content,
        type: "user_message",
        inputIntent: "turn_start",
        createdBy: "user",
        creationSource: "server",
        linkedSender: message.linkedSender,
      };
    if (message.role === "assistant")
      return { ...content, type: "assistant_message", streaming: message.streaming };
    return { ...base, type: "system_notice", message: message.text };
  }
  switch (item.type) {
    case "reasoning":
      return { ...base, type: item.type, text: item.output ?? item.title ?? "", streaming: false };
    case "dynamic_tool":
      return {
        ...base,
        type: item.type,
        toolName: item.toolName?.trim() || null,
        input: mirrorValue(item.input),
        output: mirrorValue(item.output),
      };
    case "file_search": {
      const results = mirrorValue(item.output);
      if (results !== undefined && !isFileResults(results)) break;
      return { ...base, type: item.type, pattern: item.input, results };
    }
    case "web_search": {
      const patterns = mirrorValue(item.input);
      const results = mirrorValue(item.output);
      if (results !== undefined && !isWebResults(results)) break;
      return {
        ...base,
        type: item.type,
        patterns:
          Array.isArray(patterns) && patterns.every((value) => typeof value === "string")
            ? patterns
            : item.input
              ? [item.input]
              : [],
        results,
      };
    }
    case "command_execution":
      return {
        ...base,
        type: item.type,
        input: item.input ?? "",
        output: item.output,
        exitCode: item.exitCode,
      };
    case "file_change":
      return {
        ...base,
        type: item.type,
        fileName: item.fileName?.trim() || item.files?.[0]?.trim() || item.id,
        additions: item.additions,
        deletions: item.deletions,
        diffStr: item.output,
        changes: item.files?.flatMap((path) =>
          path.trim() ? [{ operation: "change", path: path.trim() }] : [],
        ),
      };
    case "proposed_plan":
      return {
        ...base,
        type: item.type,
        planId: PlanId.make(item.id),
        markdown: item.output ?? "",
        streaming: false,
      };
    case "todo_list":
      return {
        ...base,
        type: item.type,
        planId: PlanId.make(item.id),
        steps: (item.steps ?? []).map((step, index) => ({
          id: `${item.id}:${index}`,
          text: step.title.trim() || step.status,
          status:
            step.status === "in_progress"
              ? "running"
              : step.status === "completed"
                ? "completed"
                : "pending",
        })),
      };
    case "approval_request":
      return {
        ...base,
        type: item.type,
        requestKind: "permission",
        requestId: RuntimeRequestId.make(item.requestId?.trim() || item.id),
        prompt: item.output,
      };
    case "user_input_request":
      return {
        ...base,
        type: item.type,
        requestId: RuntimeRequestId.make(item.requestId?.trim() || item.id),
        questions: [
          {
            id: item.id,
            header: item.title?.trim() || item.id,
            question: item.output?.trim() || item.id,
            options: [],
          },
        ],
      };
  }
  return {
    ...base,
    type: "system_notice",
    level: item.type === "error" || item.status === "failed" ? "error" : "info",
    importedItem: item,
    message: [
      item.title ?? item.toolName ?? item.type,
      item.input,
      item.output,
      item.files?.join(", "),
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

const restoredRows = new WeakMap<
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2ProjectedTurnItem
>();

function restoreHandoffRow(row: OrchestrationV2ProjectedTurnItem) {
  const notice = row.item;
  if (notice.type !== "system_notice" || !notice.importedItem) return row;
  const cached = restoredRows.get(row);
  if (cached) return cached;
  const original = notice.importedItem;
  const item = mirrorTurnItem(
    notice.threadId,
    {
      ...original,
      id: notice.id,
      ordinal: notice.ordinal,
      runId: null,
      parentItemId: null,
      status:
        original.type === "command_execution" &&
        original.exitCode &&
        original.status === "completed"
          ? "failed"
          : original.status,
    },
    undefined,
  );
  const restored = { ...row, item };
  restoredRows.set(row, restored);
  return restored;
}

export function restoreHandoffTimeline(rows: readonly OrchestrationV2ProjectedTurnItem[]) {
  const cached = restoredTimelines.get(rows);
  if (cached) return cached;
  const first = rows.findIndex(
    ({ item }) =>
      item.type === "system_notice" &&
      item.importedItem &&
      item.id.startsWith("thread-import:history:"),
  );
  if (first < 0) {
    restoredTimelines.set(rows, rows);
    return rows;
  }
  const timeline = rows.slice(0, first);
  for (let index = first; index < rows.length;) {
    const row = rows[index]!;
    if (
      row.item.type !== "system_notice" ||
      !row.item.importedItem ||
      !row.item.id.startsWith("thread-import:history:")
    ) {
      timeline.push(row);
      index++;
      continue;
    }
    const belongs = (item: OrchestrationV2TurnItem) =>
      item.threadId === row.item.threadId &&
      item.runId === null &&
      item.id.startsWith("thread-import:");
    let start = timeline.length;
    while (start > 0 && belongs(timeline[start - 1]!.item)) start--;
    const history = timeline.splice(start);
    do {
      const entry = rows[index++]!;
      const original = entry.item.type === "system_notice" ? entry.item.importedItem : undefined;
      if (original?.type !== "checkpoint" && original?.type !== "run_interrupt_request") {
        history.push(restoreHandoffRow(entry));
      }
    } while (index < rows.length && belongs(rows[index]!.item));
    const time = ({ item }: OrchestrationV2ProjectedTurnItem) =>
      DateTime.toEpochMillis(item.startedAt ?? item.updatedAt);
    history.sort((left, right) => time(left) - time(right));
    for (const entry of history) timeline.push(entry);
  }
  restoredTimelines.set(rows, timeline);
  return timeline;
}

const restoredTimelines = new WeakMap<
  readonly OrchestrationV2ProjectedTurnItem[],
  readonly OrchestrationV2ProjectedTurnItem[]
>();

export function projectMirroredThreadToProjection(
  record: UnifiedMirrorThreadRecord,
): OrchestrationV2ThreadProjection {
  const threadId = record.sourceThreadId;
  const updatedAt = mirrorDate(record.updatedAt);
  const messages = record.messages.map((message): OrchestrationV2ConversationMessage => {
    const hop = record.handoffHistory.find(
      (entry) => threadMoveMessageId(entry.toThreadId ?? entry.threadId) === message.id,
    );
    return {
      ...message,
      threadId,
      nodeId: null,
      createdBy: message.role === "assistant" ? "agent" : message.role,
      creationSource: "server",
      createdAt: mirrorDate(message.createdAt),
      updatedAt: mirrorDate(message.updatedAt),
      attachments: message.attachments.filter(isAttachment),
      ...(hop
        ? {
            linkedSender: {
              environmentId: hop.fromEnvironmentId,
              threadId: hop.fromThreadId ?? hop.threadId,
              title: hop.fromLabel ?? hop.fromEnvironmentId,
            },
          }
        : {}),
    };
  });
  const byId = new Map(messages.map((message) => [message.id, message]));
  const turnItems = record.turnItems.map((item) => {
    const message = item.messageId ? byId.get(item.messageId) : undefined;
    if (message) byId.delete(message.id);
    return mirrorTurnItem(threadId, item, message);
  });
  for (const message of byId.values()) {
    const at = DateTime.formatIso(message.createdAt);
    turnItems.push(
      mirrorTurnItem(
        threadId,
        {
          id: TurnItemId.make(`mirror:${message.id}`),
          ordinal: turnItems.length,
          runId: message.runId,
          parentItemId: null,
          type: message.role,
          title: null,
          status: "completed",
          startedAt: at,
          completedAt: at,
          updatedAt: DateTime.formatIso(message.updatedAt),
        },
        message,
      ),
    );
  }
  const pending = new Map(
    [
      ...record.executionState.pendingApprovals,
      ...record.pendingApprovals,
      ...record.executionState.pendingUserInputs,
    ].map((request) => [request.id, request]),
  );
  return {
    thread: {
      id: threadId,
      projectId: record.project.id,
      title: record.title.trim() || threadId,
      canonicalThreadId: record.canonicalThreadId,
      ownershipEpoch: record.ownershipEpoch,
      handoffHistory: record.handoffHistory,
      resumableExecutionState: record.executionState,
      providerInstanceId: mirrorProvider,
      modelSelection: { instanceId: mirrorProvider, model: "mirror" },
      runtimeMode: "approval-required",
      interactionMode: "default",
      createdBy: "system",
      creationSource: "server",
      branch: isBranch(record.branch) ? record.branch : null,
      worktreePath: record.worktreePath?.trim() || null,
      activeProviderThreadId: null,
      lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
      forkedFrom: null,
      createdAt: messages[0]?.createdAt ?? updatedAt,
      updatedAt,
      archivedAt: optionalMirrorDate(record.archivedAt),
      deletedAt: optionalMirrorDate(record.deletedAt),
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
    },
    messages,
    turnItems,
    updatedAt,
    visibleTurnItems: turnItems.map((item, position) => ({
      item,
      position,
      visibility: "local",
      sourceThreadId: threadId,
      sourceItemId: item.id,
    })),
    runtimeRequests: [...pending.values()].map((request) => ({
      id: RuntimeRequestId.make(request.id),
      nodeId: NodeId.make(`mirror:${request.id}`),
      kind: request.kind === "approval" ? "permission" : "user_input",
      status: "pending",
      providerTurnId: null,
      nativeRequestRef: null,
      createdAt: mirrorDate(request.createdAt),
      resolvedAt: null,
      responseCapability: { type: "not_resumable", reason: request.summary },
    })),
    runs: [],
    attempts: [],
    nodes: [],
    subagents: [],
    providerSessions: [],
    providerThreads: [],
    providerTurns: [],
    plans: [],
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
  };
}

/** A thread on a linked environment, read through the environment that holds the link. */
export interface LinkedThreadTarget {
  /** The environment this client is connected to, which reads the thread over its link. */
  readonly viaEnvironmentId: EnvironmentId;
  /** The linked environment the thread lives in. */
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** What to call the linked environment and the thread until the first page names them. */
  readonly label: string;
  readonly title: string | null;
}

export type LinkedThreadOpen = "direct" | "linked" | "unavailable";

/**
 * How a client opens a thread on `environmentId` that a thread or link in `viaEnvironmentId`
 * points at. A connection of the client's own always wins, since it can do more than read. Without
 * one, the environment holding the link reads it. A saved environment that neither answers nor is
 * linked still opens directly, where the client says it is offline.
 */
export function resolveLinkedThreadOpen(input: {
  readonly environmentId: EnvironmentId;
  readonly viaEnvironmentId: EnvironmentId;
  /** The client's own saved connection to `environmentId`, when it has one. */
  readonly own: { readonly connected: boolean } | undefined;
  /** Whether `viaEnvironmentId` holds a link to `environmentId`. */
  readonly linked: boolean;
}): LinkedThreadOpen {
  if (input.environmentId === input.viaEnvironmentId) return "direct";
  if (input.own?.connected === true) return "direct";
  if (input.linked) return "linked";
  return input.own === undefined ? "unavailable" : "direct";
}

export type LinkedEnvironmentConnection =
  /** This client paired with the linked environment and saved it. */
  | { readonly type: "connected" }
  /** No address the linking environment knows answers from this device. */
  | { readonly type: "unreachable"; readonly label: string }
  /** The user pairs with a code of their own, in the add-environment flow, with this filled in. */
  | { readonly type: "manual"; readonly label: string; readonly host: string | null };

/**
 * Connects this client to a linked environment. The linking environment asks it for a one-time
 * pairing over a full-access link, and the client redeems that at an address it can reach itself.
 * Anything short of that leaves the user to pair by hand.
 */
export async function connectLinkedEnvironment(options: {
  readonly label: string;
  /** Asks the linking environment for a pairing; null when it could not answer. */
  readonly requestPairing: () => Promise<PeerLinkClientPairingResult | null>;
  /** Whether an address answers this device as the linked environment. */
  readonly reaches: (host: string) => Promise<boolean>;
  /** Pairs at `host` with the one-time credential and saves the environment. */
  readonly pair: (input: {
    readonly host: string;
    readonly pairingCode: string;
  }) => Promise<boolean>;
}): Promise<LinkedEnvironmentConnection> {
  const pairing = await options.requestPairing();
  if (pairing === null) return { type: "manual", label: options.label, host: null };
  const { label, urls } = pairing;
  // Asked together, taken in the linking environment's order of preference.
  const probes = urls.map((url) =>
    options.reaches(url).then(
      (reached) => (reached ? url : null),
      () => null,
    ),
  );
  let host: string | null = null;
  for (const probe of probes) {
    host = await probe;
    if (host !== null) break;
  }
  if (pairing.type === "unsupported") {
    return { type: "manual", label, host: host ?? urls[0] ?? null };
  }
  if (host === null) return { type: "unreachable", label };
  return (await options.pair({ host, pairingCode: pairing.credential }))
    ? { type: "connected" }
    : { type: "manual", label, host };
}

const hasStringField = <K extends string>(value: unknown, key: K): value is Record<K, string> =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as Record<string, unknown>)[key] === "string";

/** Whether a failed read can succeed later with nothing changed: the linked environment was only out of reach. */
const isLinkedThreadUnreachable = (error: unknown): boolean =>
  hasStringField(error, "_tag") &&
  error._tag === "PeerLinkThreadReadError" &&
  hasStringField(error, "reason") &&
  error.reason === "unreachable";

export interface LinkedThreadFailure {
  readonly title: string;
  readonly detail: string;
  /** Whether reading again can succeed without the user changing something first. */
  readonly retryable: boolean;
}

/**
 * A failed read in the user's words. `via` and `label` name the two environments as the client
 * knows them; the server's own label wins once it has answered with one.
 */
export function linkedThreadFailure(
  error: unknown,
  names: { readonly via: string; readonly label: string },
  resolve: M = mFallback,
): LinkedThreadFailure {
  const via = names.via;
  const serverMessage = hasStringField(error, "message") ? error.message : "";
  if (!hasStringField(error, "_tag") || error._tag !== "PeerLinkThreadReadError") {
    // An environment from before this read answers with an unknown method.
    return {
      title: resolve(msg`Could not read this thread through ${{ via }}`),
      detail:
        serverMessage ||
        resolve(msg`${{ via }} may need an update before it can read linked threads.`),
      retryable: true,
    };
  }
  const retryable = isLinkedThreadUnreachable(error);
  const label = hasStringField(error, "label") ? error.label : names.label;
  const reason = hasStringField(error, "reason") ? error.reason : "";
  switch (reason) {
    case "disabled":
      return {
        title: resolve(msg`Linked environments is off on ${{ via }}`),
        // Older versions turn links off in Labs; newer ones only by policy, which names itself.
        detail:
          serverMessage ||
          resolve(
            msg`Turn it on in ${{ via }}'s Settings → Labs to read threads on the machines it links to.`,
          ),
        retryable,
      };
    case "unknown_link":
      return {
        title: resolve(msg`${{ via }} is no longer linked to ${{ label }}`),
        detail: resolve(
          msg`Link it again in ${{ via }}'s Settings → Connections to read its threads from here.`,
        ),
        retryable,
      };
    case "expired":
      return {
        title: resolve(msg`The link from ${{ via }} to ${{ label }} expired`),
        detail: resolve(
          msg`Link it again in ${{ via }}'s Settings → Connections with a new pairing code.`,
        ),
        retryable,
      };
    case "rejected":
      return {
        title: resolve(msg`${{ label }} refused the read`),
        detail: serverMessage,
        retryable,
      };
    case "thread_not_found":
      return {
        title: resolve(msg`This thread is no longer on ${{ label }}`),
        detail: resolve(msg("It may have been deleted there.")),
        retryable,
      };
    case "incompatible":
      return {
        title: resolve(msg`${{ label }} needs an update`),
        detail: serverMessage,
        retryable,
      };
    default:
      return {
        title: resolve(msg`${{ label }} is not answering ${{ via }}`),
        detail: serverMessage,
        retryable,
      };
  }
}

const WORKING_STATUSES = new Set(["preparing", "queued", "starting", "running", "waiting"]);

/** Whether the thread has work under way, for the note that stands where its composer would. */
export function isLinkedThreadWorking(projection: OrchestrationV2ThreadProjection): boolean {
  return (
    WORKING_STATUSES.has(deriveThreadStructureRuntime(projection)?.status ?? "") ||
    deriveRunlessWorkStartedAt(projection) !== null
  );
}

/** How long a view waits before asking again for a thread whose environment did not answer. */
export const LINKED_THREAD_RETRY_MS = 15_000;

type HistoryAnchor = Pick<OrchestrationV2ProjectedTurnItem, "sourceThreadId" | "sourceItemId">;

interface LinkedHistoryWindow {
  readonly sequence: number;
  readonly cursor: string;
}

interface LinkedHistoryRequest {
  readonly window: LinkedHistoryWindow;
  readonly cursor: string;
  readonly kind: "earlier" | "restore";
  readonly budget: EarlierHistoryContinuationBudget;
}

function includesHistoryAnchor(rows: ReadonlyArray<HistoryAnchor>, anchor: HistoryAnchor): boolean {
  return rows.some(
    (row) =>
      row.sourceThreadId === anchor.sourceThreadId && row.sourceItemId === anchor.sourceItemId,
  );
}

/** A linked thread as its view holds it: the thread's own stream, reduced as any thread's is. */
export interface LinkedThreadView {
  readonly thread: ThreadStreamState;
  /** Why the stream stopped, while the view waits to ask again; the next item clears it. */
  readonly error: unknown;
  readonly history: { readonly loading: boolean; readonly failed: boolean };
  /** Pagination progress survives the temporary view that hides the cursor during reconnect. */
  readonly loadedHistory: {
    readonly window: LinkedHistoryWindow;
    readonly nextCursor: string | null;
    /** The oldest row still to recover, even if a read fails or the view closes during backfill. */
    readonly restoreThrough: HistoryAnchor | null;
  } | null;
  /** Loads the turns before the ones shown. Does nothing while a page loads or none is left. */
  readonly loadEarlier: () => void;
}

/**
 * What a view keeps once its stream shows `next`. A stream that was opened again has read nothing
 * until its snapshot arrives, so the thread read before stays, with the new stream's state beside
 * it. Its earlier turns load again only once that stream has a thread of its own to add them to.
 */
export const keepLinkedThreadView = (
  kept: LinkedThreadView | null,
  next: LinkedThreadView,
): LinkedThreadView =>
  next.thread.projection !== null || kept === null || kept.thread.projection === null
    ? next
    : {
        ...next,
        thread: { ...kept.thread, historyCursor: null },
        loadedHistory: kept.loadedHistory,
      };

/**
 * Follows a linked environment's thread for as long as something consumes the result. The thread
 * is built from the same stream items and with the same reducer as a guest page's, and older
 * turns load through the same cursor. A linked environment that stops answering is asked again
 * after a wait, with what was read kept; any other failure ends the stream.
 */
export const followLinkedThread = <E, R, E2, R2>(source: {
  readonly items: Stream.Stream<OrchestrationV2ThreadStreamItem, E, R>;
  readonly historyPage: (cursor: string) => Effect.Effect<OrchestrationV2ThreadHistoryPage, E2, R2>;
  readonly previous?: LinkedThreadView | null;
}): Stream.Stream<LinkedThreadView, E, R | R2> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const requests = yield* Queue.unbounded<LinkedHistoryRequest | null>();
      let requested = false;
      let previous = source.previous ?? null;
      let snapshotWindow: LinkedHistoryWindow | null = null;
      const requestPage = (
        window: LinkedHistoryWindow,
        cursor: string,
        kind: LinkedHistoryRequest["kind"],
        budget: EarlierHistoryContinuationBudget = EMPTY_EARLIER_HISTORY_CONTINUATION_BUDGET,
      ) => {
        requested = true;
        Queue.offerUnsafe(requests, { window, cursor, kind, budget });
      };
      let view: LinkedThreadView = {
        thread: initialThreadStreamState,
        error: null,
        history: { loading: false, failed: false },
        loadedHistory: null,
        loadEarlier: () => {
          const cursor = view.thread.historyCursor;
          if (requested || snapshotWindow === null || cursor === null) return;
          requestPage(snapshotWindow, cursor, "earlier");
        },
      };
      const show = (patch: Partial<LinkedThreadView>) => {
        view = { ...view, ...patch };
        return view;
      };

      const onItem = (item: OrchestrationV2ThreadStreamItem) => {
        let thread = applyThreadStreamItem(view.thread, item);
        if (item.kind !== "snapshot") return show({ thread, error: null });

        const kept = view.thread.projection === null ? previous : view;
        previous = null;
        const loaded = kept?.loadedHistory;
        const window =
          thread.historyCursor === null
            ? null
            : { sequence: thread.sequence, cursor: thread.historyCursor };
        let loadedHistory: LinkedThreadView["loadedHistory"] = null;
        if (window && kept?.thread.projection && loaded) {
          // A live update can advance the revision and move the window without invalidating held rows.
          if (
            kept.thread.sequence === window.sequence &&
            (window.sequence > loaded.window.sequence || window.cursor === loaded.window.cursor)
          ) {
            thread = prependThreadHistory(
              thread,
              {
                items: kept.thread.projection.visibleTurnItems,
                subagents: kept.thread.projection.subagents,
                messages: kept.thread.projection.messages,
              },
              loaded.nextCursor,
            );
            loadedHistory = { ...loaded, window };
          } else if (window.sequence > kept.thread.sequence) {
            const oldest = loaded.restoreThrough ?? kept.thread.projection.visibleTurnItems[0];
            if (oldest && !includesHistoryAnchor(item.projection.visibleTurnItems, oldest)) {
              const { sourceThreadId, sourceItemId } = oldest;
              loadedHistory = {
                window,
                nextCursor: window.cursor,
                restoreThrough: { sourceThreadId, sourceItemId },
              };
            }
          }
        }

        snapshotWindow = window;
        requested = false;
        if (window && thread.historyCursor !== null && loadedHistory?.restoreThrough) {
          requestPage(window, thread.historyCursor, "restore");
        } else {
          Queue.offerUnsafe(requests, null);
        }
        return show({
          thread,
          loadedHistory,
          history: { loading: requested, failed: false },
          error: null,
        });
      };

      const attempt = (): Stream.Stream<
        | { readonly kind: "item"; readonly item: OrchestrationV2ThreadStreamItem }
        | { readonly kind: "unreachable"; readonly error: E },
        E,
        R
      > =>
        source.items.pipe(
          Stream.map((item) => ({ kind: "item" as const, item })),
          Stream.catch((error) =>
            isLinkedThreadUnreachable(error)
              ? Stream.make({ kind: "unreachable" as const, error }).pipe(
                  Stream.concat(
                    Stream.unwrap(Effect.sleep(LINKED_THREAD_RETRY_MS).pipe(Effect.map(attempt))),
                  ),
                )
              : Stream.fail(error),
          ),
        );

      const earlier = Stream.fromQueue(requests).pipe(
        Stream.switchMap((request) =>
          request === null
            ? Stream.empty
            : Stream.make({ kind: "loading" as const, request }).pipe(
                Stream.concat(
                  Stream.fromEffect(
                    source.historyPage(request.cursor).pipe(
                      Effect.result,
                      Effect.map((page) => ({ kind: "page" as const, request, page })),
                    ),
                  ),
                ),
              ),
        ),
      );

      // Reduce snapshots, live items and history results in publication order.
      return Stream.merge(attempt(), earlier, { haltStrategy: "left" }).pipe(
        Stream.filterMap((update) => {
          if (update.kind === "item") return Result.succeed(onItem(update.item));
          if (update.kind === "unreachable") return Result.succeed(show({ error: update.error }));
          const { window, cursor } = update.request;
          if (snapshotWindow !== window || view.thread.historyCursor !== cursor) {
            return Result.failVoid;
          }
          if (update.kind === "loading") {
            return view.history.loading
              ? Result.failVoid
              : Result.succeed(show({ history: { loading: true, failed: false } }));
          }
          requested = false;
          const page = update.page;
          if (
            Result.isFailure(page) ||
            page.success.snapshotSequence < window.sequence ||
            (page.success.hasMoreHistory && page.success.nextCursor === cursor)
          ) {
            return Result.succeed(show({ history: { loading: false, failed: true } }));
          }

          const thread = applyThreadHistoryPage(view.thread, cursor, page.success);
          let restoreThrough = view.loadedHistory?.restoreThrough ?? null;
          const nextCursor = thread.historyCursor;
          if (
            restoreThrough !== null &&
            (nextCursor === null ||
              includesHistoryAnchor(thread.projection?.visibleTurnItems ?? [], restoreThrough))
          ) {
            restoreThrough = null;
          }
          if (restoreThrough !== null && nextCursor !== null) {
            requestPage(window, nextCursor, "restore");
          } else if (
            update.request.kind === "earlier" &&
            nextCursor !== null &&
            nextCursor !== cursor
          ) {
            const nextBudget = nextEarlierHistoryContinuationBudget(
              page.success,
              update.request.budget,
            );
            if (nextBudget !== null) {
              requestPage(window, nextCursor, "earlier", nextBudget);
            }
          }
          return Result.succeed(
            show({
              thread,
              loadedHistory: { window, nextCursor, restoreThrough },
              history: { loading: requested, failed: false },
            }),
          );
        }),
      );
    }),
  );
