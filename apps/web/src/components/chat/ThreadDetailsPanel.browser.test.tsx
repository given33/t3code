import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  AuthSourceControlWriteScope,
  EnvironmentId,
  ProjectId,
  ThreadId,
  type AuthSessionState,
  type ScopedThreadRef,
  ThreadIssueLink,
  type ThreadPullRequestLink,
  type VcsRef,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

const decodeIssueLink = Schema.decodeUnknownSync(ThreadIssueLink);
const SCRATCH_ROOT = "/home/user/.t3/scratch";

const state = vi.hoisted(() => ({
  workspaceRoot: "",
  folder: "",
  pullRequests: [] as unknown[],
  issues: [] as unknown[],
  configLoaded: true,
  hasServerThread: true,
  statusAtom: null as unknown,
  refsAtom: null as unknown,
  options: vi.fn(),
  pendingOptions: null as unknown,
  probe: false,
  retry: vi.fn(),
  start: vi.fn(),
  running: false,
}));

vi.mock(import("~/state/presentation"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentPresentation: () => ({
    isReady: true,
    presentation: {
      connection: { phase: "connected" },
      entry: { target: { label: "This Mac", routes: [] } },
    } as never,
  }),
}));

vi.mock(import("~/state/peerLinks"), async (importOriginal) => {
  const actual = await importOriginal();
  const names = Atom.make(AsyncResult.initial(true));
  return {
    ...actual,
    peerLinkEnvironment: { ...actual.peerLinkEnvironment, names: (() => names) as never },
  };
});

vi.mock(import("~/state/threadHandoff"), async (importOriginal) => {
  const actual = await importOriginal();
  const checked = Atom.make(() => state.retry.mock.calls.length > 0);
  const probe = Atom.readable(
    (get) => {
      const recovered = get(checked);
      return AsyncResult.success({
        options: [
          {
            environmentId: "other",
            label: "Studio",
            reason: recovered ? null : "Not answering right now.",
            projectId: recovered ? "project" : null,
          },
        ],
      });
    },
    (refresh) => {
      state.retry();
      refresh(checked);
    },
  );
  const options = Atom.make(
    AsyncResult.success({
      options: [
        { environmentId: "other", label: "Server", reason: null, projectId: "project" },
        {
          environmentId: "choose",
          label: "Studio",
          reason: "Select a folder",
          projectSelectionRequired: true,
          projectId: null,
        },
        { environmentId: "offline", label: "Laptop", reason: "Offline", projectId: null },
      ],
    }),
  );
  return {
    ...actual,
    threadHandoffEnvironment: {
      ...actual.threadHandoffEnvironment,
      options: ((target: unknown) => {
        state.options(target);
        return state.pendingOptions ?? (state.probe ? probe : options);
      }) as never,
      start: {
        ...actual.threadHandoffEnvironment.start,
        run: (_registry: unknown, target: unknown) => {
          state.start(target);
          return Effect.succeed({ state: "pending" });
        },
      } as never,
    },
  };
});

// The read of t3.json is a cache: a re-read is the only way to see what is on disk now.
const t3File = vi.hoisted(() => ({
  disk: "",
  cached: "",
  listeners: new Set<() => void>(),
}));

vi.mock(import("~/components/files/projectFilesQueryState"), async (importOriginal) => {
  const actual = await importOriginal();
  const { useSyncExternalStore } = await import("react");
  return {
    ...actual,
    useProjectFileQuery: ((_environmentId: unknown, _cwd: string, relativePath: string | null) => {
      const contents = useSyncExternalStore(
        (listener) => {
          t3File.listeners.add(listener);
          return () => t3File.listeners.delete(listener);
        },
        () => t3File.cached,
      );
      const refresh = () => {
        t3File.cached = t3File.disk;
        for (const listener of t3File.listeners) listener();
      };
      const data =
        relativePath === "t3.json" && contents !== ""
          ? { relativePath, contents, byteLength: contents.length, truncated: false }
          : null;
      return {
        data,
        error: null,
        isPending: false,
        readError: null,
        isNotFile: false,
        isFile: data !== null,
        refresh,
      };
    }) as never,
  };
});

