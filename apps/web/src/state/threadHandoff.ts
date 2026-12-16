import { offersLinkedEnvironments } from "@t3tools/client-runtime/link-request";
import { createThreadHandoffEnvironmentAtoms } from "@t3tools/client-runtime/state/peerLinks";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { createContext } from "react";

import { createThreadDialog } from "../components/chat/threadOverlayRetention";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations } from "./presentation";

export const threadHandoffEnvironment = createThreadHandoffEnvironmentAtoms(connectionAtomRuntime);

export const LinkedHandoffHistory =
  createContext<EnvironmentThreadShell["handoffHistory"]>(undefined);

/** Whether `environmentId` offers links and this client may move its threads over one. */
export const canMoveThreadsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      offersLinkedEnvironments(
        get(environmentPresentations.serverConfigsAtom).get(environmentId),
      ) && get(threadHandoffEnvironment.start.permissionAtom(environmentId)),
  ).pipe(Atom.withLabel(`thread-handoff:available:${environmentId}`)),
);

export function readCanMoveThreads(environmentId: EnvironmentId): boolean {
  return appAtomRegistry.get(canMoveThreadsAtom(environmentId));
}

export type ThreadHandoffMenuProps = {
  readonly threadHandoffTarget?: ScopedThreadRef | undefined;
  readonly isThreadActiveForHandoff?: boolean | undefined;
  readonly onSelectHandoffTarget?: ((environmentId: EnvironmentId) => void) | undefined;
  readonly onThreadHandoff?: (() => void) | undefined;
};

export function isThreadActiveForHandoff(shell: EnvironmentThreadShell | null | undefined) {
  return (
    shell != null &&
    (shell.runtime?.activeRunId != null ||
      shell.latestRun?.status === "queued" ||
      isThreadWorking(shell))
  );
}

export const threadHandoffDialog = createThreadDialog<{
  readonly initialTargetEnvironmentId?: EnvironmentId;
}>("thread-handoff:dialog-thread");
export const openThreadHandoffDialog = threadHandoffDialog.open;

/** Failed moves this client closed, hidden until the environment clears them. */
export const dismissedThreadHandoffsAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("thread-handoff:dismissed"),
);
