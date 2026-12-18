import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  MagpieThreadSwipeContext,
  useMagpieThreadSwipe,
  type MagpieThreadSwipeTarget,
} from "./magpieSubagentSwipe";
import {
  OpeningThreadLoadingScreen,
  pendingHostThreadRoute,
  usePrewarmRecentThreads,
} from "./ThreadRouteScreen";
const mocks = vi.hoisted(() => ({
  embeddedMode: "magpie-omni" as string | undefined,
  branded: vi.fn(),
  native: vi.fn(),
  shells: new Map<string, { id: string; updatedAt: import("effect/DateTime").Utc }>(),
  open: vi.fn(),
  changed: () => {},
  routes: [{ name: "Thread", key: "current" }],
  navigation: {
    isFocused: vi.fn(() => true),
    setOptions: vi.fn(),
    goBack: vi.fn(),
    dispatch: vi.fn(),
  },
}));
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("./magpieTheme", () => ({ useMagpieCanvasColor: () => "#FFFFFF" }));
vi.mock("./MagpieThreadDetailsWebView", () => ({}));
vi.mock("./MagpieTerminalDrawer", () => ({}));
vi.mock("./MagpieSubagentSidePane", () => ({}));
vi.mock("./MagpieEmbedContext", () => ({
  useMagpieEmbed: () => ({ embeddedMode: mocks.embeddedMode }),
}));
vi.mock("./ThreadHeader", () => ({ MagpieThreadHeader: () => <header data-inline-header /> }));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: () => {
    mocks.native();
    return <header data-native-header />;
  },
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <div role="progressbar" />,
}));
vi.mock("../../components/LoadingScreen", () => ({
  LoadingScreen: ({ message }: { message: string }) => {
    mocks.branded();
    return <div data-brand>{message}</div>;
  },
}));
vi.mock("./ThreadScreenHost", () => ({
  ThreadScreenFallback: ({ children, header }: { children: ReactNode; header: ReactNode }) => (
    <div>
      {header}
      {children}
    </div>
  ),
}));
vi.mock("../../components/ui/Dialog", () => ({}));
vi.mock("@t3tools/client-runtime/errors", () => ({}));
vi.mock("./useRememberThreadProject", () => ({}));
vi.mock("../../native/useOpenPullRequest", () => ({}));
vi.mock("../../lib/commandMetadata", () => ({}));
vi.mock("../../lib/projectThreadStartTurn", () => ({}));
vi.mock("./use-worktree-setup", () => ({}));
vi.mock("@t3tools/client-runtime/worktree-setup", () => ({}));
vi.mock("@react-navigation/native", async () => {
  const { useLayoutEffect } = await import("react");
  return {
    useNavigation: () => mocks.navigation,
    useRoute: () => mocks.routes.at(-1),
    useNavigationState: (select: (state: { routes: typeof mocks.routes }) => boolean) =>
      select({ routes: mocks.routes }),
    useFocusEffect: (focus: () => () => void) => useLayoutEffect(focus, [focus]),
    StackActions: { replace: (name: string, params: object) => ({ name, params }) },
  };
});
vi.mock("@react-navigation/elements", async () => ({
  HeaderHeightContext: (await import("react")).createContext(0),
}));
vi.mock("../connection/useRetryEnvironment", () => ({}));
vi.mock("../../state/presentation", () => ({}));
vi.mock("effect/Option", async (original) => original());
vi.mock("./ThreadAgentsSheet", () => ({}));
vi.mock("./useThreadWorkspace", () => ({}));
vi.mock("../keyboard/hardwareKeyboardCommands", () => ({}));
vi.mock("../../state/project-grouping", () => ({}));
vi.mock("../layout/workspace/workspace-selection-store", () => ({}));
vi.mock("@t3tools/shared/projectScripts", () => ({}));
vi.mock("../../components/ui/ScreenScrollView", () => ({}));
vi.mock("../../state/workspace", () => ({}));
vi.mock("../../state/shell", () => ({}));
vi.mock("../../state/new-task-draft-key", () => ({}));
vi.mock("../../state/pending-thread-creation", () => ({}));
vi.mock("../../state/recover-failed-thread-draft", () => ({}));
vi.mock("../../state/query", () => ({}));
vi.mock("../../state/use-vcs-action-state", () => ({}));
vi.mock("../../state/vcs", () => ({}));
vi.mock("../../components/ui/EmptyState", () => ({}));
vi.mock("../../lib/scopedEntities", () => ({}));
vi.mock("../../lib/useDelayedStatus", () => ({}));
vi.mock("./floating-working-status", () => ({}));
vi.mock("@t3tools/client-runtime/environment", () => ({}));
vi.mock("../../state/entities", () => ({}));
vi.mock("../../native/native-glass", () => ({}));
vi.mock("../connection/connectionTone", () => ({}));
vi.mock("../connection/environmentStatusText", () => ({}));
vi.mock("../../state/use-remote-environment-registry", () => ({}));
vi.mock("../../state/use-terminal-session", () => ({}));
vi.mock("../../lib/uuid", () => ({}));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({}));
vi.mock("../../state/session", () => ({}));
vi.mock("../../state/use-thread-detail", () => ({}));
vi.mock("../../state/use-thread-selection", () => ({}));
vi.mock("./GitActionProgressOverlay", () => ({}));
vi.mock("../terminal/terminalMenu", () => ({}));
vi.mock("../terminal/terminalLaunchContext", () => ({}));
vi.mock("./ThreadDetailScreen", () => ({}));
vi.mock("./thread-route-state", () => ({}));
vi.mock("./NewTaskDraftRouteScreen", () => ({}));
vi.mock("./git/GitOverviewSheet", () => ({}));
vi.mock("../../state/use-atom-command", () => ({}));
vi.mock("../../state/use-selected-thread-git-actions", () => ({}));
vi.mock("../../state/use-selected-thread-git-state", () => ({}));
vi.mock("../../state/use-selected-thread-requests", () => ({}));
vi.mock("../../state/use-selected-thread-worktree", () => ({}));
vi.mock("../../state/use-thread-composer-state", () => ({}));
vi.mock("@t3tools/client-runtime/state/thread-relationships", () => ({}));
vi.mock("@t3tools/client-runtime/state/thread-workflows", () => ({}));
vi.mock("../../state/threads", () => ({
  environmentThreadShells: { environmentThreadIndexAtom: (env: string) => env },
  retainPrewarmedEnvironmentThreads: mocks.open,
}));
vi.mock("@effect/atom-react", async () => ({
  RegistryContext: (await import("react")).createContext({
    get: () => mocks.shells,
    subscribe: (_index: unknown, changed: () => void) => {
      mocks.changed = changed;
      return () => {
        mocks.changed = () => {};
      };
    },
  }),
}));
vi.mock("@t3tools/client-runtime/state/threads", () => ({}));
vi.mock("./threadContentPresentation", () => ({}));
vi.mock("../layout/AdaptiveWorkspaceLayout", () => ({}));
vi.mock("../files/thread-file-navigator-pane", () => ({}));
vi.mock("../layout/workspace-inspector-sheet", () => ({}));
vi.mock("../layout/inspector-panes", () => ({}));
vi.mock("./thread-route-hydration", () => ({}));
vi.mock("./usePrewarmThreadSubagents", () => ({}));
vi.mock("@t3tools/client-runtime/state/resume-thread", () => ({}));
vi.mock("../layout/workspace/useAndroidWorkspaceNavigation", () => ({
  useWorkspaceBackNavigation: () => vi.fn(),
}));
vi.mock("../settings/settings-navigation", () => ({}));
vi.mock("./thread-inspector-header", () => ({}));
vi.mock("./thread-inspector-preview", () => ({}));
vi.mock("./useStartSideChat", () => ({}));
vi.mock("./useThreadStatusAnnouncements", () => ({}));
vi.mock("./thread-inspector-navigation", () => ({}));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({}));