vi.mock(import("~/state/entities"), async (importOriginal) => {
  const threadShell = (ref: unknown) =>
    ref === null || !state.hasServerThread
      ? null
      : {
          id: "thread",
          environmentId: "environment",
          projectId: "project",
          worktreePath: state.folder,
          branch: null,
          runtime: null,
          pullRequests: state.pullRequests,
          issues: state.issues,
        };
  return {
    ...(await importOriginal()),
    useProject: ((ref: unknown) =>
      ref === null
        ? null
        : {
            id: "project",
            environmentId: "environment",
            title: state.workspaceRoot === SCRATCH_ROOT ? "No project" : "plain",
            workspaceRoot: state.workspaceRoot,
            scripts: [],
          }) as never,
    useProjects: (() => []) as never,
    useQuietThreadShell: threadShell as never,
    useThreadShell: ((ref: unknown) => ({
      ...threadShell(ref),
      latestRun: null,
      runtime: state.running ? { status: "running", activeRunId: "run" } : null,
    })) as never,
    readThreadShell: threadShell as never,
    useServerConfigs: (() =>
      new Map(
        state.configLoaded
          ? [
              [
                EnvironmentId.make("environment"),
                {
                  scratchWorkspaceRoot: SCRATCH_ROOT,
                  environment: { capabilities: { pullRequests: true } },
                },
              ],
            ]
          : [],
      )) as never,
  };
});
vi.mock(import("~/state/session"), async (importOriginal) => {
  const actual = await importOriginal();
  const session = Atom.make(
    AsyncResult.success({
      authenticated: true,
      scopes: [AuthSourceControlWriteScope],
      auth: {
        policy: "remote-reachable",
        bootstrapMethods: ["one-time-token"],
        sessionMethods: ["bearer-access-token"],
        sessionCookieName: "t3_session",
      },
    } as const satisfies AuthSessionState),
  );
  return {
    ...actual,
    environmentSession: {
      ...actual.environmentSession,
      sessionStateAtom: (() => session) as never,
    },
  };
});
// Neither folder is a repository by default, which is what the server reports for both.
vi.mock(import("~/state/vcs"), async (importOriginal) => {
  const actual = await importOriginal();
  const notARepo = Atom.make(
    AsyncResult.success({
      isRepo: false,
      hasPrimaryRemote: false,
      isDefaultRef: false,
      refName: null,
      hasWorkingTreeChanges: false,
      workingTree: { files: [], insertions: 0, deletions: 0 },
      hasUpstream: false,
      aheadCount: 0,
      behindCount: 0,
      aheadOfDefaultCount: 0,
      pr: null,
    }),
  );
  return {
    ...actual,
    vcsEnvironment: {
      ...actual.vcsEnvironment,
      status: (() => state.statusAtom ?? notARepo) as never,
      listRefs: (() => state.refsAtom) as never,
      refreshLocalStatusForPicker: {
        ...actual.vcsEnvironment.refreshLocalStatusForPicker,
        run: () => Effect.void,
      } as never,
      switchRef: {
        ...actual.vcsEnvironment.switchRef,
        run: (_registry: unknown, target: { input: { refName: string } }) =>
          Effect.succeed({ refName: target.input.refName }),
      } as never,
    },
  };
});

import "~/index.css";
import { render } from "../../../test/render";
import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { useRightPanelStore } from "../../rightPanelStore";
import { PopoverCreateHandle } from "../ui/popover";
import { ChatCanvasContext } from "./ChatCanvasContext";
import { resolveChatCanvasLayout } from "./chatCanvasLayout";
import { ThreadDetailsPanel } from "./ThreadDetailsPanel";
import { AppAtomRegistryProvider, appAtomRegistry } from "../../rpc/atomRegistry";
import { openThreadHandoffDialog } from "../../state/threadHandoff";
import { ThreadHandoffDialogHost } from "./ThreadHandoffDialog";

const threadRef: ScopedThreadRef = {
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("thread"),
};
const container = { width: 1200, height: 800 };
const placement = { x: 908, y: 0, right: 12, width: 280, height: 400 } as const;

