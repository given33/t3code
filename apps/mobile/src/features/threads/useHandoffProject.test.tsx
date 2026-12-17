import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { act, type ReactNode, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const dispatch = vi.fn();
const sheet = vi.hoisted(() => ({
  slot: ({ children }: { children?: ReactNode }) => children,
  start: vi.fn(),
  connect: vi.fn(),
  navigate: vi.fn(),
  refresh: vi.fn(),
  refreshSession: vi.fn(),
  retry: vi.fn(),
  goBack: vi.fn(),
  projects: [] as {
    environmentId: string;
    id: string;
    title: string;
    workspaceRoot: string;
    archivedAt?: string;
  }[],
  git: false,
  connected: false,
  offline: false,
  synced: true,
  shellError: false,
  pending: false,
  error: null as string | null,
  canRead: true,
  option: {
    environmentId: "env-target",
    label: "Cloud",
    projectId: null as string | null,
    reason: "Choose the destination project for this thread." as string | null,
    projectSelectionRequired: true,
    projectChoices: undefined as { id: string; title: string; workspaceRoot: string }[] | undefined,
  },
}));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: sheet.slot,
  ScrollView: sheet.slot,
  Pressable: ({
    children,
    onPress,
    disabled,
  }: {
    children: ReactNode;
    onPress: () => void;
    disabled: boolean;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("expo-haptics", () => ({ selectionAsync: vi.fn() }));
vi.mock("@react-navigation/native", () => ({
  StackActions: { push: (name: string, params: unknown) => ({ name, params }) },
  useNavigation: () => ({
    dispatch,
    navigate: sheet.navigate,
    isFocused: () => true,
    goBack: sheet.goBack,
  }),
}));
vi.mock("@t3tools/client-runtime/state/thread-inbox", () => ({ isThreadWorking: () => false }));
vi.mock("../../state/threadHandoff", () => ({
  threadHandoffEnvironment: { options: () => "targets" },
}));
vi.mock("../../state/peerLinks", () => ({ peerLinkEnvironment: { list: () => "links" } }));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (key: unknown) => {
    const data = key === "targets" ? { options: [{ ...sheet.option }] } : null;
    return {
      data,
      isPending: data && sheet.pending,
      error: data ? sheet.error : null,
      successResult: data && !sheet.pending && !sheet.error ? { value: data } : null,
      refresh: key === "session" ? sheet.refreshSession : sheet.refresh,
    };
  },
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => sheet.start }));
vi.mock("../../state/use-thread-outbox", () => ({ useQueuedThreadKeys: () => new Set() }));
vi.mock("../../state/linkedThread", () => ({
  useConnectLinkedEnvironment: () => ({ connect: sheet.connect, state: { phase: "idle" } }),
}));
vi.mock("../../state/presentation", () => ({
  useEnvironmentPresentation: () => ({
    isReady: true,
    presentation: sheet.offline
      ? { connection: { phase: "offline" } }
      : sheet.connected
        ? { connection: { phase: "connected" } }
        : null,
  }),
}));
vi.mock("../../state/shell", () => ({
  useEnvironmentShellReadiness: () => ({ synced: sheet.synced, hasError: sheet.shellError }),
}));
vi.mock("../connection/useRetryEnvironment", () => ({ useRetryEnvironment: () => sheet.retry }));
vi.mock("../../state/entities", () => ({
  useThreadShell: () => ({ projectId: "project-source" }),
  useProject: () =>
    sheet.git
      ? {
          title: "web",
          workspaceRoot: "/home/me/repo/apps/web",
          repositoryIdentity: {
            canonicalKey: "github.com/acme/repo",
            rootPath: "/home/me/repo",
            locator: { remoteUrl: "https://github.com/acme/repo.git" },
          },
        }
      : { title: "Notes", workspaceRoot: "/notes", repositoryIdentity: null },
  useProjects: () => sheet.projects,
}));
vi.mock("../../state/session", () => ({
  environmentSession: { sessionStateAtom: () => "session" },
  useEnvironmentScope: () => sheet.canRead,
  useEnvironmentScopeDenied: () => !sheet.canRead,
}));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: sheet.slot }));
vi.mock("../../components/ui/AppText", () => ({ AppText: sheet.slot }));
vi.mock("../../components/ui/ScreenContent", () => ({ ScreenContent: sheet.slot }));
vi.mock("../../components/ui/SheetHeader", () => ({ SheetHeader: sheet.slot }));
vi.mock("../../native/StackHeader", () => ({ NativeStackScreenOptions: sheet.slot }));
function Action({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <button disabled={disabled} onClick={onPress}>
      {label}
    </button>
  );
}
vi.mock("../../components/ui/Button", () => ({ Button: Action }));
vi.mock("../../components/ui/ListChoiceRow", () => ({ ListChoiceRow: Action }));
vi.mock("../settings/components/SettingsSection", () => ({ SettingsSection: sheet.slot }));