it("returns from a pane before a pushed child and leaves only the main thread to the drawer", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const closePane = vi.fn();
  const release = vi.fn();
  const register = vi.fn((_target: MagpieThreadSwipeTarget) => release);
  const parent = { environmentId: "env", threadId: "parent" };
  const current = { name: "Thread", key: "current" };
  function Probe(props: Parameters<typeof useMagpieThreadSwipe>[0]) {
    useMagpieThreadSwipe(props);
    return null;
  }
  const render = (pane: boolean, direct = false, enabled = true) => {
    act(() =>
      root.render(
        <MagpieThreadSwipeContext value={register}>
          <Probe
            enabled={enabled}
            closePane={pane ? closePane : undefined}
            returnToThread={undefined}
            parent={direct ? parent : null}
          />
        </MagpieThreadSwipeContext>,
      ),
    );
    return register.mock.lastCall?.[0].back;
  };
  try {
    mocks.routes = [{ name: "Thread", key: "parent" }, current];
    render(true)?.();
    expect(closePane).toHaveBeenCalledOnce();
    expect(mocks.navigation.goBack).not.toHaveBeenCalled();
    expect(mocks.navigation.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: false });
    const back = render(false);
    expect(mocks.navigation.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: true });
    back?.();
    expect(mocks.navigation.goBack).toHaveBeenCalledOnce();
    mocks.navigation.isFocused.mockReturnValueOnce(false);
    back?.();
    expect(mocks.navigation.goBack).toHaveBeenCalledOnce();
    mocks.routes = [{ name: "Home", key: "home" }, current];
    render(false, true)?.();
    expect(mocks.navigation.dispatch).toHaveBeenCalledWith({ name: "Thread", params: parent });
    expect(render(false)).toBeNull();
    render(false, false, false);
    expect(release).toHaveBeenCalledTimes(register.mock.calls.length);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