function setup(input: {
  workspaceRoot: string;
  folder: string;
  pullRequests?: ThreadPullRequestLink[];
  issues?: ThreadIssueLink[];
  configLoaded?: boolean;
  hasServerThread?: boolean;
  repo?: { currentBranch: string; refs: readonly VcsRef[] };
  workingTree?: { insertions: number; deletions: number };
  draftId?: DraftId;
}) {
  state.configLoaded = input.configLoaded ?? true;
  state.workspaceRoot = input.workspaceRoot;
  state.folder = input.folder;
  state.pullRequests = input.pullRequests ?? [];
  state.issues = input.issues ?? [];
  state.hasServerThread = input.hasServerThread ?? true;
  state.statusAtom = input.repo
    ? Atom.make(
        AsyncResult.success({
          isRepo: true,
          hasPrimaryRemote: true,
          isDefaultRef: false,
          refName: input.repo.currentBranch,
          hasWorkingTreeChanges: input.workingTree !== undefined,
          workingTree: {
            rootPath: input.workspaceRoot,
            files: [],
            insertions: input.workingTree?.insertions ?? 0,
            deletions: input.workingTree?.deletions ?? 0,
          },
          hasUpstream: false,
          aheadCount: 0,
          behindCount: 0,
          aheadOfDefaultCount: 0,
          pr: null,
        }),
      )
    : null;
  state.refsAtom = input.repo
    ? Atom.make(
        AsyncResult.success({
          refs: input.repo.refs,
          isRepo: true,
          hasPrimaryRemote: true,
          nextCursor: null,
          totalCount: input.repo.refs.length,
        }),
      )
    : null;
  useRightPanelStore.setState({ threadPanelVisibilityByThreadKey: {} });
  const anchor = document.createElement("div");
  document.body.append(anchor);
  return {
    anchor: { current: anchor },
    handle: PopoverCreateHandle(),
    [Symbol.dispose]: () => {
      if (input.draftId) useComposerDraftStore.getState().clearDraftThread(input.draftId);
      anchor.remove();
    },
  };
}

const machines = (["This Mac", "Server"] as const).map((label, index) => ({
  environmentId: EnvironmentId.make(index === 0 ? "environment" : "other"),
  projectId: ProjectId.make("project"),
  label,
  isPrimary: index === 0,
  machine: "server" as const,
}));

function Panel({
  fixture,
  draftId,
  draftEnvMode,
  worktreePath,
  isGitRepo = false,
  offersWorkspaceModes = false,
  forceNewWorktree = false,
  onMachines = false,
  onThreadHandoff,
  onSelectHandoffTarget,
  active = false,
  withScripts = false,
}: {
  fixture: ReturnType<typeof setup>;
  draftId?: DraftId;
  /** Renders an unsent draft in this mode instead of a started thread. */
  draftEnvMode?: "local" | "worktree";
  worktreePath?: string | null;
  isGitRepo?: boolean;
  offersWorkspaceModes?: boolean;
  forceNewWorktree?: boolean;
  onMachines?: boolean;
  onThreadHandoff?: () => void;
  onSelectHandoffTarget?: (id: EnvironmentId) => void;
  active?: boolean;
  withScripts?: boolean;
}) {
  const noop = () => {};
  const scriptResult = async () => ({ ok: true }) as never;
  return (
    <ChatCanvasContext
      value={{
        container,
        lane: { padding: 48, minChatWidth: 640 },
        layout: resolveChatCanvasLayout({ container, preview: null }),
        previewKey: null,
        measureDetailsCard: noop,
        detailsCardTopInset: 0,
        preferredDetailsCard: placement,
        detailsCardPlacement: placement,
      }}
    >
      <ThreadDetailsPanel
        anchor={fixture.anchor}
        handle={fixture.handle}
        environmentId={threadRef.environmentId}
        threadId={threadRef.threadId}
        projectId={ProjectId.make("project")}
        {...(draftId ? { draftId } : {})}
        composerDraftTarget={draftId ?? threadRef}
        worktreePath={
          worktreePath !== undefined
            ? worktreePath
            : draftEnvMode === undefined
              ? state.folder
              : null
        }
        isServerThread={draftEnvMode === undefined}
        activeProjectName={state.workspaceRoot === SCRATCH_ROOT ? "No project" : "plain"}
        activeProjectScripts={withScripts ? [] : undefined}
        preferredScriptId={null}
        keybindings={[]}
        availableEditors={[]}
        showOpenInPicker={false}
        openInShortcutEnabled={false}
        gitCwd={state.folder}
        workspaceMutationId={null}
        isGitRepo={isGitRepo}
        offersWorkspaceModes={offersWorkspaceModes}
        forceNewWorktree={forceNewWorktree}
        envLocked={draftEnvMode === undefined}
        onThreadHandoff={onThreadHandoff}
        threadHandoffTarget={onSelectHandoffTarget ? threadRef : undefined}
        onSelectHandoffTarget={onSelectHandoffTarget}
        isThreadActiveForHandoff={active}
        availableEnvironments={onMachines ? machines : []}
        {...(onMachines ? { onEnvironmentChange: noop } : {})}
        onEnvModeChange={noop}
        envMode={draftEnvMode ?? "local"}
        startFromOrigin={false}
        onStartFromOriginChange={noop}
        onComposerFocusRequest={noop}
        onRunProjectScript={noop}
        onAddProjectScript={scriptResult}
        onUpdateProjectScript={scriptResult}
        onDeleteProjectScript={scriptResult}
        usage={{} as never}
        taskList={null}
      />
    </ChatCanvasContext>
  );
}

