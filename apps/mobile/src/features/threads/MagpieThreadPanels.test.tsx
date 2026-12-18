import * as DateTime from "effect/DateTime";
import { MagpieBottomInsetHandledContext } from "./MagpieEmbedContext";
import { createMagpieEmbedConfig } from "../../connection/magpieEmbedConfig";
import { act, use, type ComponentProps, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";
import { MagpieTerminalDrawer } from "./MagpieTerminalDrawer";
import { ThreadRouteScreen } from "./ThreadRouteScreen";
import { MagpieSubagentSidePane } from "./MagpieSubagentSidePane";
import { SubscriptionUsageCoordinator } from "../../widgets/SubscriptionUsageCoordinator";

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  confirm: vi.fn(),
  review: vi.fn(),
  quickAction: vi.fn(),
  openPr: vi.fn(),
  thread: vi.fn<() => unknown>(() => null),
  projection: vi.fn<() => unknown>(() => null),
  links: vi.fn<() => unknown[]>(() => []),
  insets: { top: 0, right: 0, bottom: 0, left: 0 },
  uuidSequence: 0,
  canvas: "#FFFFFF",
  canOperate: true,
  canRead: true,
  embed: {
    embeddedMode: "magpie-omni",
    bottomTabInset: 0,
    permissions: { terminal: true, actions: true, readOnly: false },
  },
  write: vi.fn(async () => ({ _tag: "Success" })),
  close: vi.fn(async () => ({ _tag: "Success" })),
  reportGrid: vi.fn(),
  createSession: vi.fn(),
  mount: vi.fn(),
  driver: vi.fn(() => ({})),
  surface: vi.fn(),
  route: vi.fn(),
  insetHandled: vi.fn(),
  keyboard: { height: { value: 0 }, progress: { value: 0 } },
  session: {
    status: "running",
    version: 1,
    buffer: "real terminal output",
    output: {},
    grid: { cols: 80, rows: 24 },
    error: null,
  },
  known: {
    sessions: [
      {
        target: { terminalId: "term-1" },
        state: {
          summary: {
            cwd: "/existing",
            worktreePath: null,
            label: "Shell",
            hasRunningSubprocess: false,
          },
          status: "running",
          hasRunningSubprocess: false,
          updatedAt: null,
        },
      },
    ],
    isPending: false,
    error: null as string | null,
  },
  pending: null as null | { cwd: string; worktreePath: string | null; initialInput: string },
  widgetRead: vi.fn(),
  sidebar: vi.fn(),
  selectTab: vi.fn(),
  compose: vi.fn(),
  menu: vi.fn(),
}));
vi.mock("./MagpiePanelIcon", () => ({ MagpiePanelIcon: () => null }));
vi.mock("./thread-inspector-navigation", async () => ({
  ThreadInspectorNavigationContext: (await import("react")).createContext(null),
}));
vi.mock("./use-visible-second-clock", () => ({ useVisibleSecondClock: () => 1000 }));
vi.mock("react-native", () => ({
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => true,
    addEventListener: () => ({ remove() {} }),
  },
  Animated: {
    Value: class {
      setValue() {}
      stopAnimation() {}
    },
    View: ({
      children,
      style,
      testID,
    }: {
      children: ReactNode;
      style: object;
      testID?: string;
    }) => (
      <div data-testid={testID} style={{ ...style, transform: undefined }}>
        {children}
      </div>
    ),
    timing: () => ({
      start: (callback?: (state: { finished: boolean }) => void) => callback?.({ finished: true }),
    }),
    spring: () => ({
      start: (callback?: (state: { finished: boolean }) => void) => callback?.({ finished: true }),
    }),
  },
  Platform: { OS: "ios" },
  PanResponder: { create: () => ({ panHandlers: {} }) },
  useWindowDimensions: () => ({ height: 800, width: 400 }),
  View: ({
    children,
    style,
    className,
    accessibilityRole,
    accessibilityValue,
    testID,
  }: {
    children?: ReactNode;
    style?: object;
    className?: string;
    accessibilityRole?: string;
    accessibilityValue?: { now?: number };
    testID?: string;
  }) => (
    <div
      data-testid={testID}
      style={style}
      className={className}
      role={accessibilityRole}
      aria-valuenow={accessibilityValue?.now}
    >
      {children}
    </div>
  ),
  TextInput: ({
    value,
    onChangeText,
    accessibilityLabel,
  }: {
    value: string;
    onChangeText: (text: string) => void;
    accessibilityLabel: string;
  }) => (
    <input
      aria-label={accessibilityLabel}
      value={value}
      onChange={(event) => onChangeText(event.target.value)}
    />
  ),
  ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Pressable: ({
    children,
    accessibilityLabel,
    onPress,
    disabled,
    style,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
    onPress?: () => void;
    disabled?: boolean;
    style?: object;
  }) => (
    <button aria-label={accessibilityLabel} onClick={onPress} disabled={disabled} style={style}>
      {children}
    </button>
  ),
}));
vi.mock("react-native-keyboard-controller", () => ({
  useReanimatedKeyboardAnimation: () => mocks.keyboard,
}));
vi.mock("react-native-reanimated", () => ({
  useAnimatedStyle: (style: () => object) => style(),
  default: {
    View: ({
      children,
      style,
      testID,
    }: {
      children?: ReactNode;
      style?: object;
      testID?: string;
    }) => (
      <div style={style} data-testid={testID}>
        {children}
      </div>
    ),
  },
  SlideInRight: { duration: () => ({ reduceMotion: () => ({}) }) },
  SlideOutRight: { duration: () => ({ reduceMotion: () => ({}) }) },
  ReduceMotion: { System: "system" },
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Menu", () => ({
  Menu: (props: unknown) => {
    mocks.menu(props);
    return null;
  },
}));
vi.mock("../layout/adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({
    setPrimarySidebarVisible: mocks.sidebar,
    openWorkspaceTab: mocks.selectTab,
    startNewTask: mocks.compose,
  }),
}));
vi.mock("./magpieTheme", () => ({ useMagpieCanvasColor: () => mocks.canvas }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => mocks.insets }));
vi.mock("./MagpieEmbedContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./MagpieEmbedContext")>()),
  useMagpieEmbed: () => mocks.embed,
}));
vi.mock("@effect/atom-react", () => ({
  useAtomMount: (value: unknown) => mocks.mount(value),
  useAtomValue: () => {
    mocks.widgetRead();
    throw new Error("Widget must not mount in Magpie");
  },
}));
vi.mock("../../state/session", () => ({
  useEnvironmentScope: (_environment: unknown, scope: string) =>
    scope.includes("operate") ? mocks.canOperate : mocks.canRead,
  readEnvironmentScope: () => mocks.canOperate,
}));
vi.mock("../../state/terminal", () => ({
  terminalEnvironment: {
    write: "write",
    close: "close",
    createSession: (options: unknown) => {
      mocks.createSession(options);
      return { driver: mocks.driver, reportGridSize: mocks.reportGrid };
    },
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: string) => (command === "write" ? mocks.write : mocks.close),
}));
vi.mock("../../state/use-terminal-session", () => ({
  useKnownTerminalSessions: () => mocks.known,
  useAttachedTerminalSession: () => mocks.session,
}));
vi.mock("../terminal/nativeTerminalModule", () => ({ supportsNativeTerminalOutput: () => true }));
vi.mock("../terminal/terminalLaunchContext", () => ({
  takePendingTerminalLaunch: () => mocks.pending,
}));
vi.mock("../terminal/NativeTerminalSurface", () => ({
  TerminalSurface: (props: unknown) => {
    mocks.surface(props);
    return <pre>{mocks.session.buffer}</pre>;
  },
}));
vi.mock("./thread-inspector-preview", () => ({
  InspectorContentScope: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("./thread-preview-route", () => ({
  ThreadPreviewRoute: ({
    environmentId,
    threadId,
    children,
  }: {
    environmentId: string;
    threadId: string;
    children: (route: object) => ReactNode;
  }) => children({ name: "Thread", key: threadId, params: { environmentId, threadId } }),
}));
vi.mock("./ThreadRouteScreen", () => ({
  ThreadRouteScreen: (props: unknown) => {
    mocks.route(props);
    mocks.insetHandled(use(MagpieBottomInsetHandledContext));
    return <div>Real child route</div>;
  },
}));
vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    themeId: "default",
    themeAppearance: "light",
    appearance: { terminalFontSize: 13 },
    setTerminalFontSize: vi.fn(),
  }),
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: mocks.navigate }),
}));
vi.mock("../../lib/clock", () => ({ useNowMinuteMs: () => 0 }));
vi.mock("../../lib/uuid", () => ({
  uuidv4: () => `test-unique-id-${++mocks.uuidSequence}`,
}));
vi.mock("expo-clipboard", () => ({ getStringAsync: vi.fn(async () => "clipboard") }));
vi.mock("../terminal/terminalTheme", () => ({
  getMobileTerminalTheme: () => ({ background: "white" }),
}));
vi.mock("../../components/ui/Dialog", () => ({ confirm: mocks.confirm, alert: vi.fn() }));
vi.mock("../../lib/copyTextWithHaptic", () => ({ tryCopyTextWithHaptic: vi.fn() }));
vi.mock("../../native/useOpenPullRequest", () => ({ useOpenPullRequest: () => mocks.openPr }));
vi.mock("../../state/use-thread-selection", () => ({
  useThreadSelection: () => ({
    selectedThread: mocks.thread(),
    selectedThreadProject: null,
    selectedEnvironmentRuntime: null,
  }),
}));
vi.mock("../../state/use-thread-detail", () => ({
  useSelectedThreadProjection: () => mocks.projection(),
}));
vi.mock("../../state/entities", () => ({
  useSideChats: () => [],
  useQuietThreadShell: () => null,
  useServerConfigs: () => new Map(),
}));
vi.mock("../../state/thread-repository-pins", () => ({ useThreadRepositoryPins: () => [] }));
vi.mock("../../state/preview", () => ({ useThreadServerBrowserTabs: () => ({ tabs: [] }) }));
vi.mock("../../state/device", () => ({ useThreadDevicePreviewCount: () => 0 }));
vi.mock("../../state/query", () => ({ useEnvironmentQuery: () => ({ data: null }) }));
vi.mock("../../state/server", () => ({ serverEnvironment: { scheduledTasksLive: () => null } }));
vi.mock("./LinkedPullRequestList", () => ({ useLinkedPullRequestLines: () => mocks.links() }));
vi.mock("./ThreadGitControls", () => ({
  useThreadGitControlModel: () => ({
    canWriteSourceControl: true,
    quickAction: { disabled: false, label: "Commit", kind: "run_action", action: "commit" },
    quickActionIcon: "git.commit",
    runQuickAction: mocks.quickAction,
    openReview: mocks.review,
    openGitInspector: vi.fn(),
    openExistingPr: vi.fn(),
    runActionWithPrompt: vi.fn(),
  }),
}));
vi.mock("../../connection/catalog", () => ({ environmentCatalog: {} }));
vi.mock("../../state/presentation", () => ({ environmentPresentations: {} }));
vi.mock("../../widgets/publishAgentActivityWidget", () => ({}));
vi.mock("../../widgets/publishSubscriptionUsage", () => ({}));
vi.mock("../../widgets/subscriptionUsageSnapshot", () => ({}));
vi.mock("../../widgets/widgetTheme", () => ({}));
vi.mock("expo-linking", () => ({}));

