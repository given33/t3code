import { projectMirroredThreadToProjection } from "@t3tools/client-runtime/linked-thread";
import { RegistryContext } from "@effect/atom-react";
import { initialThreadStreamState } from "@t3tools/client-runtime/state/thread-stream";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
  type UnifiedMirrorThreadRecord,
} from "@t3tools/contracts";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import { linkedThreadSurface } from "../../linkedThreadSurface";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { SidebarMirroredThreadsSection } from "../sidebar/SidebarMirroredThreadsSection";
import { LinkedThreadReader } from "./LinkedThreadPane";

const local = EnvironmentId.make("local");
const cloud = EnvironmentId.make("cloud");
const threadId = ThreadId.make("offline");
const at = "2026-12-16T00:00:00.000Z";
const record: UnifiedMirrorThreadRecord = {
  canonicalThreadId: "local/offline",
  sourceEnvironmentId: local,
  sourceEnvironmentLabel: "Laptop",
  sourceThreadId: threadId,
  ownerEnvironmentId: local,
  ownershipEpoch: 0,
  project: { id: ProjectId.make("project"), title: "Workspace", workspaceRoot: "/project" },
  title: "Offline conversation",
  status: "idle",
  branch: null,
  worktreePath: null,
  sourceSequence: 2,
  archivedAt: null,
  deletedAt: null,
  updatedAt: at,
  mirroredAt: at,
  messages: [
    {
      id: MessageId.make("message"),
      role: "user",
      text: "Saved message",
      streaming: false,
      runId: null,
      createdAt: at,
      updatedAt: at,
      attachments: [],
    },
  ],
  turnItems: [],
  pendingApprovals: [],
  handoffHistory: [],
  executionState: {
    completedSteps: [{ title: "Edit", status: "completed" }],
    modifiedFiles: ["index.ts"],
    activeCommandStatus: "stopped_at_safe_boundary",
    activeCommandSummary: "test",
    pendingApprovals: [],
    pendingUserInputs: [
      { id: "input", kind: "user_input", summary: "Select a folder", createdAt: at },
    ],
    nextStep: "Run tests",
    workspaceSyncRevision: null,
    capturedAt: at,
  },
};
const live = projectMirroredThreadToProjection({
  ...record,
  messages: record.messages.map((message) => ({ ...message, text: "Live message" })),
});
const surface = linkedThreadSurface({
  viaEnvironmentId: cloud,
  environmentId: local,
  threadId,
  label: "Laptop",
  title: null,
});

it("links a mirror through its host without requesting pairing", async () => {
  await using screen = await render(
    <SidebarMirroredThreadsSection
      entries={[{ viaEnvironmentId: cloud, entry: record }]}
      onOpen={vi.fn()}
    />,
  );
  await expect
    .element(screen.getByRole("link", { name: /Offline conversation.*Workspace.*Laptop/ }))
    .toHaveAttribute("href", "/linked/cloud/local/offline");
});

it("uses a supported host only while offline and returns to live read-only history without pairing", async () => {
  const target = { environmentId: cloud, input: { environmentId: local, threadId } };
  const view = peerLinkEnvironment.lastThreadView(target);
  const offline = {
    thread: initialThreadStreamState,
    history: { loading: false, failed: false },
    loadedHistory: null,
    error: { _tag: "PeerLinkThreadReadError", reason: "unreachable" },
    loadEarlier: vi.fn(),
  };
  const registry = AtomRegistry.make({
    initialValues: [
      [
        peerLinkEnvironment.threadView(target),
        AsyncResult.success(offline),
        { skipInitialRun: true },
      ],
      [view, offline, { skipInitialRun: true }],
      [
        peerLinkEnvironment.mirroredThread(target),
        AsyncResult.success({ thread: record }),
        { skipInitialRun: true },
      ],
    ],
  });
  using stack = new DisposableStack();
  stack.defer(() => registry.dispose());
  stack.defer(registry.mount(peerLinkEnvironment.threadView(target)));
  stack.defer(registry.mount(view));
  stack.defer(registry.mount(peerLinkEnvironment.mirroredThread(target)));
  const pane = (supportsMirror: boolean) => (
    <RegistryContext value={registry}>
      <div style={{ height: 650 }}>
        <LinkedThreadReader
          via="Cloud"
          supportsMirror={supportsMirror}
          panelRef={null}
          surface={surface}
          visible
        />
      </div>
    </RegistryContext>
  );
  await using screen = await render(pane(false));
  await expect.element(page.getByText("Offline mirror · Read-only")).not.toBeInTheDocument();
  await expect.element(page.getByText("Connect to interact")).toBeInTheDocument();
  await screen.rerender(pane(true));
  expect(registry.get(view)?.error).toEqual(offline.error);
  expect(registry.get(peerLinkEnvironment.mirroredThread(target))._tag).toBe("Success");
  await expect.element(page.getByText("Offline mirror · Read-only")).toBeInTheDocument();
  await expect.element(page.getByText("Saved message")).toBeInTheDocument();
  await expect.element(page.getByText(/Stopped at a safe boundary/)).toBeInTheDocument();
  await expect.element(page.getByText(/Select a folder/)).toBeInTheDocument();
  await expect.element(page.getByText(/Execution machine: Laptop/)).toBeInTheDocument();
  await expect.element(page.getByText("Connect to interact")).not.toBeInTheDocument();
  await act(() =>
    registry.set(view, {
      ...offline,
      error: null,
      thread: { ...initialThreadStreamState, projection: live },
    }),
  );
  await expect.element(page.getByText("Live message")).toBeInTheDocument();
  await expect.element(page.getByText("Offline mirror · Read-only")).not.toBeInTheDocument();
  await expect.element(page.getByText("Connect to interact")).toBeInTheDocument();
  expect(screen.router?.state.location.pathname).toBe("/");
});
