import { RegistryContext } from "@effect/atom-react";
import type { NavigationState } from "@react-navigation/native";
import { AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { MagpieEnvironmentFocus } from "./MagpieEnvironmentFocus";

const harness = vi.hoisted(() => ({
  navigate: vi.fn(),
  select: vi.fn(),
  change: vi.fn(),
  selected: "desk" as string | null,
  environments: [] as { environmentId: string; isEnabled: boolean; connectionState: string }[],
  projects: [] as { environmentId: string; id: string; archivedAt?: string }[],
  threads: [] as { environmentId: string; id: string; updatedAt: string }[],
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: harness.navigate }),
}));
vi.mock("../../state/workspace", async () => ({
  useWorkspaceEnvironments: () => harness.environments,
  workspaceConnections: {
    environmentsAtom: (await import("effect/reactivity")).Atom.make(() => harness.environments),
  },
}));
vi.mock("../../state/shell", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentShell: {
      statusAtom: Atom.family((id: string) => Atom.make(id === "slow" ? "synchronizing" : "live")),
    },
  };
});
vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: { get: (key: "threads" | "projects") => harness[key] },
}));
vi.mock("../../state/threads", () => ({
  environmentThreadShells: { navigationThreadShellsAtom: "threads" },
}));
vi.mock("../../state/projects", () => ({ environmentProjects: { projectsAtom: "projects" } }));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => harness.select,
}));
vi.mock("./home-list-options", () => ({
  useHomeListOptions: () => ({
    options: { selectedEnvironmentId: harness.selected },
    setSelectedEnvironmentId: harness.change,
    setSelectedProjectKey: vi.fn(),
  }),
}));
vi.mock("../../lib/uuid", () => ({ uuidv4: () => "request" }));

function setup(phase = "offline") {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const registry = AtomRegistry.make();
  const root = createRoot(document.createElement("div"));
  harness.environments = ["desk", "slow", "disabled", "cloud"].map((environmentId) => ({
    environmentId,
    isEnabled: environmentId !== "disabled",
    connectionState: environmentId === "desk" ? phase : "connected",
  }));
  harness.selected = "desk";
  harness.threads = [
    { environmentId: "desk", id: "local", updatedAt: "9" },
    { environmentId: "cloud", id: "older", updatedAt: "1" },
    { environmentId: "cloud", id: "latest", updatedAt: "2" },
  ];
  harness.projects = [];
  return {
    render(name: string, params: object = {}) {
      const state = { index: 0, routes: [{ name, params }] } as unknown as NavigationState;
      act(() =>
        root.render(
          <RegistryContext value={registry}>
            <MagpieEnvironmentFocus state={state} primary="desk" />
          </RegistryContext>,
        ),
      );
    },
    [Symbol.dispose]() {
      act(() => root.unmount());
      registry.dispose();
    },
  };
}

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

it("moves a lost native thread to the latest live cloud thread once, skipping disabled and synchronizing peers", () => {
  using screen = setup();
  screen.render("Thread", { environmentId: "desk", threadId: "original" });
  expect(harness.select).toHaveBeenCalledExactlyOnceWith({
    name: "Thread",
    params: { environmentId: "cloud", threadId: "latest" },
  });
  expect(harness.change).toHaveBeenCalledExactlyOnceWith("cloud");
  screen.render("Thread", { environmentId: "cloud", threadId: "manual" });
  screen.render("Thread", { environmentId: "desk", threadId: "manual" });
  expect(harness.select).toHaveBeenCalledOnce();
});

it("does not hijack settings, user drafts or a manually selected remote thread", () => {
  using screen = setup();
  screen.render("SettingsEnvironments");
  screen.render("Thread", { environmentId: "desk", draft: { requestId: "draft" } });
  screen.render("Thread", { environmentId: "cloud", threadId: "manual" });
  expect(harness.select).not.toHaveBeenCalled();
  expect(harness.navigate).not.toHaveBeenCalled();
});

it("honors an explicit online choice even with a live native host", () => {
  using screen = setup("connected");
  harness.selected = "cloud";
  screen.render("Home");
  expect(harness.select).toHaveBeenCalledWith({
    name: "Thread",
    params: { environmentId: "cloud", threadId: "latest" },
  });
});

it("allows a bounded native reconnect before falling back to a live cloud project", () => {
  vi.useFakeTimers();
  using screen = setup("connecting");
  harness.threads = [];
  harness.projects = [
    { environmentId: "desk", id: "desk-project" },
    { environmentId: "cloud", id: "archive", archivedAt: "1" },
    { environmentId: "cloud", id: "online" },
  ];
  screen.render("Home");
  act(() => vi.advanceTimersByTime(4999));
  expect(harness.select).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(harness.select).toHaveBeenCalledExactlyOnceWith({
    name: "Thread",
    params: { draft: { environmentId: "cloud", projectId: "online", requestId: "request" } },
  });
});

it("opens the picker once for an empty environment and allows backing out", () => {
  using screen = setup();
  harness.threads = [];
  screen.render("Home");
  screen.render("NewTaskProject");
  screen.render("Home");
  expect(harness.navigate).toHaveBeenCalledExactlyOnceWith("NewTaskProject");
});

it("does not navigate to cached or unavailable workspaces when no peer is live", () => {
  using screen = setup();
  harness.environments = harness.environments.filter(
    (environment) => environment.environmentId !== "cloud",
  );
  screen.render("Home");
  expect(harness.select).not.toHaveBeenCalled();
  expect(harness.navigate).not.toHaveBeenCalled();
});
