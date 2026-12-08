import { createChildThreadApprovalsAtom } from "@t3tools/client-runtime/state/thread-requests";
import { useAtomValue } from "@effect/atom-react";
import {
  createEnvironmentThreadDetailAtoms,
  createEnvironmentThreadShellAtoms,
  createEnvironmentThreadStateAtoms,
  EMPTY_ENVIRONMENT_THREAD_STATE,
  type EnvironmentThreadState,
  createOlderSettledThreadAtoms,
  createThreadEnvironmentAtoms,
  createThreadFamilyAtoms,
} from "@t3tools/client-runtime/state/threads";
import { createSteadyShellAtoms } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { scopedThreadKey } from "../lib/scopedEntities";
import { appAtomRegistry } from "./atom-registry";
import {
  pendingThreadCreationOutcomesAtom,
  selectThreadCreationDetail,
} from "./pending-thread-creation";
import { serverEnvironment } from "./server";
import { environmentShell } from "./shell";
import { threadOutboxManager } from "./thread-outbox";

export const threadFamilies = createThreadFamilyAtoms(
  connectionAtomRuntime,
  environmentShell.stateAtom,
);
export const olderSettledThreads = createOlderSettledThreadAtoms(
  connectionAtomRuntime,
  environmentShell.stateAtom,
);
export const threadEnvironment = createThreadEnvironmentAtoms(
  connectionAtomRuntime,
  threadFamilies.snapshotAtom,
  environmentShell.statusAtom,
);
export const environmentThreads = createEnvironmentThreadStateAtoms(connectionAtomRuntime);
export const environmentThreadDetails = createEnvironmentThreadDetailAtoms(
  environmentThreads.stateAtom,
);
export const environmentThreadShells = createEnvironmentThreadShellAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  snapshotAtom: threadEnvironment.snapshotAtom,
  hiddenThreadTagsAtom: serverEnvironment.hiddenThreadTagsAtom,
});
const steadyShells = createSteadyShellAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  snapshotAtom: threadEnvironment.snapshotAtom,
  shellStateAtom: environmentShell.stateValueAtom,
  rowActionsAtom: threadEnvironment.rowActionsAtom,
  connectionStateAtom: environmentCatalog.stateAtom,
});
/**
 * The threads that lists arrange. Rows wait while their environment synchronizes, so a list
 * changes once when environments connect, not once per environment.
 */
export const steadyShellsHoldingAtom = steadyShells.holdingAtom;
export const steadyNavigationThreadShellsAtom = createEnvironmentThreadShellAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  snapshotAtom: steadyShells.snapshotAtom,
  hiddenThreadTagsAtom: serverEnvironment.hiddenThreadTagsAtom,
}).navigationThreadShellsAtom;
export const childThreadApprovalsAtom = createChildThreadApprovalsAtom({
  childThreadInputsAtom: environmentThreadShells.childThreadInputsAtom,
  pendingRequestsAtom: environmentThreadDetails.pendingRequestsAtom,
});

// Long enough for the opened screen to subscribe; its subscription keeps the thread after this.
const OPENING_THREAD_HOLD_MS = 3_000;

/**
 * Starts loading a thread being opened before its screen renders and subscribes, which
 * otherwise waits for navigation to commit.
 */
function canOpenEnvironmentThread(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  registry = appAtomRegistry,
) {
  // A thread whose creation is still queued would load as not found and stay deleted;
  // the opened screen loads it once creation is delivered.
  const { detailRef } = selectThreadCreationDetail({
    threadRef: { environmentId, threadId },
    threadKey: scopedThreadKey(environmentId, threadId),
    queuedMessagesByThreadKey: registry.get(threadOutboxManager.queuedMessagesByThreadKeyAtom),
    outcomes: registry.get(pendingThreadCreationOutcomesAtom),
  });
  return detailRef !== null;
}

export function startOpeningEnvironmentThread(environmentId: EnvironmentId, threadId: ThreadId) {
  if (!canOpenEnvironmentThread(environmentId, threadId)) return;
  const release = appAtomRegistry.mount(environmentThreads.stateAtom(environmentId, threadId));
  setTimeout(release, OPENING_THREAD_HOLD_MS);
}

// A newer selection takes ownership of overlapping mounts before the old lease is released.
const prewarmed = new WeakMap<
  typeof appAtomRegistry,
  Map<EnvironmentId, Map<ThreadId, () => void>>
>();
export function retainPrewarmedEnvironmentThreads(
  environmentId: EnvironmentId,
  threadIds: readonly ThreadId[],
  limit = 8,
  registry = appAtomRegistry,
) {
  const pools = prewarmed.get(registry) ?? new Map<EnvironmentId, Map<ThreadId, () => void>>();
  prewarmed.set(registry, pools);
  const previous = pools.get(environmentId);
  const ids = new Set<ThreadId>();
  const capacity = Number.isFinite(limit) ? Math.min(8, Math.floor(limit)) : 8;
  for (const id of threadIds) {
    if (ids.size >= capacity) break;
    if (canOpenEnvironmentThread(environmentId, id, registry)) ids.add(id);
  }
  previous?.forEach((release, id) => {
    if (!ids.has(id)) release();
  });
  const next = new Map<ThreadId, () => void>();
  for (const id of ids) {
    next.set(
      id,
      previous?.get(id) ?? registry.mount(environmentThreads.stateAtom(environmentId, id)),
    );
  }
  pools.set(environmentId, next);
  return () => {
    if (pools.get(environmentId) !== next) return;
    pools.delete(environmentId);
    next.forEach((release) => release());
  };
}

const EMPTY_THREAD_STATE_ATOM = Atom.make(AsyncResult.success(EMPTY_ENVIRONMENT_THREAD_STATE)).pipe(
  Atom.withLabel("mobile-environment-thread:empty"),
);

export function useEnvironmentThread(
  environmentId: EnvironmentId | null,
  threadId: ThreadId | null,
): EnvironmentThreadState {
  const result = useAtomValue(
    environmentId !== null && threadId !== null
      ? environmentThreads.stateAtom(environmentId, threadId)
      : EMPTY_THREAD_STATE_ATOM,
  );
  const state = AsyncResult.getOrElse(
    result,
    () => EMPTY_ENVIRONMENT_THREAD_STATE,
  ) as EnvironmentThreadState;
  return state;
}
