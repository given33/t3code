import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  select: vi.fn(),
  persist: vi.fn(),
  tab: vi.fn(),
  task: vi.fn(),
}));
vi.mock("react-native", () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
    accessibilityState,
  }: {
    children?: ReactNode;
    onPress: () => void;
    accessibilityLabel?: string;
    accessibilityState?: { expanded?: boolean };
  }) => (
    <button
      aria-label={accessibilityLabel}
      aria-expanded={accessibilityState?.expanded}
      onClick={onPress}
    >
      {children}
    </button>
  ),
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: mocks.persist,
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../state/entities", () => ({
  useProjects: () => [{ id: "project", environmentId: "env", title: "Project" }],
  useVisibleThreadShells: () => [
    {
      id: "thread",
      environmentId: "env",
      projectId: "project",
      title: "Current thread",
      updatedAt: "2026-12-06T10:00:00Z",
      archivedAt: null,
    },
  ],
}));
vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({ environments: [{ environmentId: "env", label: "Environment" }] }),
}));
vi.mock("../layout/adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({
    setPrimarySidebarVisible: mocks.close,
    openWorkspaceTab: mocks.tab,
    startNewTask: mocks.task,
  }),
}));
import { MagpieThreadDrawer } from "./MagpieThreadDrawer";
let root: Root, element: HTMLDivElement;
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  element = document.createElement("div");
  document.body.append(element);
  root = createRoot(element);
  await act(async () =>
    root.render(
      <MagpieThreadDrawer
        selectedThreadKey="env:thread"
        onSelectThread={mocks.select}
        onOpenSettings={() => {}}
      />,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  element.remove();
});
it("folder toggles retain the drawer and reselecting a thread dismisses it", async () => {
  const folder = element.querySelector<HTMLButtonElement>('button[aria-label="Project"]')!;
  await act(async () => folder.click());
  expect(folder.getAttribute("aria-expanded")).toBe("false");
  expect(element.textContent).not.toContain("Current thread");
  expect(mocks.close).not.toHaveBeenCalled();
  expect(mocks.select).not.toHaveBeenCalled();
  await act(async () => folder.click());
  const thread = [...element.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("Current thread"),
  )!;
  await act(async () => thread.click());
  expect(mocks.close).toHaveBeenCalledWith(false);
  expect(mocks.select).toHaveBeenCalledWith(expect.objectContaining({ id: "thread" }));
  expect(mocks.close.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.select.mock.invocationCallOrder[0]!,
  );
});
it("keeps workflows and new thread reachable", async () => {
  const click = async (text: string) => {
    const button = [...element.querySelectorAll("button")].find(
      (item) => item.textContent === text,
    )!;
    await act(async () => button.click());
  };
  await click("Workflows");
  await click("New thread");
  expect(mocks.tab).toHaveBeenCalledWith("workflows");
  expect(mocks.task).toHaveBeenCalledOnce();
});
