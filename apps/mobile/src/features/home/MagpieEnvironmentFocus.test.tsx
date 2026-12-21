import { Atom, AtomRegistry } from "effect/reactivity";
import { afterEach, expect, it, vi } from "vite-plus/test";
import type { MagpieHostInitialProps } from "../../native/magpieBridge";
import type { WorkspaceSelections } from "../../persistence/mobile-preferences";
import { resolveMagpieLaunch } from "./MagpieEnvironmentFocus";

const workspace = {
  environments: Atom.make<readonly { environmentId: string; isEnabled: boolean }[]>([]),
  state: Atom.make({
    hasConnections: false,
    hasConnectingEnvironment: false,
    hasLoadedShellSnapshot: false,
    isLoadingConnections: false,
    connectionState: "available",
    networkStatus: "online",
  }),
  selections: vi.fn<() => WorkspaceSelections>(),
  canReopen: vi.fn(() => true),
};

const host: MagpieHostInitialProps = {
  embeddedMode: "magpie-omni",
  hostId: "primary",
  environmentId: "desk",
  hostLabel: "Desk",
  generation: 1,
  httpBaseUrl: "https://desk.invalid/",
  wsUrl: "wss://desk.invalid/ws",
  permissions: { readOnly: true, actions: false, terminal: false },
  bottomTabInset: 0,
};
const cloud = { ...host, hostId: "peer", environmentId: "cloud" };

