import { useAtomValue } from "@effect/atom-react";
import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentThreadStructure } from "@t3tools/client-runtime/state/models";
import { EMPTY_ENVIRONMENT_THREAD_STATE } from "@t3tools/client-runtime/state/threads";
import type {
  EnvironmentId,
  OrchestrationV2ThreadProjection,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import * as Option from "effect/Option";
import { useMemo } from "react";

import { environmentThreadDetails, useEnvironmentThread } from "./threads";
import { useThreadSelection } from "./use-thread-selection";

const EMPTY_STATUS = Atom.make(EMPTY_ENVIRONMENT_THREAD_STATE.status);
const EMPTY_HISTORY = Atom.make(EMPTY_ENVIRONMENT_THREAD_STATE.history);
const EMPTY_TEXT = Atom.make<string | null>(null);
const EMPTY_THREAD_STRUCTURE_ATOM = Atom.make<EnvironmentThreadStructure | null>(null).pipe(
  Atom.withLabel("mobile-thread-structure:empty"),
);
const EMPTY_VISIBLE_TURN_ITEMS_ATOM = Atom.make<
  OrchestrationV2ThreadProjection["visibleTurnItems"]
>(Object.freeze([])).pipe(Atom.withLabel("mobile-thread-visible-turn-items:empty"));

export interface ThreadDetailTarget {
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId | null;
}

export function useSelectedThreadDetailState() {
  const { selectedThreadDetailRef } = useThreadSelection();
  return useEnvironmentThread(
    selectedThreadDetailRef?.environmentId ?? null,
    selectedThreadDetailRef?.threadId ?? null,
  );
}

export function useSelectedThreadQuietDetailState() {
  const { selectedThreadDetailRef: ref } = useThreadSelection();
  const structure = useQuietThreadStructure(ref);
  const status = useAtomValue(ref ? environmentThreadDetails.statusAtom(ref) : EMPTY_STATUS);
  const history = useAtomValue(ref ? environmentThreadDetails.historyAtom(ref) : EMPTY_HISTORY);
  const error = useAtomValue(ref ? environmentThreadDetails.errorAtom(ref) : EMPTY_TEXT);
  return useMemo(
    () => ({
      status,
      history,
      error: Option.fromNullishOr(error),
      data: Option.fromNullishOr(structure?.projection),
    }),
    [status, history, error, structure],
  );
}

export function useAssistantMessageText(ref: ScopedThreadRef | null, itemId?: string) {
  return useAtomValue(
    ref && itemId ? environmentThreadDetails.assistantMessageTextAtom(ref, itemId) : EMPTY_TEXT,
  );
}

/** Keeps its value through streamed text; runs, sessions, and item status still update. */
export function useQuietThreadStructure(
  ref: ScopedThreadRef | null,
): EnvironmentThreadStructure | null {
  return useAtomValue(
    ref === null ? EMPTY_THREAD_STRUCTURE_ATOM : environmentThreadDetails.quietThreadAtom(ref),
  );
}

export function useSelectedThreadProjection() {
  const { selectedThreadDetailRef } = useThreadSelection();
  const environmentId = selectedThreadDetailRef?.environmentId;
  const threadId = selectedThreadDetailRef?.threadId;
  const snapshot = useMemo(
    () =>
      Atom.make((get) => {
        if (!environmentId || !threadId) return null;
        const ref = { environmentId, threadId };
        if (!get(environmentThreadDetails.quietThreadAtom(ref))) return null;
        return get.once(environmentThreadDetails.threadAtom(ref));
      }),
    [environmentId, threadId],
  );
  return useAtomValue(snapshot);
}

function useThreadVisibleTurnItems(
  target: ThreadDetailTarget,
): OrchestrationV2ThreadProjection["visibleTurnItems"] {
  return useAtomValue(
    target.environmentId === null || target.threadId === null
      ? EMPTY_VISIBLE_TURN_ITEMS_ATOM
      : environmentThreadDetails.timelineVisibleTurnItemsAtom({
          environmentId: target.environmentId,
          threadId: target.threadId,
        }),
  );
}

export function useSelectedThreadVisibleTurnItems(): OrchestrationV2ThreadProjection["visibleTurnItems"] {
  const { selectedThreadDetailRef } = useThreadSelection();
  return useThreadVisibleTurnItems({
    environmentId: selectedThreadDetailRef?.environmentId ?? null,
    threadId: selectedThreadDetailRef?.threadId ?? null,
  });
}

const EMPTY_WORKTREE_PATH_ATOM = Atom.make<string | null>(null);
const EMPTY_PENDING_REQUESTS_ATOM = Atom.make<PendingThreadRequests | null>(null);

export function useThreadWorktreePath(ref: ScopedThreadRef | null) {
  return useAtomValue(
    ref === null ? EMPTY_WORKTREE_PATH_ATOM : environmentThreadDetails.worktreePathAtom(ref),
  );
}

export function useSelectedThreadWorktreePath() {
  const { selectedThreadDetailRef } = useThreadSelection();
  return useThreadWorktreePath(selectedThreadDetailRef);
}

export function useSelectedThreadPendingRequests() {
  const { selectedThreadDetailRef } = useThreadSelection();
  return useAtomValue(
    selectedThreadDetailRef === null
      ? EMPTY_PENDING_REQUESTS_ATOM
      : environmentThreadDetails.pendingRequestsAtom(selectedThreadDetailRef),
  );
}
