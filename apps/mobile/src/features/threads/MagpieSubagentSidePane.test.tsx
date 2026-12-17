import { act, use, useLayoutEffect, useState, type ComponentProps, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";
const motion = vi.hoisted(() => ({
  handlers: {} as Record<string, (...args: unknown[]) => unknown>,
}));
type MockViewProps = {
  children?: ReactNode;
  testID?: string;
  style?: object;
  panEnabled?: boolean;
  accessibilityViewIsModal?: boolean;
};
vi.mock("./MagpiePanelIcon", () => ({ MagpiePanelIcon: () => null }));
vi.mock("./thread-inspector-navigation", async () => ({
  ThreadInspectorNavigationContext: (await import("react")).createContext(null),
}));
vi.mock("./use-visible-second-clock", () => ({ useVisibleSecondClock: () => 1000 }));
vi.mock("react-native", () => ({
  useWindowDimensions: () => ({ width: 400 }),
  ScrollView: ({ children, horizontal, testID }: MockViewProps & { horizontal?: boolean }) => (
    <div data-testid={testID} data-horizontal={horizontal}>
      {children}
    </div>
  ),
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => true,
    addEventListener: () => ({ remove() {} }),
  },
  Animated: {
    Value: class {
      setValue() {}
      stopAnimation() {}
    },
    View: ({ children, testID, panEnabled, accessibilityViewIsModal }: MockViewProps) => (
      <div data-testid={testID} data-pan={panEnabled} data-modal={accessibilityViewIsModal}>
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
  PanResponder: {
    create: (handlers: typeof motion.handlers) => {
      motion.handlers = handlers;
      return { panHandlers: { panEnabled: true } };
    },
  },
  View: ({ children, style, testID, panEnabled }: MockViewProps) => (
    <div style={style} data-testid={testID} data-pan={panEnabled}>
      {children}
    </div>
  ),
  Pressable: ({
    children,
    testID,
    accessibilityLabel,
    accessibilityRole,
    accessibilityState,
    onPress,
    disabled,
  }: {
    children?: ReactNode;
    testID?: string;
    accessibilityLabel: string;
    accessibilityRole?: string;
    accessibilityState?: { selected?: boolean };
    onPress: () => void;
    disabled?: boolean;
  }) => (
    <button
      data-testid={testID}
      aria-label={accessibilityLabel}
      role={accessibilityRole}
      aria-selected={accessibilityState?.selected}
      onClick={onPress}
      disabled={disabled}
    >
      {children}
    </button>
  ),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 59, bottom: 34 }),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("./MagpieEmbedContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./MagpieEmbedContext")>()),
  useMagpieEmbed: () => ({ bottomTabInset: 96 }),
}));
vi.mock("./magpieTheme", () => ({ useMagpieCanvasColor: () => "#0A0A0A" }));
vi.mock("./thread-inspector-preview", () => ({
  InspectorContentScope: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./thread-preview-route", () => ({
  ThreadPreviewRoute: ({
    children,
    threadId,
  }: {
    threadId: string;
    children: (route: unknown) => ReactNode;
  }) => children({ params: { threadId } }),
}));
import {
  MagpieBottomInsetHandledContext,
  MagpieExternalKeyboardOverlayContext,
} from "./MagpieEmbedContext";
function PreviewBody({ id }: { id: string }) {
  return <div data-inset-handled={String(use(MagpieBottomInsetHandledContext))}>{id}</div>;
}
import * as DateTime from "effect/DateTime";
const agent = (id: string, title: string) => ({
  id,
  childThreadId: id,
  title,
  prompt: "",
  model: null,
  result: null,
  status: "completed",
  startedAt: null,
  completedAt: null,
  updatedAt: DateTime.makeUnsafe(0),
});
import {
  closeSubagentTab,
  emptySubagentTabs,
  magpieSubagentGroups,
  openSubagentTab,
} from "./magpieSubagentNavigation";
import { magpieSubagentPaneGeometry } from "../../lib/layout";
import { MagpieSubagentSidePane, type MagpiePaneTerminal } from "./MagpieSubagentSidePane";
describe("Magpie subagent side pane", () => {
  it("keeps the wide parent accessible and selects the next, then previous, open tab on close", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const root = createRoot(container);
    const close = vi.fn();
    function Workspace() {
      const [tabs, setTabs] = useState(emptySubagentTabs);
      const open = (id: string) => setTabs((current) => openSubagentTab(current, id));
      return (
        <>
          {["A", "B", "C"].map((id) => (
            <button key={id} aria-label={`Open ${id}`} onClick={() => open(id)} />
          ))}
          {tabs.activeId && (
            <MagpieSubagentSidePane
              environmentId="env"
              childThreadId={tabs.activeId}
              tabIds={tabs.ids}
              geometry={magpieSubagentPaneGeometry(1194, 874)}
              subagents={[agent("A", "Alpha"), agent("B", "Beta"), agent("C", "Gamma")] as never}
              onSelect={open}
              onCloseTab={(id) => setTabs((current) => closeSubagentTab(current, id))}
              onClose={close}
              onMaximize={vi.fn()}
              renderThread={(route) => <PreviewBody id={route.params.threadId} />}
            />
          )}
        </>
      );
    }
    try {
      act(() => root.render(<Workspace />));
      const press = (label: string) =>
        act(() => container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click());
      const active = () =>
        container.querySelector('[role="tab"][aria-selected="true"]')?.textContent;
      const tabTitles = () =>
        Array.from(container.querySelectorAll('[role="tab"]'), (tab) => tab.textContent);
      for (const label of ["Open A", "Open B", "Open C", "Open B"]) press(label);
      expect(tabTitles()).toEqual(["Alpha", "Beta", "Gamma"]);
      expect(active()).toBe("Beta");
      expect(container.querySelector('[data-testid="magpie-subagent-backdrop"]')).toBeNull();
      const panel = container.querySelector<HTMLElement>('[data-testid="magpie-subagent-panel"]')!;
      expect(panel.dataset.modal).toBe("false");
      expect(panel.parentElement?.style.width).toBe("358px");
      const tabs = panel.querySelector<HTMLElement>('[data-testid="magpie-subagent-tabs"]');
      expect(tabs?.dataset.horizontal).toBe("true");
      press("Close Beta");
      expect(active()).toBe("Gamma");
      press("Close Gamma");
      expect(active()).toBe("Alpha");
      press("Open B");
      press("Alpha");
      press("Close Beta");
      expect(active()).toBe("Alpha");
      expect(tabTitles()).toEqual(["Alpha"]);
      expect(close).not.toHaveBeenCalled();
      press("Close subagent");
      expect(close).toHaveBeenCalledOnce();
      press("Close Alpha");
      expect(container.querySelector('[data-testid="magpie-subagent-panel"]')).toBeNull();
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it("keeps the nested route in a visible flex body, reserves host tabs, switches and closes", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div"),
      root = createRoot(container);
    const onSelect = vi.fn(),
      onMaximize = vi.fn(),
      onClose = vi.fn();
    const props: ComponentProps<typeof MagpieSubagentSidePane> = {
      environmentId: "env",
      childThreadId: "child-a",
      onSelect,
      onMaximize,
      onClose,
      subagents: [agent("child-a", "A"), agent("child-b", "B")] as never,
      renderThread: (route) => <PreviewBody id={route.params.threadId} />,
    };
    try {
      act(() => root.render(<MagpieSubagentSidePane {...props} />));
      expect((container.firstElementChild as HTMLElement).style.bottom).toBe("0px");
      const body = container.querySelector<HTMLElement>('[data-testid="magpie-subagent-body"]')!;
      expect(body.closest("[data-pan]")).toBeNull();
      expect(
        container.querySelector('[data-testid="magpie-subagent-panel"]')!.hasAttribute("data-pan"),
      ).toBe(false);
      expect(
        Array.from(
          container.querySelectorAll<HTMLElement>('[data-pan="true"]'),
          (view) => view.dataset.testid,
        ),
      ).toEqual(["magpie-subagent-toolbar", "magpie-subagent-edge-handle"]);
      expect(motion.handlers.onStartShouldSetPanResponder).toBeUndefined();
      expect(body.style.flex).toBe("1 1 0%");
      expect(body.style.minHeight).toBe("0px");
      expect(body.style.opacity).toBe("");
      expect(body.textContent).toBe("child-a");
      expect(body.querySelector("[data-inset-handled]")?.getAttribute("data-inset-handled")).toBe(
        "false",
      );
      const press = (label: string) =>
        act(() =>
          container
            .querySelector<HTMLButtonElement>(
              `[data-testid="magpie-subagent-panel"] [aria-label="${label}"]`,
            )!
            .click(),
        );
      press("Next subagent");
      expect(onSelect).toHaveBeenLastCalledWith("child-b");
      act(() => root.render(<MagpieSubagentSidePane {...props} childThreadId="child-b" />));
      expect(body.textContent).toBe("child-b");
      press("Previous subagent");
      expect(onSelect).toHaveBeenLastCalledWith("child-a");
      expect(
        container.querySelectorAll('[data-testid="magpie-subagent-toolbar"] button'),
      ).toHaveLength(6);
      expect(
        container.querySelector('[aria-label="Next subagent"]')?.hasAttribute("disabled"),
      ).toBe(true);
      expect(container.querySelector('[aria-label="Terminal"]')?.hasAttribute("disabled")).toBe(
        true,
      );
      press("Agents");
      expect(container.querySelector('[data-testid="magpie-subagent-switcher"]')).not.toBeNull();
      press("A");
      expect(onSelect).toHaveBeenLastCalledWith("child-a");
      expect(container.querySelector('[data-testid="magpie-subagent-switcher"]')).toBeNull();
      expect(motion.handlers.onMoveShouldSetPanResponder?.({}, { dx: 30, dy: 2 })).toBe(true);
      expect(motion.handlers.onMoveShouldSetPanResponder?.({}, { dx: 3, dy: 30 })).toBe(false);
      expect(motion.handlers.onMoveShouldSetPanResponder?.({}, { dx: -30, dy: 2 })).toBe(true);
      expect(
        motion.handlers.onMoveShouldSetPanResponder?.(
          {},
          { dx: -30, dy: 2, numberActiveTouches: 2 },
        ),
      ).toBe(false);
      press("Maximize thread");
      expect(onMaximize).toHaveBeenCalledOnce();
      press("Close subagent");
      expect(onClose).toHaveBeenCalledOnce();
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });
});

it("orders workflow phases and members using the official projection and deduplicates threads", () => {
  const workflow = {
    ...agent("coordinator", "Workflow"),
    workflow: {
      name: "Build",
      phases: [
        { index: 0, title: "Plan" },
        { index: 1, title: "Implement" },
      ],
      agents: [
        { index: 2, label: "Code", phaseIndex: 1, childThreadId: "code", state: "running" },
        { index: 1, label: "Plan", phaseIndex: 0, childThreadId: "plan", state: "completed" },
      ],
    },
  };
  const groups = magpieSubagentGroups([workflow, agent("code", "Duplicate")] as never);
  expect(groups[0]?.title).toBe("Build");
  expect(groups.flatMap((group) => group.agents.map((child) => child.childThreadId))).toEqual([
    "coordinator",
    "plan",
    "code",
  ]);
});
it.each(["backdrop", "right", "left"])("closes the native pane through %s", (source) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div"),
    root = createRoot(container);
  const onClose = vi.fn();
  try {
    act(() =>
      root.render(
        <MagpieSubagentSidePane
          environmentId="env"
          childThreadId="a"
          subagents={[agent("a", "A")] as never}
          onSelect={vi.fn()}
          onClose={onClose}
          onMaximize={vi.fn()}
          renderThread={() => null}
        />,
      ),
    );
    if (source !== "backdrop")
      act(() =>
        motion.handlers.onPanResponderRelease?.({}, { dx: source === "left" ? -60 : 120, dy: 2 }),
      );
    else
      act(() =>
        container
          .querySelector<HTMLButtonElement>('[data-testid="magpie-subagent-backdrop"]')!
          .click(),
      );
    expect(onClose).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("routes the terminal button to the selected child's existing terminal controller", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div"),
    root = createRoot(container),
    toggle = vi.fn();
  function Child({
    threadId,
    onTerminal,
  }: {
    threadId: string;
    onTerminal: (controls: MagpiePaneTerminal) => void;
  }) {
    const [visible, setVisible] = useState(false);
    const overlayOpen = use(MagpieExternalKeyboardOverlayContext);
    useLayoutEffect(() => {
      onTerminal({
        threadId,
        enabled: true,
        visible,
        toggle: () => {
          toggle();
          setVisible(!visible);
        },
      });
    }, [threadId, onTerminal, visible]);
    return <span data-overlay-open={overlayOpen}>Native child</span>;
  }
  try {
    act(() =>
      root.render(
        <MagpieExternalKeyboardOverlayContext value={true}>
          <MagpieSubagentSidePane
            environmentId="env"
            childThreadId="child"
            subagents={[agent("child", "Child")] as never}
            parentThreadId="parent"
            onSelect={vi.fn()}
            onClose={vi.fn()}
            onMaximize={vi.fn()}
            renderThread={(route, onTerminal) => (
              <Child threadId={route.params.threadId} onTerminal={onTerminal} />
            )}
          />
        </MagpieExternalKeyboardOverlayContext>,
      ),
    );
    const terminal = container.querySelector<HTMLButtonElement>('[aria-label="Terminal"]')!;
    const child = container.querySelector<HTMLElement>("[data-overlay-open]")!;
    expect(terminal.disabled).toBe(false);
    expect(child.dataset.overlayOpen).toBe("false");
    act(() => terminal.click());
    expect(toggle).toHaveBeenCalledOnce();
    expect(child.dataset.overlayOpen).toBe("true");
    act(() => terminal.click());
    expect(child.dataset.overlayOpen).toBe("false");
    expect(container.querySelector('[data-testid="magpie-subagent-context"]')).toBeNull();
    expect(container.querySelector('[aria-label="Open parent"]')).toBeNull();
    expect(container.textContent).not.toContain("Parent thread");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
