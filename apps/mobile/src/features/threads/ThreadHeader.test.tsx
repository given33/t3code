import { act, type ReactNode, type ContextType, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { NavigationContext, NavigationRouteContext } from "@react-navigation/native";
import { describe, expect, it, vi } from "vite-plus/test";
import { ThreadHeader } from "./ThreadHeader";

const mocks = vi.hoisted(() => ({
  embed: {
    embeddedMode: "magpie-omni" as string | undefined,
    hostId: "local" as string | undefined,
    environmentId: "desk",
    permissions: { terminal: false, readOnly: false },
  },
  navigate: vi.fn(),
  canMove: false,
  linked: new Map<string, string>(),
  insets: { top: 0, right: 0, bottom: 0, left: 0 },
  sidebar: vi.fn(),
  back: vi.fn(),
  setOptions: vi.fn(),
  nativeBar: vi.fn(),
  menu: vi.fn(),
  restore: vi.fn(),
  dismissed: [] as string[],
  details: vi.fn(),
  terminal: vi.fn(),
}));
vi.mock("@react-navigation/native", async () => {
  const { createContext } = await import("react");
  return {
    NavigationContext: createContext(null),
    NavigationRouteContext: createContext(null),
    useNavigation: () => ({ navigate: mocks.navigate }),
  };
});
vi.mock("../../state/threadHandoff", () => ({ useCanMoveThreads: () => mocks.canMove }));
vi.mock("../../state/entities", () => ({
  useThreadShell: (ref: unknown) => (ref ? { handoff: null } : null),
}));
vi.mock("../../state/peerLinks", () => ({
  useLinkedEnvironments: (id: string | null) => (id ? mocks.linked : new Map()),
}));
vi.mock("./MagpiePanelIcon", () => ({
  MagpiePanelIcon: () => <i />,
  MagpieCanvasFade: () => <svg />,
  useMagpieCanvasColor: () => "#FFFFFF",
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => null }));
vi.mock("../../state/server", () => ({ serverEnvironment: { configValueAtom: () => null } }));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => false }));
vi.mock("../../state/shell", () => ({ shellEnvironment: { openInEditor: vi.fn() } }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("react-native", () => ({
  View: ({
    children,
    style,
    className,
  }: {
    children?: ReactNode;
    style?: object;
    className?: string;
  }) => (
    <div style={style} className={className}>
      {children}
    </div>
  ),
  Pressable: ({
    children,
    accessibilityLabel,
    onPress,
    style,
    disabled,
  }: {
    children?: ReactNode;
    accessibilityLabel: string;
    onPress: () => void;
    style?: object;
    disabled?: boolean;
  }) => (
    <button disabled={disabled} aria-label={accessibilityLabel} onClick={onPress} style={style}>
      {children}
    </button>
  ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children, style }: { children: ReactNode; style?: object }) => (
    <span style={style}>{children}</span>
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => <i data-symbol={name} />,
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: (props: {
    children: ReactNode;
    accessibilityLabel: string;
    actions: unknown[];
    onPressAction: (event: { nativeEvent: { event: string } }) => void;
  }) => {
    mocks.menu(props);
    return <button aria-label={props.accessibilityLabel}>{props.children}</button>;
  },
}));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: () => {
    mocks.nativeBar();
    return <div data-native-bar />;
  },
}));
vi.mock("../../native/StackHeader", () => ({ useScreenOptionsWriter: () => mocks.setOptions }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => mocks.insets }));
vi.mock("./MagpieEmbedContext", () => ({ useMagpieEmbed: () => mocks.embed }));
vi.mock("./useSideChatVisibility", () => ({
  useSideChatVisibility: () => ({ dismissed: mocks.dismissed, restore: mocks.restore }),
}));
vi.mock("../layout/AdaptiveWorkspaceLayout", () => ({
  useAdaptiveWorkspaceLayout: () => ({
    togglePrimarySidebar: mocks.sidebar,
    toggleAuxiliaryPane: vi.fn(),
    startNewTask: vi.fn(),
  }),
  useWorkspacePaneState: () => ({ panes: { auxiliaryPaneVisible: false } }),
}));
vi.mock("../layout/workspace/useAndroidWorkspaceNavigation", () => ({
  useWorkspaceBackNavigation: () => mocks.back,
}));
vi.mock("./ThreadGitControls", () => ({
  useThreadGitMenuDefinition: () => null,
  threadTerminalMenu: () => ({
    items: [
      {
        id: "terminals",
        inline: true,
        items: [{ id: "shell", title: "Shell", onPress: mocks.terminal }],
      },
      {
        id: "scripts",
        inline: true,
        items: [{ id: "script", title: "Test script", disabled: true, onPress: mocks.terminal }],
      },
    ],
  }),
}));