function setup(
  selections: WorkspaceSelections = {},
  initial = host,
  selectionsReady = Promise.resolve(),
) {
  vi.useFakeTimers();
  workspace.selections.mockReturnValue(selections);
  const registry = AtomRegistry.make();
  let current = initial;
  const listeners = new Set<() => void>();
  const open = vi.fn();
  const stop = resolveMagpieLaunch(
    {
      registry,
      selectionsReady,
      transport: {
        getHostState: () => current,
        subscribeWakeups: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    },
    workspace,
    open,
  );
  return {
    open,
    selectionsReady,
    stop,
    update(patch: Partial<Atom.Type<typeof workspace.state>>, environments: string[] = []) {
      registry.set(
        workspace.environments,
        environments.map((environmentId) => ({ environmentId, isEnabled: true })),
      );
      registry.set(workspace.state, { ...registry.get(workspace.state), ...patch });
    },
    activate(next: MagpieHostInitialProps) {
      current = next;
      for (const listener of listeners) listener();
    },
    [Symbol.dispose]() {
      stop();
      registry.dispose();
    },
  };
}

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

it("keeps the chosen host and a deliberate return to Home when another host is faster", async () => {
  const threads = { environmentId: "desk", threadId: "chosen" };
  using screen = setup({ threads });
  screen.update({ hasConnections: true, hasLoadedShellSnapshot: true }, ["cloud"]);
  await screen.selectionsReady;
  expect(screen.open).toHaveBeenCalledExactlyOnceWith(threads);
  workspace.selections.mockReturnValue({ magpieHome: true });
  screen.activate({ ...cloud, generation: 2, initialThreadId: "latest" });
  screen.update({ connectionState: "connected" }, ["cloud", "desk"]);
  vi.advanceTimersByTime(5000);
  expect(screen.open).toHaveBeenCalledOnce();
});

it("waits for a paired peer rather than using a stale native thread or the first live host", async () => {
  const threads = { environmentId: "cloud", threadId: "chosen" };
  using screen = setup({ threads }, { ...host, initialThreadId: "old" });
  await screen.selectionsReady;
  screen.update({ hasConnections: true, hasLoadedShellSnapshot: true }, ["desk"]);
  expect(screen.open).not.toHaveBeenCalled();
  screen.activate({ ...host, generation: 2, pairedHosts: [cloud] });
  expect(screen.open).toHaveBeenCalledExactlyOnceWith(threads);
});

it("honors Home over a stale host cache and only shows the list when it has a snapshot", async () => {
  using screen = setup({ magpieHome: true }, { ...host, initialThreadId: "stale" });
  await screen.selectionsReady;
  expect(screen.open).not.toHaveBeenCalled();
  screen.update(
    { hasConnections: true, hasConnectingEnvironment: true, connectionState: "connecting" },
    ["desk"],
  );
  screen.update({ hasConnectingEnvironment: false, connectionState: "connected" }, ["desk"]);
  expect(screen.open).not.toHaveBeenCalled();
  screen.update({ hasLoadedShellSnapshot: true }, ["desk"]);
  expect(screen.open).toHaveBeenCalledExactlyOnceWith(null);
});

it("keeps a hydrated choice through the primary snapshot while the paired host authenticates", async () => {
  const threads = { environmentId: "desk", threadId: "chosen" };
  using screen = setup({ threads }, cloud);
  screen.update({ hasConnections: true, hasLoadedShellSnapshot: true }, ["cloud"]);
  await screen.selectionsReady;
  vi.advanceTimersByTime(2500);
  expect(screen.open).not.toHaveBeenCalled();
  screen.activate({ ...cloud, pairedHosts: [host] });
  vi.advanceTimersByTime(6000);
  expect(screen.open).toHaveBeenCalledExactlyOnceWith(threads);
});

it("releases the list when a remembered peer stays unavailable", async () => {
  using screen = setup({ threads: { environmentId: "desk", threadId: "chosen" } }, cloud);
  screen.update({ hasConnections: true, hasLoadedShellSnapshot: true }, ["cloud"]);
  await screen.selectionsReady;
  vi.advanceTimersByTime(6000);
  expect(screen.open).toHaveBeenCalledExactlyOnceWith(null);
  screen.activate({ ...cloud, pairedHosts: [host] });
  expect(screen.open).toHaveBeenCalledOnce();
});

it("never guesses the last chat from the primary host of a paired workspace", async () => {
  using screen = setup({}, { ...cloud, initialThreadId: "stale", pairedHosts: [host] });
  screen.update({ hasConnections: true, hasLoadedShellSnapshot: true }, ["cloud", "desk"]);
  await screen.selectionsReady;
  expect(screen.open).toHaveBeenCalledExactlyOnceWith(null);
});

it("shows Home once on a paired preferences timeout and never replaces a later user choice", async () => {
  const ready = Promise.withResolvers<void>();
  using screen = setup(
    {},
    { ...cloud, initialThreadId: "stale", pairedHosts: [host] },
    ready.promise,
  );
  vi.advanceTimersByTime(1800);
  expect(screen.open).toHaveBeenCalledExactlyOnceWith(null);
  workspace.selections.mockReturnValue({ threads: { environmentId: "desk", threadId: "saved" } });
  ready.resolve();
  await screen.selectionsReady;
  expect(screen.open).toHaveBeenCalledOnce();
});

it("reopens an explicitly selected cloud chat even when a different host responds first", async () => {
  const threads = { environmentId: "cloud", threadId: "chosen" };
  using screen = setup({ threads }, { ...cloud, initialThreadId: "stale", pairedHosts: [host] });
  screen.update({ hasConnections: true, hasLoadedShellSnapshot: true }, ["desk"]);
  await screen.selectionsReady;
  expect(screen.open).toHaveBeenCalledExactlyOnceWith(threads);
});

it("shows an offline workspace without waiting for the startup deadline", async () => {
  using screen = setup();
  await screen.selectionsReady;
  screen.update({ networkStatus: "offline" });
  expect(screen.open).toHaveBeenCalledExactlyOnceWith(null);
});

it("releases an empty workspace once even if the host never finishes registering", async () => {
  using screen = setup();
  await screen.selectionsReady;
  vi.advanceTimersByTime(1800);
  expect(screen.open).toHaveBeenCalledExactlyOnceWith(null);
  screen.activate({ ...host, initialThreadId: "late" });
  expect(screen.open).toHaveBeenCalledOnce();
});

it("does not replace a removed selection with a different task", async () => {
  workspace.canReopen.mockReturnValueOnce(false);
  using screen = setup(
    { threads: { environmentId: "desk", threadId: "gone" } },
    { ...host, initialThreadId: "old" },
  );
  screen.update({ hasConnections: true, hasLoadedShellSnapshot: true }, ["desk", "cloud"]);
  await screen.selectionsReady;
  expect(screen.open).toHaveBeenCalledExactlyOnceWith(null);
});

it("does not navigate over a replacement session after disposal", async () => {
  using screen = setup();
  screen.stop();
  await screen.selectionsReady;
  screen.activate({ ...host, initialThreadId: "late" });
  vi.advanceTimersByTime(5000);
  expect(screen.open).not.toHaveBeenCalled();
});