const { useHandoffProject } = await import("./useHandoffProject");
const { ThreadHandoffSheet } = await import("./ThreadHandoffSheet");

function openSheet() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  sheet.git = false;
  sheet.connected = false;
  sheet.offline = false;
  sheet.synced = true;
  sheet.shellError = false;
  sheet.pending = false;
  sheet.error = null;
  sheet.canRead = true;
  sheet.projects = [];
  sheet.option.projectChoices = undefined;
  sheet.option.projectSelectionRequired = true;
  sheet.option.reason = "Choose the destination project for this thread.";
  sheet.option.projectId = null;
  sheet.start.mockResolvedValue({ _tag: "Success" });
  sheet.connect.mockResolvedValue({ type: "manual" });
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = () =>
    act(() =>
      root.render(
        <ThreadHandoffSheet
          route={{
            params: {
              environmentId: EnvironmentId.make("env-source"),
              threadId: ThreadId.make("thread-1"),
            },
          }}
        />,
      ),
    );
  render();
  return {
    container,
    render,
    async press(label: string) {
      const button = Array.from(container.querySelectorAll("button")).find((element) =>
        element.textContent?.startsWith(label),
      );
      expect(button, container.textContent ?? "").toBeDefined();
      await act(async () => button!.click());
    },
    [Symbol.dispose]() {
      act(() => root.unmount());
    },
  };
}

it("rechecks an unanswered machine without moving on a previous answer", async () => {
  using screen = openSheet();
  sheet.option.projectSelectionRequired = false;
  sheet.option.reason = "Not answering right now.";
  screen.render();
  expect(screen.container.textContent).toContain("No response yet");
  await screen.press("Cloud");
  await screen.press("Retry");
  expect(sheet.refresh).toHaveBeenCalledOnce();
  sheet.pending = true;
  sheet.option.reason = null;
  sheet.option.projectId = "project";
  screen.render();
  expect(screen.container.textContent).not.toContain("Cloud");
  sheet.pending = false;
  screen.render();
  expect(screen.container.textContent).toContain("Cloud");
  expect(sheet.start).not.toHaveBeenCalled();
  expect(sheet.connect).not.toHaveBeenCalled();
});

it("lets a non-Git thread connect to a linked machine, select a synced project and confirm the move", async () => {
  using screen = openSheet();
  const before = screen.container.textContent;
  expect(before).not.toContain("Choose the destination project for this thread.");
  await screen.press("Cloud");
  expect(screen.container.textContent).not.toBe(before);
  expect(screen.container.textContent).not.toContain(
    "Choose the destination project for this thread.",
  );
  expect(sheet.connect).not.toHaveBeenCalled();
  await screen.press("Connect to Cloud");
  expect(sheet.navigate).toHaveBeenCalledWith("ConnectionsNew", {
    linked: "env-target",
    routeFor: "env-target",
  });
  sheet.connected = true;
  sheet.projects = [
    { environmentId: "env-source", id: "local", title: "Local only", workspaceRoot: "/here" },
    {
      environmentId: "env-target",
      id: "old",
      title: "Hidden",
      workspaceRoot: "/old",
      archivedAt: "2026-01-01",
    },
    { environmentId: "env-target", id: "remote", title: "Archive", workspaceRoot: "/there" },
  ];
  screen.render();
  expect(screen.container.textContent).not.toContain("Local only");
  expect(screen.container.textContent).not.toContain("Hidden");
  await screen.press("Archive");
  expect(sheet.start).not.toHaveBeenCalled();
  expect(dispatch).not.toHaveBeenCalled();
  await screen.press("Move");
  expect(sheet.start).toHaveBeenCalledExactlyOnceWith({
    environmentId: "env-source",
    input: { threadId: "thread-1", environmentId: "env-target", projectId: "remote" },
  });
});

