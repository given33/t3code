import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
const harness = vi.hoisted(() => ({
  chats: [{ id: "side-a", title: "Side A", hasPendingApprovals: true }],
  preferences: {} as import("../../persistence/mobile-preferences").Preferences,
  open: vi.fn(),
  remove: vi.fn(),
  menus: [] as Record<string, unknown>[],
}));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: {},
  saveMobilePreferences: {},
}));
vi.mock("@effect/atom-react", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomValue: (_atom: unknown, select: (value: unknown) => unknown) =>
      select(AsyncResult.success(harness.preferences)),
  };
});
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand:
    () => (update: { transform: (current: typeof harness.preferences) => object }) => {
      harness.preferences = { ...harness.preferences, ...update.transform(harness.preferences) };
    },
}));
vi.mock("../../state/entities", () => ({ useSideChats: () => harness.chats }));
vi.mock("./useOpenLinkedThread", () => ({ useOpenLinkedThread: () => harness.open }));
vi.mock("../home/useThreadListActions", () => ({
  useThreadListActions: () => ({ confirmDeleteThread: harness.remove }),
}));
vi.mock("gt-react-native", () => ({
  T: ({ children }: { children: ReactNode }) => children,
  useGT: () => (value: string) => value,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: (props: Record<string, unknown> & { children: ReactNode }) => {
    harness.menus.push(props);
    return <div>{props.children}</div>;
  },
}));
vi.mock("react-native", () => ({
  View: ({ children, className }: { children: ReactNode; className?: string }) => (
    <div className={className}>{children}</div>
  ),
  ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
    onAccessibilityAction,
  }: {
    children: ReactNode;
    onPress: () => void;
    accessibilityLabel: string;
    onAccessibilityAction?: (event: unknown) => void;
  }) => (
    <button
      aria-label={accessibilityLabel}
      onClick={onPress}
      onContextMenu={() => onAccessibilityAction?.({ nativeEvent: { actionName: "delete" } })}
    >
      {children}
    </button>
  ),
}));
import { ThreadSideChatsRow } from "./ThreadSideChatsRow";
import { useSideChatVisibility } from "./useSideChatVisibility";
function RestoreButton() {
  const { restore } = useSideChatVisibility("env", "parent");
  return <button onClick={restore}>Restore</button>;
}
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  harness.chats = [{ id: "side-a", title: "Side A", hasPendingApprovals: true }];
  harness.preferences = {};
  harness.menus = [];
  harness.open.mockClear();
  harness.remove.mockClear();
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(() => act(() => root.unmount()));
function render(thread = "parent", environment = "env") {
  act(() =>
    root.render(
      <ThreadSideChatsRow
        environmentId={EnvironmentId.make(environment)}
        threadId={ThreadId.make(thread)}
      />,
    ),
  );
}
function close() {
  act(() => container.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
  render();
}
describe("side chat row", () => {
  it("uses the thread canvas, opens chats, and confirms deletion from long press and accessibility", () => {
    render();
    expect(container.firstElementChild?.className).toContain("bg-thread-canvas");
    expect(container.firstElementChild?.className).not.toContain("bg-screen");
    act(() =>
      container.querySelector<HTMLButtonElement>('[aria-label^="Open side chat"]')!.click(),
    );
    expect(harness.open).toHaveBeenCalledWith({ environmentId: "env", threadId: "side-a" });
    const menu = harness.menus.at(-1)!;
    expect(menu.shouldOpenOnLongPress).toBe(true);
    expect(menu.actions).toMatchObject([{ id: "delete", attributes: { destructive: true } }]);
    act(() =>
      (menu.onPressAction as (event: unknown) => void)({ nativeEvent: { event: "delete" } }),
    );
    act(() =>
      container
        .querySelector('button[aria-label^="Open side chat"]')!
        .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })),
    );
    expect(harness.remove).toHaveBeenCalledTimes(2);
    expect(harness.remove).toHaveBeenLastCalledWith(harness.chats[0]);
  });
  it("remembers closed chats per environment and parent across navigation and remounts", () => {
    render();
    close();
    expect(container.textContent).toBe("");
    render();
    expect(container.textContent).toBe("");
    harness.chats = [{ ...harness.chats[0]!, title: "Updated title" }];
    render();
    expect(container.textContent).toBe("");
    harness.chats.push({ id: "side-b", title: "Side B", hasPendingApprovals: false });
    render();
    expect(container.textContent).toContain("Side B");
    expect(container.textContent).not.toContain("Updated title");
    close();
    render("other");
    expect(container.textContent).toContain("Side B");
    render("parent", "another-env");
    expect(container.textContent).toContain("Side B");
    render("parent");
    expect(container.textContent).toBe("");
    act(() => root.render(null));
    harness.chats = [];
    render();
    harness.chats = [{ id: "side-a", title: "Restored", hasPendingApprovals: false }];
    render();
    expect(container.textContent).toBe("");
    expect(harness.remove).not.toHaveBeenCalled();
    act(() => root.render(<RestoreButton />));
    act(() => container.querySelector("button")!.click());
    render();
    expect(container.textContent).toContain("Restored");
  });
});