function setup(previous: "Home" | "Thread" | null, onReturnToThread?: () => void, cwd = false) {
  vi.clearAllMocks();
  mocks.dismissed = [];
  mocks.canMove = false;
  mocks.linked.clear();
  mocks.embed.permissions.readOnly = false;
  mocks.embed.embeddedMode = "magpie-omni";
  mocks.embed.hostId = "local";
  mocks.insets = { top: 0, right: 0, bottom: 0, left: 0 };
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const route = { key: "current", name: "Thread" };
  const navigation = {
    addListener: () => () => {},
    getState: () => ({ routes: previous ? [{ key: "previous", name: previous }, route] : [route] }),
  } as unknown as NonNullable<ContextType<typeof NavigationContext>>;
  const props = {
    title: "Parent or child",
    subtitle: "",
    gitControls: {
      canOpenFiles: true,
      canOpenTerminal: true,
      environmentId: "desk",
      threadId: "thread-1",
    },
    hasThreadCwd: cwd,
    onToggleThreadDetails: mocks.details,
    onToggleTerminalDrawer: mocks.terminal,
    inspectorMode: null,
    onOpenFilesInspector: vi.fn(),
    onReturnToThread,
  } as unknown as ComponentProps<typeof ThreadHeader>;
  const render = () =>
    act(() =>
      root.render(
        <NavigationContext value={navigation}>
          <NavigationRouteContext value={route}>
            <ThreadHeader {...props} />
          </NavigationRouteContext>
        </NavigationContext>,
      ),
    );
  render();
  return {
    container,
    render,
    props,
    [Symbol.dispose]() {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

describe("Magpie thread navigation", () => {
  it("opens the official handoff sheet only for a permitted thread with a linked peer", () => {
    using screen = setup(null);
    const action = expect.objectContaining({ id: "continue-elsewhere" });
    mocks.canMove = true;
    screen.render();
    expect(mocks.menu.mock.lastCall![0].actions).not.toContainEqual(action);
    mocks.linked.set("cloud", "Cloud");
    screen.render();
    const menu = mocks.menu.mock.lastCall![0];
    expect(menu.actions).toContainEqual(action);
    act(() => menu.onPressAction({ nativeEvent: { event: "continue-elsewhere" } }));
    expect(mocks.navigate).toHaveBeenCalledWith("ThreadHandoff", {
      environmentId: "desk",
      threadId: "thread-1",
    });
    mocks.embed.permissions.readOnly = true;
    screen.render();
    expect(mocks.menu.mock.lastCall![0].actions).not.toContainEqual(action);
  });
  it.each([0, 59])("floats the header below a %i-point safe area", (top) => {
    using screen = setup(null);
    mocks.insets.top = top;
    screen.render();
    const header = screen.container.querySelector<HTMLButtonElement>(
      '[aria-label="Open sidebar"]',
    )!.parentElement!;
    expect(header.style.paddingTop).toBe(`${top}px`);
    expect(header.style.height).toBe(`${44 + top}px`);
    expect(header.style.position).toBe("absolute");
    expect(header.style.backgroundColor).toBe("rgb(255, 255, 255)");
    expect(header.firstElementChild).toHaveProperty("style.bottom", "-16px");
  });
  it("shows exactly three right actions, connects toggles, and keeps files in More", () => {
    using screen = setup(null, undefined, true);
    mocks.embed.permissions.terminal = true;
    screen.render();
    const labels = [...screen.container.querySelectorAll("button")].map((button) =>
      button.getAttribute("aria-label"),
    );
    expect(labels).toEqual([
      "Open sidebar",
      "Toggle thread details",
      "Toggle terminal drawer",
      "More actions",
    ]);
    act(() =>
      screen.container
        .querySelector<HTMLButtonElement>('[aria-label="Toggle thread details"]')!
        .click(),
    );
    act(() =>
      screen.container
        .querySelector<HTMLButtonElement>('[aria-label="Toggle terminal drawer"]')!
        .click(),
    );
    expect(mocks.details).toHaveBeenCalledOnce();
    mocks.embed.hostId = undefined;
    screen.render();
    expect(screen.container.querySelector('[aria-label="Toggle thread details"]')).toBeNull();
    mocks.embed.hostId = "local";
    screen.render();
    expect(mocks.terminal).toHaveBeenCalledOnce();
    const menu = mocks.menu.mock.lastCall![0];
    expect(menu.actions).toContainEqual(
      expect.objectContaining({ id: "files-0", title: "Open files" }),
    );
    act(() => menu.onPressAction({ nativeEvent: { event: "files-0" } }));
    expect(screen.props.onOpenFilesInspector).toHaveBeenCalledOnce();
    expect(menu.actions.map((item: { title: string }) => item.title)).toEqual([
      "Open files",
      "Shell",
      "Test script",
    ]);
    act(() => menu.onPressAction({ nativeEvent: { event: "script" } }));
    expect(mocks.terminal).toHaveBeenCalledOnce();
    act(() => menu.onPressAction({ nativeEvent: { event: "shell" } }));
    expect(mocks.terminal).toHaveBeenCalledTimes(2);
  });
  it("only offers a way to restore hidden chats in the overflow menu after dismissal", () => {
    using screen = setup(null);
    const restore = expect.objectContaining({ id: "restore-side-chats", title: "Side chats" });
    expect(mocks.menu.mock.lastCall![0].actions).not.toContainEqual(restore);
    mocks.dismissed = ["side-a"];
    screen.render();
    const menu = mocks.menu.mock.lastCall![0];
    expect(menu.actions).toContainEqual(restore);
    act(() => menu.onPressAction({ nativeEvent: { event: "restore-side-chats" } }));
    expect(mocks.restore).toHaveBeenCalledOnce();
  });
  it.each(["policy", "cwd"] as const)("disables the terminal for %s", (reason) => {
    using screen = setup(null, undefined, reason !== "cwd");
    mocks.embed.permissions.terminal = reason !== "policy";
    screen.render();
    expect(
      screen.container.querySelector<HTMLButtonElement>('[aria-label="Toggle terminal drawer"]')!
        .disabled,
    ).toBe(true);
  });
  it.each([null, "Home"] as const)(
    "shows only Sidebar for a root thread with previous route %s",
    (previous) => {
      using screen = setup(previous);
      expect(screen.container.querySelector('[data-symbol="chevron.left"]')).toBeNull();
      const button = screen.container.querySelector<HTMLButtonElement>(
        'button[aria-label="Open sidebar"]',
      )!;
      act(() => button.click());
      expect(mocks.sidebar).toHaveBeenCalledOnce();
      expect(mocks.back).not.toHaveBeenCalled();
      expect(mocks.setOptions).toHaveBeenCalledWith({
        headerShown: false,
        headerBackVisible: false,
      });
      expect(mocks.nativeBar).not.toHaveBeenCalled();
    },
  );
  it("shows only an inline Back button for a pushed thread", () => {
    using screen = setup("Thread");
    expect(screen.container.querySelector('[data-symbol="sidebar.left"]')).toBeNull();
    const back = screen.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Return to chat"]',
    )!;
    expect(back.style.width).toBe("32px");
    expect(back.parentElement?.style.gap).toBe("8px");
    expect(back.parentElement?.style.flexDirection).toBe("row");
    act(() => back.click());
    expect(mocks.back).toHaveBeenCalledOnce();
    expect(mocks.sidebar).not.toHaveBeenCalled();
    expect(mocks.setOptions).toHaveBeenCalledWith({ headerShown: false, headerBackVisible: false });
  });
  it("honors an explicit return handler even without a Thread below", () => {
    const onReturn = vi.fn();
    using screen = setup(null, onReturn);
    act(() => screen.container.querySelector<HTMLButtonElement>("button")!.click());
    expect(onReturn).toHaveBeenCalledOnce();
    expect(mocks.sidebar).not.toHaveBeenCalled();
    expect(mocks.back).not.toHaveBeenCalled();
  });
  it("preserves the official AppBar outside Magpie", () => {
    using screen = setup(null);
    mocks.embed.embeddedMode = undefined;
    mocks.setOptions.mockClear();
    screen.render();
    expect(mocks.nativeBar).toHaveBeenCalled();
    expect(mocks.setOptions).not.toHaveBeenCalled();
  });
});