it("distinguishes unsynced, failed, denied and empty projects without offering stale destinations", async () => {
  using screen = openSheet();
  sheet.offline = true;
  sheet.projects = [
    { environmentId: "env-target", id: "cached", title: "Cached", workspaceRoot: "/old" },
  ];
  await screen.press("Cloud");
  await screen.press("Reconnect");
  expect(sheet.retry).toHaveBeenCalledWith("env-target");
  expect(screen.container.textContent).not.toContain("Cached");
  sheet.connected = true;
  sheet.offline = false;
  sheet.synced = false;
  screen.render();
  expect(screen.container.textContent).toContain("Loading projects");
  sheet.shellError = true;
  screen.render();
  expect(screen.container.textContent).toContain("Could not load projects");
  await screen.press("Refresh");
  expect(sheet.refresh).toHaveBeenCalledOnce();
  expect(sheet.refreshSession).toHaveBeenCalledOnce();
  expect(sheet.retry).toHaveBeenCalledTimes(2);
  sheet.pending = true;
  screen.render();
  expect(screen.container.textContent).toContain("Asking linked machines");
  sheet.pending = false;
  sheet.shellError = false;
  sheet.synced = true;
  sheet.canRead = false;
  screen.render();
  expect(screen.container.textContent).toContain("cannot read projects");
  expect(screen.container.textContent).not.toContain("Cached");
  await screen.press("Manage environments");
  expect(sheet.navigate).toHaveBeenCalledWith("Connections");
  sheet.canRead = true;
  sheet.projects = [];
  screen.render();
  expect(screen.container.textContent).toContain("No projects are available");
  await screen.press("Add project");
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({
    name: "AddProject",
    params: { environmentId: "env-target" },
  });
  expect(sheet.start).not.toHaveBeenCalled();
});

it("keeps server choices usable without direct pairing and drops removed choices on retry", async () => {
  using screen = openSheet();
  const first = { id: "one", title: "One", workspaceRoot: "/one" };
  const second = { id: "two", title: "Two", workspaceRoot: "/two" };
  sheet.option.projectChoices = [first, second];
  screen.render();
  await screen.press("Cloud");
  await screen.press("Two");
  expect(screen.container.textContent).toContain("Move");
  sheet.error = "Connection interrupted";
  screen.render();
  expect(screen.container.textContent).toContain(sheet.error);
  expect(screen.container.textContent).not.toContain("Two");
  await screen.press("Retry");
  sheet.error = null;
  sheet.option.projectChoices = [first];
  screen.render();
  expect(screen.container.textContent).not.toContain("Move");
  expect(sheet.start).not.toHaveBeenCalled();
  expect(sheet.connect).not.toHaveBeenCalled();
  await screen.press("One");
  await screen.press("Move");
  expect(sheet.start).toHaveBeenCalledExactlyOnceWith({
    environmentId: "env-source",
    input: { threadId: "thread-1", environmentId: "env-target", projectId: "one" },
  });
});

it("never starts a move on refresh when a machine gains a unique match", async () => {
  using screen = openSheet();
  await screen.press("Cloud");
  await screen.press("Back");
  await screen.press("Cloud");
  await screen.press("Refresh");
  sheet.option.projectId = "unique";
  sheet.option.reason = null;
  sheet.option.projectSelectionRequired = false;
  screen.render();
  expect(sheet.start).not.toHaveBeenCalled();
  await screen.press("Cloud");
  expect(sheet.start).toHaveBeenCalledExactlyOnceWith({
    environmentId: "env-source",
    input: { threadId: "thread-1", environmentId: "env-target" },
  });
  expect(sheet.goBack).toHaveBeenCalledOnce();
});

it("clones a nested source project with its folder below the repository root", () => {
  sheet.git = true;
  sheet.connected = true;
  sheet.canRead = true;
  sheet.projects = [];
  let clone: (() => void) | undefined;
  function Probe() {
    const result = useHandoffProject(
      { environmentId: EnvironmentId.make("env-source"), threadId: ThreadId.make("thread-1") },
      { environmentId: EnvironmentId.make("env-target"), label: "Cloud" },
      true,
      false,
    );
    useLayoutEffect(() => {
      clone = result.clone;
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Probe />));
  clone!();
  act(() => root.unmount());

  expect(dispatch).toHaveBeenCalledWith({
    name: "AddProjectDestination",
    params: expect.objectContaining({
      environmentId: EnvironmentId.make("env-target"),
      remoteUrl: "https://github.com/acme/repo.git",
      subdirectory: "apps/web",
    }),
  });
});