it("rechecks a timed-out machine in the Chinese menu without starting a handoff", async () => {
  using fixture = setup({ workspaceRoot: "/work/plain", folder: "/work/plain" });
  state.start.mockClear();
  state.retry.mockClear();
  state.probe = true;
  const select = vi.fn();
  try {
    await using _screen = await render(
      <Panel
        fixture={fixture}
        onMachines
        onSelectHandoffTarget={select}
        onThreadHandoff={vi.fn()}
      />,
      { locale: "zh" },
    );
    await page.getByRole("button", { name: /This Mac/ }).click();
    await expect.element(page.getByText("当前机器")).toBeInTheDocument();
    await expect.element(page.getByText("已关联的机器")).toBeInTheDocument();
    await expect.element(page.getByText("在另一台机器上继续…")).toBeInTheDocument();
    await expect
      .element(page.getByRole("menuitem", { name: /Studio.*暂未响应/ }))
      .toHaveAttribute("aria-disabled", "true");
    await page.getByRole("menuitem", { name: /重新检查/ }).click();
    expect(state.retry).toHaveBeenCalledOnce();
    await expect
      .element(page.getByRole("menuitem", { name: /Studio.*在线/ }))
      .not.toHaveAttribute("aria-disabled", "true");
    expect(state.start).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
  } finally {
    state.probe = false;
  }
});

it("offers only handoff on a locked machine and leaves drafts on their regular picker", async () => {
  using fixture = setup({ workspaceRoot: "/work/plain", folder: "/work/plain" });
  const handoff = vi.fn();
  await using screen = await render(<Panel fixture={fixture} onMachines />);
  const trigger = page.getByRole("button", { name: /Run context: This Mac/ });
  await expect.element(page.getByText("This Mac", { exact: true })).toBeInTheDocument();
  await expect.element(trigger).toBeEnabled();
  await trigger.click();
  await expect
    .element(page.getByRole("menuitem", { name: /This Mac.*Online/ }))
    .toHaveAttribute("aria-disabled", "true");
  await expect
    .element(page.getByRole("menuitem", { name: /Continue on another machine/ }))
    .not.toBeInTheDocument();
  await trigger.click();
  await screen.rerender(<Panel fixture={fixture} onMachines onThreadHandoff={handoff} />);
  await trigger.click();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
  await page.getByRole("menuitem", { name: "Continue on another machine…" }).click();
  expect(handoff).toHaveBeenCalledOnce();
  await screen.rerender(
    <Panel fixture={fixture} onMachines draftEnvMode="local" onThreadHandoff={handoff} />,
  );
  await trigger.click();
  await expect.element(page.getByRole("menuitemradio", { name: /Server/ })).toBeInTheDocument();
  await expect
    .element(page.getByRole("menuitem", { name: /Continue on another machine/ }))
    .not.toBeInTheDocument();
});