function setup(element: ReactNode) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(element));
  return {
    container,
    rerender: (next: ReactNode) => act(() => root.render(next)),
    [Symbol.dispose]() {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}
function reset() {
  vi.clearAllMocks();
  mocks.insets = { top: 0, right: 0, bottom: 0, left: 0 };
  mocks.embed.bottomTabInset = 0;
  mocks.keyboard.height.value = 0;
  mocks.keyboard.progress.value = 0;
  mocks.uuidSequence = 0;
  mocks.canvas = "#FFFFFF";
  mocks.canOperate = true;
  mocks.canRead = true;
  mocks.embed.permissions = { terminal: true, actions: true, readOnly: false };
  mocks.known.error = null;
  mocks.pending = null;
  mocks.known.isPending = false;
  mocks.thread.mockReturnValue(null);
  mocks.projection.mockReturnValue(null);
  mocks.links.mockReturnValue([]);
}
const agents = [
  {
    id: "a",
    childThreadId: "child-a",
    title: "First child",
    prompt: "First task",
    status: "running",
  },
  {
    id: "b",
    childThreadId: "child-b",
    title: "Second child",
    prompt: "Second task",
    status: "completed",
  },
  { id: "c", childThreadId: null, title: "No thread", prompt: "No target", status: "pending" },
].map((agent) => ({
  ...agent,
  model: null,
  result: null,
  startedAt: null,
  completedAt: null,
  updatedAt: DateTime.makeUnsafe(0),
})) as unknown as ComponentProps<typeof MagpieSubagentSidePane>["subagents"];

describe("Magpie thread panels", () => {
  it.each([
    { top: 0, canvas: "#FFFFFF", background: "rgb(255, 255, 255)" },
    { top: 59, canvas: "#0A0A0A", background: "rgb(10, 10, 10)" },
  ])(
    "extends the $canvas subagent pane behind a $top-point safe area",
    ({ top, canvas, background }) => {
      reset();
      mocks.insets.top = top;
      mocks.canvas = canvas;
      using screen = setup(
        <MagpieSubagentSidePane
          environmentId="env"
          childThreadId="child-a"
          subagents={agents}
          onSelect={vi.fn()}
          onMaximize={vi.fn()}
          onClose={vi.fn()}
          renderThread={() => <div>Child content</div>}
        />,
      );
      const overlay = screen.container.firstElementChild as HTMLElement;
      const backdrop = overlay.firstElementChild as HTMLElement;
      const pane = backdrop.nextElementSibling as HTMLElement;
      const header = pane.firstElementChild as HTMLElement;
      expect(overlay.style.position).toBe("absolute");
      expect(overlay.style.top).toBe("0px");
      expect(overlay.style.bottom).toBe("0px");
      expect(backdrop.style.inset).toBe("0px");
      expect(pane.style.top).toBe("0px");
      expect(pane.style.bottom).toBe("0px");
      expect(pane.style.width).toBe("88%");
      expect(pane.style.backgroundColor).toBe(background);
      expect(header.style.paddingTop).toBe(`${top}px`);
      expect(header.style.height).toBe(`${44 + top}px`);
    },
  );
  it.each([
    { bottom: 0, bottomTabInset: 0, keyboard: 0 },
    { bottom: 34, bottomTabInset: 96, keyboard: 0 },
    { bottom: 34, bottomTabInset: 20, keyboard: 0 },
    { bottom: 34, bottomTabInset: 96, keyboard: 460 },
  ])(
    "anchors the terminal above bottom=$bottom, host=$bottomTabInset and keyboard=$keyboard",
    ({ bottom, bottomTabInset, keyboard }) => {
      reset();
      mocks.keyboard.height.value = -keyboard;
      mocks.keyboard.progress.value = keyboard ? 1 : 0;
      mocks.insets.bottom = bottom;
      mocks.embed.bottomTabInset = bottomTabInset;
      using screen = setup(
        <MagpieTerminalDrawer
          environmentId={"env" as never}
          threadId={"thread" as never}
          terminalId="term-1"
          cwd="/project"
          worktreePath={null}
          onSelect={vi.fn()}
          onClose={vi.fn()}
        />,
      );
      const drawer = screen.container.querySelector<HTMLElement>(
        '[data-testid="magpie-terminal-drawer"]',
      )!;
      expect(drawer.style.position).toBe("absolute");
      expect(drawer.style.bottom).toBe(`${keyboard}px`);
      expect(drawer.style.height).toBe(`${Math.min(352, 800 - 44 - keyboard)}px`);
      expect(drawer.style.paddingBottom).toBe(
        `${keyboard ? 0 : Math.max(bottom, bottomTabInset)}px`,
      );
      expect(drawer.style.backgroundColor).toBe("white");
      expect(screen.container.textContent).toContain("real terminal output");
    },
  );
  it("hosts the real child route without an AppBar, switches siblings, maximizes and dismisses", () => {
    reset();
    const onSelect = vi.fn(),
      onMaximize = vi.fn(),
      onClose = vi.fn();
    const props = {
      environmentId: "env",
      childThreadId: "child-a",
      subagents: agents,
      onSelect,
      onMaximize,
      onClose,
      renderThread: (
        route: Parameters<ComponentProps<typeof MagpieSubagentSidePane>["renderThread"]>[0],
      ) => (
        <ThreadRouteScreen route={route} inspectorPresentation={{ onClose }} hideInspectorHeader />
      ),
    };
    using screen = setup(<MagpieSubagentSidePane {...props} />);
    expect(mocks.insetHandled).toHaveBeenLastCalledWith(false);
    expect(mocks.route.mock.lastCall![0]).toMatchObject({
      hideInspectorHeader: true,
      route: { params: { environmentId: "env", threadId: "child-a" } },
    });
    const button = (label: string) =>
      screen.container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
    expect(button("Previous subagent").disabled).toBe(true);
    act(() => button("Next subagent").click());
    expect(onSelect).toHaveBeenCalledWith("child-b");
    act(() => button("Maximize thread").click());
    expect(onMaximize).toHaveBeenCalledOnce();
    act(() => button("Close subagent").click());
    expect(onClose).toHaveBeenCalledOnce();
    screen.rerender(<MagpieSubagentSidePane {...props} childThreadId="child-b" />);
    expect(button("Next subagent").disabled).toBe(true);
    expect(mocks.route.mock.lastCall![0]).toMatchObject({
      route: { params: { threadId: "child-b" } },
    });
  });
  it("uses the official terminal driver, preserves checkout identity and passes input/resize through", () => {
    reset();
    const onSelect = vi.fn(),
      onClose = vi.fn();
    using screen = setup(
      <MagpieTerminalDrawer
        environmentId={"env" as never}
        threadId={"thread" as never}
        terminalId="term-1"
        cwd="/thread-worktree"
        worktreePath="/thread-worktree"
        onSelect={onSelect}
        onClose={onClose}
      />,
    );
    expect(mocks.driver).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "attached",
        input: expect.objectContaining({ cwd: "/existing", worktreePath: null }),
      }),
    );
    const surface = mocks.surface.mock.lastCall![0];
    expect(surface).toMatchObject({ readOnly: false, buffer: "real terminal output" });
    act(() => surface.onInput("pwd\n"));
    expect(mocks.write).toHaveBeenCalledWith({
      environmentId: "env",
      input: { threadId: "thread", terminalId: "term-1", data: "pwd\n" },
    });
    surface.onResize({ cols: 100, rows: 30 });
    expect(mocks.reportGrid).toHaveBeenCalledWith({ cols: 100, rows: 30 });
    act(() =>
      screen.container
        .querySelector<HTMLButtonElement>('[aria-label="Open new terminal"]')!
        .click(),
    );
    expect(onSelect).toHaveBeenCalled();
    act(() =>
      screen.container
        .querySelector<HTMLButtonElement>('[aria-label="Close terminal drawer"]')!
        .click(),
    );
    expect(onClose).toHaveBeenCalledOnce();
    mocks.canOperate = false;
    act(() => surface.onInput("blocked"));
    expect(mocks.write).toHaveBeenCalledTimes(1);
  });
  it("registers the animated terminal dismissal and clears it on unmount", () => {
    reset();
    const registerDismiss = vi.fn();
    const onClose = vi.fn();
    const screen = setup(
      <MagpieTerminalDrawer
        environmentId={"env" as never}
        threadId={"thread" as never}
        terminalId="term-1"
        cwd="/thread-worktree"
        worktreePath="/thread-worktree"
        onSelect={vi.fn()}
        onClose={onClose}
        onRegisterDismiss={registerDismiss}
      />,
    );
    try {
      expect(registerDismiss.mock.lastCall?.[0]).toBeTypeOf("function");
      act(() => registerDismiss.mock.lastCall?.[0]());
      expect(onClose).toHaveBeenCalledOnce();
    } finally {
      screen[Symbol.dispose]();
    }
    expect(registerDismiss).toHaveBeenLastCalledWith(null);
  });
  it("consumes staged script input and preserves an explicit project-checkout location", () => {
    reset();
    mocks.pending = { cwd: "/project", worktreePath: null, initialInput: "vp test\r" };
    using screen = setup(
      <MagpieTerminalDrawer
        environmentId={"env" as never}
        threadId={"thread" as never}
        terminalId="term-1"
        cwd="/worktree"
        worktreePath="/worktree"
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(mocks.createSession).toHaveBeenCalledWith(
      expect.objectContaining({ initialInput: "vp test\r" }),
    );
    expect(mocks.driver).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ cwd: "/project", worktreePath: null }),
      }),
    );
    expect(screen.container.textContent).toContain("real terminal output");
  });
  it("mounts the active terminal even when metadata fails", () => {
    reset();
    mocks.known.error = "offline";
    using screen = setup(
      <MagpieTerminalDrawer
        environmentId={"env" as never}
        threadId={"thread" as never}
        terminalId="term-1"
        cwd="/project"
        worktreePath={null}
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.container.textContent).toContain("Could not load terminals");
    expect(mocks.createSession).toHaveBeenCalledOnce();
  });
  it("observes read-only terminals and does not operate with revoked host permissions", () => {
    reset();
    mocks.embed.permissions.readOnly = true;
    using screen = setup(
      <MagpieTerminalDrawer
        environmentId={"env" as never}
        threadId={"thread" as never}
        terminalId="term-1"
        cwd="/project"
        worktreePath={null}
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(mocks.driver).toHaveBeenCalledWith({ kind: "observing" });
    const surface = mocks.surface.mock.lastCall![0];
    expect(surface.readOnly).toBe(true);
    surface.onInput("blocked");
    expect(mocks.write).not.toHaveBeenCalled();
    expect(
      screen.container.querySelector<HTMLButtonElement>('[aria-label="Open new terminal"]')!
        .disabled,
    ).toBe(true);
    expect(mocks.createSession.mock.lastCall![0].canOperate()).toBe(false);
  });
  it("attaches immediately while terminal metadata is still pending", () => {
    reset();
    mocks.known.isPending = true;
    using screen = setup(
      <MagpieTerminalDrawer
        environmentId={"env" as never}
        threadId={"thread" as never}
        terminalId="term-1"
        cwd="/project"
        worktreePath={null}
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(mocks.createSession).toHaveBeenCalledOnce();
    expect(screen.container.textContent).toContain("real terminal output");
    expect(screen.container.textContent).not.toContain("Loading terminals");
  });
  it("renders independent split surfaces up to the group limit", () => {
    reset();
    using errors = vi.spyOn(console, "error");
    using screen = setup(
      <MagpieTerminalDrawer
        environmentId={"env" as never}
        threadId={"thread" as never}
        terminalId="term-1"
        cwd="/project"
        worktreePath={null}
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const horizontal = () =>
      screen.container.querySelector<HTMLButtonElement>(
        '[aria-label="Split terminal horizontally"]',
      )!;
    act(() => horizontal().click());
    expect(screen.container.querySelectorAll("pre")).toHaveLength(2);
    act(() =>
      screen.container
        .querySelector<HTMLButtonElement>('[aria-label="Split terminal vertically"]')!
        .click(),
    );
    expect(screen.container.querySelectorAll("pre")).toHaveLength(3);
    act(() => horizontal().click());
    expect(screen.container.querySelectorAll("pre")).toHaveLength(4);
    expect(horizontal().disabled).toBe(true);
    expect(mocks.createSession).toHaveBeenCalledTimes(4);
    const terminalIds = mocks.createSession.mock.calls.map(
      ([options]) => options.target.terminalId,
    );
    expect(new Set(terminalIds).size).toBe(4);
    expect(errors).not.toHaveBeenCalled();
  });
  it("confirms history deletion and leaves an actionable empty state after the last close", async () => {
    reset();
    using screen = setup(
      <MagpieTerminalDrawer
        environmentId={"env" as never}
        threadId={"thread" as never}
        terminalId="term-1"
        cwd="/project"
        worktreePath={null}
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    act(() =>
      screen.container.querySelector<HTMLButtonElement>('[aria-label="Close terminal"]')!.click(),
    );
    expect(mocks.close).not.toHaveBeenCalled();
    await act(async () => mocks.confirm.mock.lastCall![0].onConfirm());
    expect(mocks.close).toHaveBeenCalledWith({
      environmentId: "env",
      input: { threadId: "thread", terminalId: "term-1", deleteHistory: true },
    });
    expect(screen.container.querySelector("pre")).toBeNull();
    expect(screen.container.textContent).toContain("No terminal sessions for this thread yet.");
    act(() =>
      [...screen.container.querySelectorAll("button")]
        .find((button) => button.textContent === "New Terminal")!
        .click(),
    );
    expect(screen.container.querySelector("pre")).not.toBeNull();
  });
  it("mounts native dictation for writable sessions without requiring terminal access", async () => {
    reset();
    const start = vi.fn(),
      stop = vi.fn(),
      cancel = vi.fn(),
      remove = vi.fn();
    const subscribe = vi.fn(() => ({ remove }));
    const config = createMagpieEmbedConfig(
      {} as Parameters<typeof createMagpieEmbedConfig>[0],
      {
        hostId: "host",
        environmentId: "env",
        permissions: { readOnly: false, actions: true, terminal: false },
        generation: 1,
        bottomTabInset: 0,
      } as Parameters<typeof createMagpieEmbedConfig>[1],
      {
        dictation: { start, stop, cancel, subscribe },
      } as unknown as Parameters<typeof createMagpieEmbedConfig>[2],
    );
    expect(config.embeddedMode).toBe("magpie-omni");
    expect(config.dictationAdapter).toBeDefined();
    await config.dictationAdapter!.start({ requestId: "voice-1", locale: "zh-CN" });
    await config.dictationAdapter!.stop("voice-1");
    await config.dictationAdapter!.cancel("voice-1");
    const unsubscribe = config.dictationAdapter!.subscribe(vi.fn());
    unsubscribe();
    expect(start).toHaveBeenCalledWith("voice-1", "zh-CN");
    expect(stop).toHaveBeenCalledWith("voice-1");
    expect(cancel).toHaveBeenCalledWith("voice-1");
    expect(remove).toHaveBeenCalledOnce();
  });
  it("does not mount or publish standalone widgets in the embedded session", () => {
    reset();
    using screen = setup(<SubscriptionUsageCoordinator />);
    expect(screen.container.textContent).toBe("");
    expect(mocks.widgetRead).not.toHaveBeenCalled();
  });
});
