import { ThreadListV2Row } from "../../threads/thread-list-v2-items";
import { ThreadListFilters } from "../../home/ThreadListFilters";
import {
  getThreadListV2RowAppearance,
  threadListV2ProviderPlacement,
  threadListV2EnvironmentLabel,
} from "../../threads/thread-list-v2-row-appearance";
import type { MobileThemeVariables } from "../../../lib/mobileTheme";
import { act, use, useLayoutEffect, type ContextType, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  deviceType: vi.fn(() => "phone"),
  keyboardHeight: vi.fn(() => 0),
  clearance: vi.fn(),
  prefetch: vi.fn(),
  setOptions: vi.fn(),
  navigate: vi.fn(),
  dispatch: vi.fn(),
  select: vi.fn(),
  compose: vi.fn(),
  nativeDock: vi.fn(),
  nativeTabs: vi.fn(),
  homeVisible: vi.fn(),
  header: vi.fn(),
  route: vi.fn(),
  openSettings: vi.fn(),
  scopedNavigation: vi.fn(),
}));
vi.mock("@react-navigation/elements", async () => ({
  HeaderHeightContext: (await import("react")).createContext(0),
}));
vi.mock("@react-navigation/native", async () => {
  const React = await import("react");
  const { createRequire } = await import("node:module");
  const { pathToFileURL } = await import("node:url");
  const require = createRequire(import.meta.url);
  const entry = pathToFileURL(
    require.resolve("@react-navigation/core", {
      paths: [require.resolve("@react-navigation/native")],
    }),
  );
  // Load the shipped hook directly: the native barrel also loads Flow-only platform modules.
  const { useRoute } = await import(/* @vite-ignore */ new URL("./useRoute.js", entry).href);
  const { NavigationRouteContext } = await import(
    /* @vite-ignore */ new URL("./NavigationProvider.js", entry).href
  );
  const Context = React.createContext({
    setOptions: mocks.setOptions,
    navigate: mocks.navigate,
    dispatch: mocks.dispatch,
  });
  return {
    NavigationContext: Context,
    NavigationRouteContext: NavigationRouteContext,
    ...(await import(
      /* @vite-ignore */ pathToFileURL(
        require.resolve("@react-navigation/routers", {
          paths: [require.resolve("@react-navigation/native")],
        }),
      ).href
    )),
    useRoute,
    useNavigation: () => React.use(Context),
  };
});
vi.mock("react-native", () => ({
  ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({
    onPress,
    accessibilityLabel,
    accessibilityState,
    children,
  }: {
    onPress: () => void;
    accessibilityLabel: string;
    accessibilityState?: { selected?: boolean };
    children: ReactNode;
  }) => (
    <button
      aria-label={accessibilityLabel}
      aria-pressed={accessibilityState?.selected}
      onClick={onPress}
    >
      {children}
    </button>
  ),
  View: ({ children, className }: { children?: ReactNode; className?: string }) => (
    <div className={className}>{children}</div>
  ),
  Platform: {
    OS: "ios",
    get isPad() {
      return mocks.deviceType() === "pad";
    },
  },
  Keyboard: { dismiss: vi.fn() },
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
  TextInput: ({
    value,
    onChangeText,
  }: {
    value: string;
    onChangeText: (query: string) => void;
  }) => <input value={value} onInput={(event) => onChangeText(event.currentTarget.value)} />,
}));
vi.mock("react-native-screens", () => ({
  Tabs: {
    Host: ({ children, ...props }: { children: ReactNode }) => {
      mocks.nativeTabs(props);
      return <div>{children}</div>;
    },
    Screen: () => null,
  },
}));
vi.mock("../../../components/ui/ListRow", () => ({
  ListRow: ({ onPress, label }: { onPress: () => void; label: string }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock("../../../components/ui/ListRowLayout", () => ({ ListRowLayout: () => null }));
vi.mock("../../../components/ui/RowPressable", () => ({
  RowPressable: ({ children, onPressIn }: { children?: ReactNode; onPressIn?: () => void }) => (
    <button onPointerDown={onPressIn}>{children}</button>
  ),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => false }));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children, numberOfLines }: { children?: ReactNode; numberOfLines?: number }) => (
    <span data-lines={numberOfLines}>{children}</span>
  ),
}));
vi.mock("../../../components/ProjectFavicon", () => ({
  ProjectFavicon: ({ size }: { size: number }) => <i data-project-icon={size} />,
}));
vi.mock("../../../components/EnvironmentMachineSymbol", () => ({
  EnvironmentMachineSymbol: ({ size }: { size: number }) => <i data-machine={size} />,
}));
vi.mock("../../../components/ProviderIcon", () => ({
  ProviderInstanceIcon: ({ size }: { size: number }) => <i data-provider={size} />,
  providerInstanceNameLabel: () => "Provider",
}));
vi.mock("../../../state/threads", () => ({
  staleThreadRowEnvironmentIdsAtom: new Set(),
  threadEnvironment: { pendingSyncAtom: () => null },
  startOpeningEnvironmentThread: mocks.prefetch,
}));
vi.mock("../../../state/session", () => ({
  useEnvironmentScope: () => false,
  useEnvironmentScopeDenied: () => true,
}));
vi.mock("../../../state/use-thread-pr", () => ({ useThreadPr: () => null }));
vi.mock("../../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../../../lib/clock", () => ({ useNowAfter: () => 0 }));
vi.mock("../../../lib/useUniwindTheme", () => ({ useUniwindTheme: () => ({}) }));
vi.mock("../../threads/useCanShareWithGuest", () => ({ useCanShareWithGuest: () => false }));
vi.mock("../../threads/useThreadWorkspace", () => ({ useCanMoveThreadWorkspace: () => false }));
vi.mock("../../threads/ThreadHostPressureIcon", () => ({ useThreadHostPressureNote: () => null }));
vi.mock("../../threads/turnThreadIntoProject", () => ({ canTurnThreadIntoProject: () => false }));
vi.mock("../../settings/appearance/useScaledTextRole", () => ({
  useScaledTextRole: () => ({ fontSize: 14, lineHeight: 20 }),
}));
vi.mock("../../home/swipe-row-activation", () => ({ useSwipeRowDormant: () => false }));
vi.mock("../../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => <i data-icon={name} />,
}));
vi.mock("../../../state/thread-pr-presentation", () => ({}));
vi.mock("../../../state/queries", () => ({}));
vi.mock("../../../state/thread-order", () => ({}));
vi.mock("../../../state/atom-registry", () => ({}));
vi.mock("../../../state/pending-new-tasks-model", () => ({}));
vi.mock("../../../lib/copyTextWithHaptic", () => ({}));
vi.mock("../../../lib/copyThreadReference", () => ({}));
vi.mock("../../threads/CustomSnoozeSheet", () => ({}));
vi.mock("../../../components/ui/Menu", () => ({}));
vi.mock("../../../components/ui/Dialog", () => ({}));
vi.mock("../../threads/use-new-task-project-defaults", () => ({}));
vi.mock("../../home/thread-swipe-actions", () => ({}));
vi.mock("../../threads/queued-message-icon", () => ({}));
vi.mock("../../threads/thread-search-match", () => ({}));
vi.mock("../../threads/use-visible-second-clock", () => ({}));
vi.mock("../../pull-requests/pullRequestGlyphs", () => ({ PullRequestGlyph: {} }));
vi.mock("../../settings/components/SettingsSection", async () => ({
  SettingsSidebarContext: (await import("react")).createContext(null),
}));
vi.mock("react-native-keyboard-controller", () => ({ useKeyboardState: mocks.keyboardHeight }));
vi.mock("react-native-safe-area-context", async () => {
  const React = await import("react");
  return {
    SafeAreaInsetsContext: React.createContext({ top: 59, bottom: 34, left: 0, right: 0 }),
    useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
  };
});
vi.mock("expo", () => ({
  requireOptionalNativeModule: () => ({ supportsWorkspaceColumns: true }),
  requireNativeView: () => (props: unknown) => {
    mocks.nativeDock(props);
    return <div data-testid="native-dock" />;
  },
}));
vi.mock("./ListFilterMenu", () => ({ ListFilterMenu: () => null }));
vi.mock("../../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light" }),
}));
vi.mock("uniwind", () => ({ withUniwind: (component: unknown) => component }));
vi.mock("expo-glass-effect", () => ({
  GlassView: ({
    children,
    className,
    colorScheme,
  }: {
    children: ReactNode;
    className: string;
    colorScheme: string;
  }) => (
    <div data-glass={colorScheme} className={className}>
      {children}
    </div>
  ),
}));
vi.mock("../../../components/ui/GlassSurface", () => ({
  GlassSurface: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("../../../components/ui/useControlTheme", () => ({
  useControlTheme: () => ({ colors: {}, colorScheme: "light" }),
}));
vi.mock("../../../components/CompactBrandTitle", () => ({
  CompactBrandTitle: () => <span>T3 Code BETA</span>,
}));
vi.mock("../../home/WorkspaceConnectionTitle", () => ({
  WorkspaceConnectionTitle: ({ brand, onPress }: { brand: ReactNode; onPress: () => void }) => (
    <button aria-label="Environments" onClick={onPress}>
      {brand}
    </button>
  ),
}));
vi.mock("../../../native/native-layout-metrics", async () => ({
  NATIVE_METRICS_TIMEOUT_MS: 1000,
  NativeColumnLayoutMetricsContext: (await import("react")).createContext(null),
  useDeviceType: mocks.deviceType,
  useNativeColumnLayoutMetrics: () => null,
  useNativeLayoutMetrics: () => null,
}));
vi.mock("../../../native/native-glass", () => ({ NATIVE_LIQUID_GLASS_SUPPORTED: true }));
vi.mock("./navigation-tabs", () => ({
  WORKSPACE_TAB_LABELS: {},
  NAVIGATION_TAB_ICONS: { threads: "text.bubble" },
  useEnabledNavigationTabs: () => ["threads", "pullRequests", "issues"],
  useNavigationTabOrder: () => ["threads", "pullRequests", "issues", "workflows", "usage"],
  useHiddenNavigationTabs: () => ["usage"],
}));
vi.mock("./WorkspaceTabDock", () => import("./WorkspaceTabDock.ios"));
vi.mock("./useSystemWorkspaceTabBar", () => ({
  useSystemWorkspaceTabBar: () => false,
  useCompactWorkspaceTabs: () => true,
  useSidebarWorkspaceTabs: () => null,
  useFloatingWorkspaceTabs: () => true,
}));
vi.mock("./SharedSlotTitle", () => ({ SharedSlotTitle: () => null }));
vi.mock("./WorkspaceNoTabs", () => ({ WorkspaceNoTabs: () => null }));
vi.mock("./WorkspaceExtraTab", () => ({ WorkspaceExtraTab: () => <span>Extra</span> }));
vi.mock("./WorkspaceSectionToolbar", () => ({
  WorkspaceSectionToolbar: () => <HeaderWriter />,
  useSectionHeaderCompose: () => null,
}));
vi.mock("../../settings/settings-navigation", () => ({
  openSettings: (navigation: { navigate: (route: string) => void }, route: string) =>
    mocks.openSettings(navigation, route),
}));
vi.mock("../../settings/SettingsRouteScreen", () => ({
  WorkspaceSettingsList: () => <Page name="settings" />,
}));
vi.mock("../../pull-requests/PullRequestsScreen", () => ({
  PullRequestsScreen: () => <Page name="pullRequests" />,
}));
vi.mock("../../issues/IssuesScreen", () => ({ IssuesScreen: () => <Page name="issues" /> }));
vi.mock("../../home/HomeRouteScreen", () => ({ HomeRouteScreen: () => <Page name="threads" /> }));
vi.mock("./WorkspaceToolbar", () => ({ WorkspaceToolbar: () => <HeaderWriter /> }));
vi.mock("../../../native/StackHeader", () => ({
  NativeStackScreenOptions: () => <HeaderWriter />,
}));
vi.mock("../AdaptiveWorkspaceLayout", () => import("../adaptive-workspace-context"));
vi.mock("./WorkspaceTabsContext", async () => {
  const React = await import("react");
  const Context = React.createContext<unknown>(null);
  const { initialWorkspaceTabsState, workspaceTabsReducer } =
    await import("./workspace-tabs-state");
  return {
    WorkspaceTabsContext: Context,
    useWorkspaceTabControls: () => React.use(Context),
    useWorkspaceTabs: () => React.use(Context),
    WorkspaceTabsProvider: ({
      children,
      initialTab,
    }: {
      children: ReactNode;
      initialTab?: Parameters<typeof initialWorkspaceTabsState>[0];
    }) => {
      const [state, setState] = React.useState(() => initialWorkspaceTabsState(initialTab));
      return (
        <Context
          value={{
            state,
            dispatch: (action: Parameters<typeof workspaceTabsReducer>[1]) =>
              setState((previous) => workspaceTabsReducer(previous, action)),
            cancelSearch: (tab: keyof typeof state.tabs) =>
              setState((previous) => workspaceTabsReducer(previous, { type: "cancel", tab })),
            isTabActive: () => true,
            bottomClearance: 0,
            settingsOpen: false,
          }}
        >
          {children}
        </Context>
      );
    },
  };
});

import { StackRouter, useNavigation, useRoute } from "@react-navigation/native";
import {
  NativePrimaryColumnContext,
  WorkspaceSlotOptionsContext,
} from "../../../native/v5-workspace-context";
import {
  AdaptiveWorkspaceContext,
  useAdaptiveWorkspaceLayout,
} from "../adaptive-workspace-context";
import { SettingsRow } from "../../settings/components/SettingsRow";
import { WorkspaceNativeTabs } from "./WorkspaceNativeTabs.ios";
import { MagpieEmbedProvider } from "../../threads/MagpieEmbedContext";
import { WorkspaceTabsProvider } from "./WorkspaceTabsContext";
import { WorkspaceRootScreen } from "./WorkspaceRootScreen";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";
import {
  MagpieWorkspaceDrawerContext,
  MagpieWorkspaceDrawerScope,
  magpieWorkspaceDetailAction,
} from "./MagpieWorkspaceDrawerScope";

function HeaderWriter() {
  mocks.header();
  const slot = use(WorkspaceSlotOptionsContext);
  const navigation = useNavigation();
  useLayoutEffect(() => {
    slot?.set("thread-route", { headerShown: true });
    navigation.setOptions({ headerShown: true });
  }, [slot, navigation]);
  return null;
}
function Page(props: { readonly name: "threads" | "pullRequests" | "issues" | "settings" }) {
  mocks.route(useRoute());
  mocks.scopedNavigation(useNavigation());
  const column = use(NativePrimaryColumnContext);
  mocks.homeVisible(column?.presented);
  const workspace = useWorkspaceTabs()!;
  mocks.clearance(workspace.bottomClearance);
  const adaptive = useAdaptiveWorkspaceLayout();
  const searchActive = workspace.state.tabs.threads.searchMode !== "resting";
  return (
    <div>
      {props.name === "threads" ? (
        <ThreadListFilters
          environments={[]}
          projects={[]}
          selectedEnvironmentId={null}
          selectedProjectKey={null}
          onEnvironmentChange={vi.fn()}
          onProjectChange={vi.fn()}
          gutter={0}
          onToggleSelectionMode={vi.fn()}
          searchActive={searchActive}
          onPressSearch={() =>
            workspace.dispatch({ type: searchActive ? "cancel" : "search", tab: "threads" })
          }
        />
      ) : null}
      {props.name === "settings" ? (
        <>
          <SettingsRow icon={undefined} label="Appearance" target="SettingsAppearance" />
          <SettingsRow icon={undefined} label="Environments" target="SettingsEnvironments" />
        </>
      ) : null}
      <span>
        {props.name}:{workspace.state.tabs[props.name].query}
      </span>
      <button
        aria-label="Open detail"
        onClick={() =>
          adaptive.selectDetail?.({
            name: "Thread",
            params: { environmentId: "env", threadId: "target" },
          })
        }
      />
    </div>
  );
}
function render(initialTab?: "threads" | "pullRequests" | "issues" | "settings", split = false) {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const close = vi.fn();
  const context = {
    layout: { usesSplitView: split, variant: split ? "expanded" : "compact" },
    selectDetail: mocks.select,
    startNewTask: mocks.compose,
  } as unknown as NonNullable<ContextType<typeof AdaptiveWorkspaceContext>>;
  const show = (visible: boolean) =>
    act(() =>
      root.render(
        <AdaptiveWorkspaceContext value={context}>
          <MagpieWorkspaceDrawerScope initialTab={initialTab} onClose={close} visible={visible}>
            <WorkspaceRootScreen />
          </MagpieWorkspaceDrawerScope>
        </AdaptiveWorkspaceContext>,
      ),
    );
  show(true);
  return {
    container,
    close,
    show,
    [Symbol.dispose]() {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

describe("official workspace drawer", () => {
  it("retains the selected tab while the closed drawer is hidden", () => {
    using screen = render();
    act(() =>
      mocks.nativeDock.mock.lastCall![0].onSelectionChange({ nativeEvent: { tab: "issues" } }),
    );
    screen.show(false);
    expect(screen.container.querySelector('[style*="display: none"]')).not.toBeNull();
    screen.show(true);
    expect(screen.container.textContent).toContain("issues:");
    expect(screen.container.querySelector('[style*="display: none"]')).toBeNull();
  });
  it("starts on the externally requested tab and blocks root resets that would expose standalone shells", () => {
    using screen = render("pullRequests");
    expect(screen.container.textContent).toContain("pullRequests:");
    act(() =>
      mocks.scopedNavigation.mock.lastCall![0].dispatch({
        type: "RESET",
        payload: {
          routes: [{ name: "Home" }, { name: "Settings" }, { name: "SettingsEnvironments" }],
        },
      }),
    );
    expect(mocks.dispatch).not.toHaveBeenCalled();
    expect(mocks.openSettings).not.toHaveBeenCalled();
    expect(mocks.navigate).toHaveBeenCalledWith("SettingsEnvironments", undefined);
    expect(screen.close).toHaveBeenCalledOnce();
  });
  it("keeps a reset to Settings entirely within the drawer", () => {
    using screen = render();
    act(() =>
      mocks.scopedNavigation.mock.lastCall![0].dispatch({
        type: "RESET",
        payload: { routes: [{ name: "Home" }, { name: "Settings" }] },
      }),
    );
    expect(screen.container.textContent).toContain("settings:");
    expect(mocks.dispatch).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(screen.close).not.toHaveBeenCalled();
  });
  it("mounts the official workspace and native dock without changing the covered thread header", () => {
    using screen = render();
    expect(screen.container.textContent).not.toContain("T3 Code BETA");
    expect(screen.container.querySelector('[aria-label="Environments"]')).toBeNull();
    expect(screen.container.textContent).toContain("threads:");
    expect(mocks.homeVisible).toHaveBeenCalledWith(true);
    expect(mocks.setOptions).not.toHaveBeenCalled();
    expect(mocks.header).not.toHaveBeenCalled();
    expect(mocks.route).toHaveBeenCalledWith({
      key: "magpie-workspace-drawer",
      name: "Home",
      params: undefined,
    });
    expect(mocks.nativeDock.mock.lastCall![0]).toMatchObject({
      compact: true,
      showsCompose: true,
      tabs: ["threads", "pullRequests", "issues", "settings"],
    });
  });
  it("keeps iPad thread shelves beside the dock through search and keyboard changes", () => {
    mocks.deviceType.mockReturnValue("pad");
    try {
      using screen = render("threads", true);
      expect(mocks.clearance).toHaveBeenLastCalledWith(70);
      mocks.keyboardHeight.mockReturnValue(68);
      act(() =>
        screen.container.querySelector<HTMLButtonElement>('[aria-label="Search"]')!.click(),
      );
      expect(screen.container.querySelector("input")?.value).toBe("");
      expect(mocks.clearance).toHaveBeenLastCalledWith(70);
      mocks.keyboardHeight.mockReturnValue(320);
      screen.show(true);
      expect(mocks.clearance).toHaveBeenLastCalledWith(320 - 34 + 6);
      mocks.keyboardHeight.mockReturnValue(0);
      act(() =>
        screen.container.querySelector<HTMLButtonElement>('[aria-label="Cancel"]')!.click(),
      );
      expect(mocks.clearance).toHaveBeenLastCalledWith(70);
    } finally {
      mocks.keyboardHeight.mockReset();
      mocks.deviceType.mockReset();
    }
  });
  it.each([
    { device: "pad", clearance: 320 - 34 - 10 + 6 },
    { device: "phone", clearance: 320 + 80 },
  ])("clears the keyboard in a compact $device drawer", ({ device, clearance }) => {
    mocks.deviceType.mockReturnValue(device);
    mocks.keyboardHeight.mockReturnValue(320);
    try {
      using screen = render("threads");
      expect(screen.container.textContent).toContain("threads:");
      expect(mocks.clearance).toHaveBeenLastCalledWith(clearance);
    } finally {
      mocks.keyboardHeight.mockReset();
      mocks.deviceType.mockReset();
    }
  });
  it("opens thread search beside Select and clears it from either search control", () => {
    using screen = render();
    const { container } = screen;
    expect(container.querySelector("input")).toBeNull();
    expect(container.querySelectorAll('[aria-label="Search"]')).toHaveLength(1);
    const search = container.querySelector<HTMLButtonElement>(
      '[aria-label="Select threads"] + [aria-label="Search"]',
    )!;
    const glass = search.querySelector('[data-glass="light"]')!;
    expect(glass.querySelector("span")).toBeNull();
    expect(glass.querySelector('[data-icon="magnifyingglass"]:only-child')).not.toBeNull();
    expect([...glass.classList]).toEqual(
      expect.arrayContaining(["h-8", "w-8", "items-center", "justify-center", "rounded-2xl"]),
    );
    expect(glass.className).not.toMatch(/\b(?:gap|px)-/);
    expect(search.previousElementSibling?.textContent).toBe("Select");
    act(() => search.click());
    expect(search.getAttribute("aria-pressed")).toBe("true");
    const input = container.querySelector("input")!;
    act(() => {
      input.value = "build";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.textContent).toContain("threads:build");
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Cancel"]')!.click());
    expect(container.querySelector("input")).toBeNull();
    expect(search.getAttribute("aria-pressed")).toBe("false");
    act(() => search.click());
    expect(container.querySelector("input")?.value).toBe("");
    act(() => search.click());
    expect(container.querySelector("input")).toBeNull();
    expect(screen.close).not.toHaveBeenCalled();
  });
  it("switches lists inside the open drawer, searches the selected list, and closes for a selected detail", () => {
    using screen = render();
    act(() =>
      mocks.nativeDock.mock.lastCall![0].onSelectionChange({ nativeEvent: { tab: "issues" } }),
    );
    expect(screen.container.textContent).toContain("issues:");
    act(() =>
      mocks.nativeDock.mock.lastCall![0].onSelectionChange({
        nativeEvent: { tab: "pullRequests" },
      }),
    );
    expect(screen.container.textContent).toContain("pullRequests:");
    expect(screen.close).not.toHaveBeenCalled();
    act(() => screen.container.querySelector<HTMLButtonElement>('[aria-label="Search"]')!.click());
    const input = screen.container.querySelector("input")!;
    act(() => {
      input.value = "review";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(screen.container.textContent).toContain("pullRequests:review");
    expect(screen.close).not.toHaveBeenCalled();
    act(() =>
      screen.container.querySelector<HTMLButtonElement>('[aria-label="Open detail"]')!.click(),
    );
    expect(screen.close).toHaveBeenCalledOnce();
    expect(mocks.select).toHaveBeenCalledWith({
      name: "Thread",
      params: { environmentId: "env", threadId: "target" },
    });
  });
  it("keeps settings in the drawer and closes when composing or opening environments", () => {
    using screen = render();
    act(() =>
      mocks.nativeDock.mock.lastCall![0].onSelectionChange({ nativeEvent: { tab: "settings" } }),
    );
    expect(screen.container.textContent).toContain("settings:");
    expect(screen.close).not.toHaveBeenCalled();
    expect(screen.container.textContent).not.toContain("T3 Code BETA");
    act(() => screen.container.querySelector<HTMLButtonElement>('[aria-label="Search"]')!.click());
    expect(screen.container.querySelector("input")).not.toBeNull();
    act(() => screen.container.querySelector<HTMLButtonElement>('[aria-label="Cancel"]')!.click());
    expect(screen.container.querySelector("input")).toBeNull();
    act(() => mocks.nativeDock.mock.lastCall![0].onCompose());
    expect(mocks.compose).toHaveBeenCalledOnce();
    expect(screen.close).toHaveBeenCalledOnce();
    const environments = [...screen.container.querySelectorAll("button")].find(
      (button) => button.textContent === "Environments",
    )!;
    act(() => environments.click());
    expect(mocks.navigate).toHaveBeenCalledWith("SettingsEnvironments");
    expect(screen.close).toHaveBeenCalledTimes(2);
  });
});

describe("embedded drawer row density and navigation", () => {
  it("returns directly to the current thread after PR and issue details and replaces a selected thread", () => {
    const router = StackRouter({});
    const options = {
      routeNames: ["Home", "Thread", "PullRequest", "Issue"],
      routeParamList: {},
      routeGetIdList: {},
    };
    const initial = router.getRehydratedState(
      {
        stale: true,
        routes: [{ name: "Thread", params: { environmentId: "env", threadId: "current" } }],
      },
      options,
    );
    for (const name of ["PullRequest", "Issue"] as const) {
      const pushed = router.getStateForAction(
        initial,
        magpieWorkspaceDetailAction({ name, params: {} as never }, "Thread"),
        options,
      )!;
      expect(pushed.routes.map((route) => route.name)).toEqual(["Thread", name]);
      const back = router.getStateForAction(
        router.getRehydratedState(pushed, options),
        { type: "GO_BACK" },
        options,
      )!;
      expect(back.routes).toEqual(initial.routes);
    }
    const replaced = router.getStateForAction(
      initial,
      magpieWorkspaceDetailAction(
        { name: "Thread", params: { environmentId: "env", threadId: "next" } },
        "Thread",
      ),
      options,
    )!;
    expect(replaced.routes).toHaveLength(1);
    expect(replaced.routes[0]).toMatchObject({ name: "Thread", params: { threadId: "next" } });
    const updated = router.getStateForAction(
      initial,
      magpieWorkspaceDetailAction(
        { name: "Thread", params: { environmentId: "env", threadId: "warm" } },
        "Thread",
        initial.routes[0]!.key,
      ),
      options,
    )!;
    expect(updated.routes[0]!.key).toBe(initial.routes[0]!.key);
    expect(updated.routes[0]!.params).toMatchObject({ threadId: "warm" });
    const otherHost = router.getStateForAction(
      router.getRehydratedState(updated, options),
      magpieWorkspaceDetailAction(
        { name: "Thread", params: { environmentId: "other", threadId: "warm" } },
        "Thread",
        updated.routes[0]!.key,
      ),
      options,
    )!;
    expect(otherHost.routes[0]).toMatchObject({
      key: initial.routes[0]!.key,
      params: { environmentId: "other", threadId: "warm" },
    });
    const draft = router.getRehydratedState(
      {
        stale: true,
        routes: [
          {
            name: "Thread",
            params: {
              draft: { requestId: "draft" },
              prompt: "previous prompt",
              inspector: { type: "thread", environmentId: "env", threadId: "previous-child" },
            },
          },
        ],
      },
      options,
    );
    const live = router.getStateForAction(
      draft,
      magpieWorkspaceDetailAction(
        { name: "Thread", params: { environmentId: "env", threadId: "live" } },
        "Thread",
        draft.routes[0]!.key,
      ),
      options,
    )!;
    expect(live.routes[0]!.params).toStrictEqual({
      environmentId: "env",
      threadId: "live",
    });
  });
});

it("uses spaced drawer cards with a selected border and moves icons beside titles only for empty metadata", () => {
  const theme = { "--color-card": "#fff", "--color-border": "#aaa" } as MobileThemeVariables;
  expect(getThreadListV2RowAppearance(theme, true, false, true).cardStyle).toMatchObject({
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: "transparent",
  });
  expect(getThreadListV2RowAppearance(theme, true, false).cardStyle).toMatchObject({
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  });
  expect(getThreadListV2RowAppearance(theme, true, true, true).cardStyle).toMatchObject({
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#aaa",
  });
  expect(
    getThreadListV2RowAppearance(theme, true, true, true).swipeContainerStyle?.marginVertical,
  ).toBe(2);
  const empty = { rawStatus: "ready", hasPullRequest: false, hasSearchMatch: false };
  expect(threadListV2ProviderPlacement(true, empty)).toBe("title");
  expect(threadListV2ProviderPlacement(false, empty)).toBe("metadata");
  for (const metadata of [
    { rawStatus: "failed", lastError: "failed to run" },
    { rawStatus: "limited", lastError: "quota" },
    { environmentLabel: "Environment" },
    { hasPullRequest: true },
    { hasSearchMatch: true },
  ])
    expect(threadListV2ProviderPlacement(true, { ...empty, ...metadata })).toBe("metadata");
  expect(threadListV2ProviderPlacement(true, { ...empty, lastError: "stale error" })).toBe("title");
});

it("renders the project, one-line title and machine/provider on three lines and keeps settled rows at 42pt", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const element = document.createElement("div");
  const root = createRoot(element);
  const props = {
    thread: {
      id: "t",
      title: "Session",
      environmentId: "env",
      modelSelection: { instanceId: "codex" },
      runtime: null,
    },
    project: { title: "Project" },
    pane: "sidebar",
    timeLabel: "19 min",
    wokeAt: null,
    environmentLabel: "Laptop",
    providerInstance: { driverKind: "codex" },
  } as unknown as React.ComponentProps<typeof ThreadListV2Row>;
  const renderRow = (variant: "card" | "slim") =>
    act(() =>
      root.render(
        <MagpieWorkspaceDrawerContext value={true}>
          <ThreadListV2Row {...props} variant={variant} />
        </MagpieWorkspaceDrawerContext>,
      ),
    );
  try {
    renderRow("card");
    const project = element
      .querySelector('[data-project-icon="16"]')!
      .closest(".flex-row")!.parentElement!;
    expect(project.textContent).toContain("Project");
    expect(project.textContent).toContain("19 min");
    const title = project.nextElementSibling!;
    expect(title.querySelector('[data-lines="1"]')?.textContent).toBe("Session");
    const metadata = title.nextElementSibling!;
    expect(metadata.textContent).toContain("Laptop");
    expect(metadata.querySelector('[data-machine="13"]')).not.toBeNull();
    expect(metadata.querySelector('[data-provider="14"]')).not.toBeNull();
    act(() =>
      element.querySelector("button")!.dispatchEvent(new Event("pointerdown", { bubbles: true })),
    );
    expect(mocks.prefetch).toHaveBeenCalledWith("env", "t");
    renderRow("slim");
    expect(element.querySelector("button > div")!.classList.contains("min-h-[42px]")).toBe(true);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("labels saved and pending threads in the single-environment drawer", () => {
  const environments = [{ environmentId: "env", label: "Catalog machine" }];
  const saved = { env: { environmentLabel: "LAPTOP-DQNM5NRK" } };
  expect(threadListV2EnvironmentLabel(true, saved, environments, "env")).toBe("LAPTOP-DQNM5NRK");
  expect(threadListV2EnvironmentLabel(true, {}, environments, "env")).toBe("Catalog machine");
  expect(threadListV2EnvironmentLabel(false, saved, environments, "env")).toBeNull();
});

it("pushes a settings child directly over the covered embedded thread", () => {
  using screen = render("settings");
  expect(screen.container.textContent).toContain("settings:");
  const button = [...screen.container.querySelectorAll("button")].find(
    (element) => element.textContent === "Appearance",
  )!;
  act(() => button.click());
  expect(mocks.navigate).toHaveBeenCalledWith("SettingsAppearance");
  expect(mocks.openSettings).not.toHaveBeenCalled();
  expect(mocks.dispatch).not.toHaveBeenCalled();
  expect(screen.close).toHaveBeenCalledOnce();
});
it("uses the adaptive sidebar inside Magpie even on iPads with native workspace columns", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    mocks.deviceType.mockReturnValue("pad");
    const { useNativeWorkspaceColumnsSupported } =
      await import("../../../native/NativeWorkspaceColumns.ios");
    function ColumnProbe() {
      return useNativeWorkspaceColumnsSupported() ? "native" : "adaptive";
    }
    const show = (embeddedMode: "magpie-omni" | "standalone") =>
      act(() =>
        root.render(
          <MagpieEmbedProvider value={{ embeddedMode, bottomTabInset: 20 }}>
            <ColumnProbe />
          </MagpieEmbedProvider>,
        ),
      );
    show("magpie-omni");
    expect(container.textContent).toBe("adaptive");
    show("standalone");
    expect(container.textContent).toBe("native");
  } finally {
    act(() => root.unmount());
    mocks.deviceType.mockReset();
    vi.unstubAllGlobals();
  }
});
it("hides native tabs and the window dock whenever the Magpie host provides the tab bar", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div"),
    root = createRoot(container);
  try {
    vi.clearAllMocks();
    act(() =>
      root.render(
        <MagpieEmbedProvider value={{ embeddedMode: "magpie-omni", bottomTabInset: 96 }}>
          <WorkspaceTabsProvider>
            <WorkspaceNativeTabs hidden={false}>{() => null}</WorkspaceNativeTabs>
          </WorkspaceTabsProvider>
        </MagpieEmbedProvider>,
      ),
    );
    expect(mocks.nativeTabs.mock.lastCall![0]).toMatchObject({ tabBarHidden: true });
    expect(mocks.nativeDock).not.toHaveBeenCalled();
    act(() =>
      root.render(
        <MagpieEmbedProvider value={{ embeddedMode: "standalone", bottomTabInset: 0 }}>
          <WorkspaceTabsProvider>
            <WorkspaceNativeTabs hidden={false}>{() => null}</WorkspaceNativeTabs>
          </WorkspaceTabsProvider>
        </MagpieEmbedProvider>,
      ),
    );
    expect(mocks.nativeDock).toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