describe("thread opening fallback", () => {
  it.each([true, false])(
    "uses the lightweight inline fallback only in Magpie (embedded %s)",
    (embedded) => {
      vi.clearAllMocks();
      mocks.embeddedMode = embedded ? "magpie-omni" : undefined;
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
      using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
      const container = document.createElement("div");
      const root = createRoot(container);
      using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
      act(() => root.render(<OpeningThreadLoadingScreen />));
      if (embedded) {
        expect(mocks.native).not.toHaveBeenCalled();
        expect(mocks.branded).not.toHaveBeenCalled();
        expect(container.querySelector("[data-brand]")).toBeNull();
        expect(container.textContent).not.toContain("Opening thread");
        expect(container.querySelector("[data-inline-header]")).not.toBeNull();
        expect(container.querySelector('[role="progressbar"]')).not.toBeNull();
      } else {
        expect(mocks.native).toHaveBeenCalledOnce();
        expect(mocks.branded).toHaveBeenCalledOnce();
      }
    },
  );
});

it("keeps cached Magpie threads or waits for their host without masking unrelated missing environments", () => {
  const embed = { embeddedMode: "magpie-omni", environmentId: "host" } as const;
  expect(pendingHostThreadRoute(embed, "host", false, true)).toBe("keep");
  expect(pendingHostThreadRoute(embed, "host", false, false)).toBe("wait");
  expect(pendingHostThreadRoute(embed, "host", false, false, true)).toBe("unreachable");
  expect(pendingHostThreadRoute(embed, "host", false, true, true)).toBe("keep");
  expect(pendingHostThreadRoute(embed, "host", true, false, true)).toBeNull();
  expect(pendingHostThreadRoute(embed, "other", false, false)).toBeNull();
  expect(pendingHostThreadRoute(embed, "host", true, true)).toBeNull();
  expect(
    pendingHostThreadRoute({ ...embed, embeddedMode: "standalone" }, "host", false, false),
  ).toBeNull();
});

function RecentHarness(props: Parameters<typeof usePrewarmRecentThreads>[0]) {
  usePrewarmRecentThreads(props);
  return null;
}
it("bounds recent prewarming, batches streaming updates and releases on focus or scope changes", async () => {
  const { EnvironmentId, ThreadId } =
    await vi.importActual<typeof import("@t3tools/contracts")>("@t3tools/contracts");
  const DateTime = await import("effect/DateTime");
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.open.mockClear();
  using _cleanup = {
    [Symbol.dispose]: () => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    },
  };
  const root = createRoot(document.createElement("div"));
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  mocks.shells = new Map(
    Array.from({ length: 10 }, (_, i) => [
      String(i),
      { id: String(i), updatedAt: DateTime.makeUnsafe(i) },
    ]),
  );
  const render = (enabled = true, env = "env") =>
    act(() =>
      root.render(
        <RecentHarness
          enabled={enabled}
          environmentId={EnvironmentId.make(env)}
          threadId={ThreadId.make("9")}
        />,
      ),
    );
  const release = vi.fn();
  mocks.open.mockReturnValue(release);
  render(false);
  act(() => vi.advanceTimersByTime(1000));
  expect(mocks.open).not.toHaveBeenCalled();
  render();
  act(() => vi.advanceTimersByTime(349));
  expect(mocks.open).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(mocks.open).toHaveBeenCalledExactlyOnceWith("env", ["8", "7"], 4, expect.anything());
  act(() => vi.advanceTimersByTime(250));
  expect(mocks.open).toHaveBeenLastCalledWith("env", ["8", "7", "6", "5"], 4, expect.anything());
  for (let update = 0; update < 100; update++) {
    mocks.shells.set("new", { id: "new", updatedAt: DateTime.makeUnsafe(100 + update) });
    mocks.changed();
  }
  expect(vi.getTimerCount()).toBe(1);
  act(() => vi.advanceTimersByTime(500));
  expect(mocks.open).toHaveBeenCalledTimes(3);
  expect(mocks.open).toHaveBeenLastCalledWith("env", ["new", "8", "7", "6"], 4, expect.anything());
  expect(release).not.toHaveBeenCalled();
  render(false);
  expect(release).toHaveBeenCalledOnce();
  render();
  act(() => vi.advanceTimersByTime(350));
  render(true, "other");
  expect(release).toHaveBeenCalledTimes(2);
  act(() => vi.advanceTimersByTime(350));
  act(() => root.render(null));
  expect(release).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(0);
});