it("preselects the chosen machine and stops an active run only after confirmation", async () => {
  using _fixture = setup({ workspaceRoot: "/work/plain", folder: "/work/plain" });
  state.start.mockClear();
  state.running = true;
  try {
    openThreadHandoffDialog(threadRef, { initialTargetEnvironmentId: EnvironmentId.make("other") });
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <ThreadHandoffDialogHost />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(page.getByText(/current run will stop at a safe boundary/))
      .toBeInTheDocument();
    expect(state.start).not.toHaveBeenCalled();
    await page.getByRole("button", { name: "Move to Server" }).click();
    expect(state.start).toHaveBeenCalledExactlyOnceWith({
      environmentId: "environment",
      input: { threadId: "thread", environmentId: "other", stopActiveRun: true },
    });
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  } finally {
    state.running = false;
  }
});

it("shares the embedded panel probe and never moves using a cached destination", async () => {
  using fixture = setup({ workspaceRoot: "/work/plain", folder: "/work/plain" });
  state.options.mockClear();
  state.start.mockClear();
  const select = vi.fn();
  const result = {
    options: [{ environmentId: "other", label: "Studio", reason: null, projectId: "project" }],
  };
  const reply = Atom.make<AsyncResult.AsyncResult<typeof result>>(
    AsyncResult.success(result, { timestamp: 1 }),
  );
  const read = vi.fn();
  state.pendingOptions = Atom.make((get) => {
    read();
    return get(reply);
  });
  const show = (route: string) => {
    document.documentElement.dataset.magpieDetailsRoute = route;
    window.dispatchEvent(new Event("magpie-details-visibility"));
  };
  const panel = (permitted: boolean) => (
    <AppAtomRegistryProvider>
      <Panel
        fixture={fixture}
        onMachines
        {...(permitted ? { onSelectHandoffTarget: select } : {})}
      />
    </AppAtomRegistryProvider>
  );
  try {
    await using screen = await render(panel(true));
    show("/environment/previous");
    expect(read).not.toHaveBeenCalled();
    show("/environment/thread");
    show("/environment/thread");
    expect(read).toHaveBeenCalledOnce();
    await page.getByRole("button", { name: /Run context: This Mac/ }).click();
    await expect
      .element(page.getByRole("menuitem", { name: /Studio.*Checking…/ }))
      .toHaveAttribute("aria-disabled", "true");
    expect(read).toHaveBeenCalledOnce();
    expect(state.start).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
    appAtomRegistry.set(reply, AsyncResult.success(result, { waiting: true }));
    await expect
      .element(page.getByRole("menuitem", { name: /Studio.*Checking…/ }))
      .toHaveAttribute("aria-disabled", "true");
    appAtomRegistry.set(reply, AsyncResult.success(result));
    await expect
      .element(page.getByRole("menuitem", { name: /Studio.*Online/ }))
      .not.toHaveAttribute("aria-disabled", "true");
    appAtomRegistry.set(reply, AsyncResult.initial(true));
    await expect.element(page.getByText("Asking linked machines…")).toBeInTheDocument();
    const trigger = document.querySelector(
      '[data-thread-details-card] [data-composer-context-control][aria-expanded="true"]',
    );
    const popup = document.getElementById(trigger!.getAttribute("aria-controls")!);
    expect(popup?.matches('[data-slot="menu-popup"]')).toBe(true);
    expect(
      popup?.querySelector(
        '[data-slot="menu-group"] [data-slot="menu-item"][aria-disabled="true"] [role="status"]',
      ),
    ).not.toBeNull();
    await screen.rerender(panel(false));
    await expect.element(page.getByText("Linked machines")).not.toBeInTheDocument();
    appAtomRegistry.set(reply, AsyncResult.success(result));
    await expect.element(page.getByRole("menuitem", { name: /Studio/ })).not.toBeInTheDocument();
    expect(state.start).not.toHaveBeenCalled();
  } finally {
    delete document.documentElement.dataset.magpieDetailsRoute;
    state.pendingOptions = null;
  }
});

