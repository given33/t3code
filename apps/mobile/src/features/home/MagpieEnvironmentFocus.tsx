import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { Atom, AtomRegistry } from "effect/reactivity";
import type { MagpieNativeTransport } from "../../connection/magpieSession";
import type { WorkspaceSelections } from "../../persistence/mobile-preferences";

const isEnvironment = Schema.is(EnvironmentId);
const isThread = Schema.is(ThreadId);
const LAUNCH_LIMIT_MS = 1800;

export function resolveMagpieLaunch(
  session: {
    readonly registry: AtomRegistry.AtomRegistry;
    readonly transport: Pick<MagpieNativeTransport, "getHostState" | "subscribeWakeups">;
    readonly selectionsReady: Promise<void>;
  },
  workspace: {
    readonly environments: Atom.Atom<readonly { environmentId: string; isEnabled: boolean }[]>;
    readonly state: Atom.Atom<{
      hasConnections: boolean;
      hasConnectingEnvironment: boolean;
      hasLoadedShellSnapshot: boolean;
      isLoadingConnections: boolean;
      connectionState: string;
      networkStatus: string;
      shellSnapshotError?: unknown;
    }>;
    readonly selections: () => WorkspaceSelections;
    readonly canReopen: (target: NonNullable<WorkspaceSelections["threads"]>) => boolean;
  },
  open: (target: { environmentId: EnvironmentId; threadId: ThreadId } | null) => void,
) {
  const { registry, transport } = session;
  let hydrated = false;
  let finished = false;
  const check = (expired = false) => {
    if (finished || (!hydrated && !expired)) return;
    const host = transport.getHostState();
    const saved = workspace.selections();
    const target =
      saved.threads ??
      (!saved.magpieHome && host.initialThreadId
        ? { environmentId: host.environmentId, threadId: host.initialThreadId }
        : undefined);
    const environments = registry.get(workspace.environments);
    if (target && isEnvironment(target.environmentId) && isThread(target.threadId)) {
      const { environmentId, threadId } = target;
      const entry = environments.find((item) => item.environmentId === environmentId);
      const paired =
        environmentId === host.environmentId ||
        host.pairedHosts?.some((peer) => peer.environmentId === environmentId);
      if ((entry?.isEnabled ?? paired) && (!entry || workspace.canReopen(target))) {
        stop();
        open({ environmentId, threadId });
        return;
      }
      if (!entry && !expired) return;
    }
    const state = registry.get(workspace.state);
    const awaitingSnapshot =
      !state.hasLoadedShellSnapshot &&
      !state.shellSnapshotError &&
      (state.hasConnectingEnvironment ||
        state.connectionState === "available" ||
        state.connectionState === "connected");
    if (
      !expired &&
      state.networkStatus !== "offline" &&
      (state.isLoadingConnections || !state.hasConnections || awaitingSnapshot)
    )
      return;
    stop();
    open(null);
  };
  const unsubscribe = registry.subscribe(workspace.state, () => check());
  const unsubscribeHosts = transport.subscribeWakeups(() => check());
  const timeout = setTimeout(() => check(true), LAUNCH_LIMIT_MS);
  function stop() {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    unsubscribe();
    unsubscribeHosts();
  }
  void session.selectionsReady.then(() => {
    hydrated = true;
    check();
  });
  return stop;
}