it("asks on open, moves only on an idle click and confirms active or project-dependent moves", async () => {
  using fixture = setup({ workspaceRoot: "/work/plain", folder: "/work/plain" });
  state.start.mockClear();
  state.options.mockClear();
  const select = vi.fn();
  const panel = (active: boolean) => (
    <Panel fixture={fixture} onMachines onSelectHandoffTarget={select} active={active} />
  );
  await using screen = await render(panel(false));
  expect(state.options).not.toHaveBeenCalled();
  const trigger = page.getByRole("button", { name: /Run context: This Mac/ });
  await trigger.click();
  await expect
    .element(page.getByRole("menuitem", { name: /Laptop.*Offline/ }))
    .toHaveAttribute("aria-disabled", "true");
  expect(state.options).toHaveBeenCalledWith({
    environmentId: "environment",
    input: { threadId: "thread" },
  });
  expect(state.start).not.toHaveBeenCalled();
  await page.getByRole("menuitem", { name: /Studio/ }).click();
  expect(select).toHaveBeenCalledWith("choose");
  await screen.rerender(panel(true));
  await trigger.click();
  await page.getByRole("menuitem", { name: /Server/ }).click();
  expect(select).toHaveBeenCalledWith("other");
  expect(state.start).not.toHaveBeenCalled();
  await screen.rerender(panel(false));
  await trigger.click();
  await page.getByRole("menuitem", { name: /Server/ }).click();
  expect(state.start).toHaveBeenCalledExactlyOnceWith({
    environmentId: "environment",
    input: { threadId: "thread", environmentId: "other" },
  });
});

it("updates the draft base branch instead of checking out a previous worktree when forceNewWorktree is set", async () => {
  const worktreePath = "/work/repo/.t3/worktrees/prev";
  const draftId = DraftId.make("multi-model-draft");
  using fixture = setup({
    workspaceRoot: "/work/repo",
    folder: worktreePath,
    hasServerThread: false,
    repo: {
      currentBranch: "t3/previous",
      refs: [
        { name: "t3/previous", current: true, isDefault: false, worktreePath },
        { name: "feature", current: false, isDefault: false, worktreePath: null },
        { name: "main", current: false, isDefault: true, worktreePath: "/work/repo" },
      ],
    },
    draftId,
  });
  const store = useComposerDraftStore.getState();
  store.setProjectDraftThreadId(
    scopeProjectRef(threadRef.environmentId, ProjectId.make("project")),
    draftId,
  );
  store.setDraftThreadContext(draftId, {
    branch: "t3/previous",
    worktreePath,
    envMode: "worktree",
  });

  await using _screen = await render(
    <Panel
      fixture={fixture}
      draftId={draftId}
      draftEnvMode="worktree"
      worktreePath={worktreePath}
      isGitRepo
      offersWorkspaceModes
      forceNewWorktree
    />,
  );

  const branchTrigger = page.getByRole("combobox", { name: /^Branch:/ });
  await expect.element(branchTrigger).toHaveAccessibleName("Branch: From t3/previous");
  await branchTrigger.click();
  await page.getByRole("option", { name: "feature", exact: true }).click();

  await expect.element(branchTrigger).toHaveAccessibleName("Branch: From feature");
  expect(useComposerDraftStore.getState().getDraftSession(draftId)).toMatchObject({
    branch: "feature",
    worktreePath: null,
    envMode: "worktree",
  });
});

it("names the Changes row's line counts in words for screen readers", async () => {
  using fixture = setup({
    workspaceRoot: "/work/repo",
    folder: "/work/repo",
    repo: {
      currentBranch: "feature",
      refs: [{ name: "feature", current: true, isDefault: false, worktreePath: "/work/repo" }],
    },
    workingTree: { insertions: 84, deletions: 2 },
  });

  await using _screen = await render(<Panel fixture={fixture} isGitRepo />);

  const changes = page.getByRole("button", { name: /^Changes/ });
  await expect.element(changes).toHaveAccessibleName(/84 additions, 2 deletions/);
});

it("lists a linked issue when the project root is not a repository", async () => {
  using fixture = setup({
    workspaceRoot: "/work/plain",
    folder: "/work/plain",
    issues: [
      decodeIssueLink({
        tracker: "jira",
        host: "example.atlassian.net",
        scope: "PROJ",
        key: "PROJ-7",
        projectId: "project",
        url: "https://example.atlassian.net/browse/PROJ-7",
        source: "agent",
        linkedAt: "2026-12-10T00:00:00.000Z",
        displayKey: "PROJ-7",
        title: "Linked from a plain folder",
      }),
    ],
  });

  await using _screen = await render(<Panel fixture={fixture} />);

  await expect
    .element(page.getByRole("link", { name: "Issue PROJ-7: Linked from a plain folder" }))
    .toBeInTheDocument();
});
