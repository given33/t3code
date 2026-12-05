import "~/index.css";
import { useState } from "react";
import { EnvironmentId, NodeId, ProviderDriverKind, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import * as Cause from "effect/Cause";
import { ToastProvider } from "../ui/toast";
import { AsyncResult } from "effect/reactivity";
import { render } from "../../../test/render";
import { makeThreadProjectionFixture } from "../../test-fixtures";
import { FloatingSubagentsPill } from "./FloatingSubagentsPill";
import { MobileThreadAgentsSheet } from "./MobileThreadAgentsSheet";
import { ComposerAttachButton, ComposerAttachInput } from "./ComposerAttachmentStrip";
import { mobileAgent } from "./mobileAgentFixtures.test-fixtures";
import { orchestrationEnvironment } from "../../state/orchestration";
import { threadEnvironment } from "../../state/threads";

const mocks = vi.hoisted(() => ({ interrupt: vi.fn(), stop: vi.fn(), linked: vi.fn() }));
vi.mock(import("@effect/atom-react"), async (original) => ({
  ...(await original()),
  useAtomValue: (() => true) as never,
}));
vi.mock(import("../../state/environments"), () => ({
  useEnvironmentProviders: (() => new Map()) as never,
}));
vi.mock(import("../../state/linkedThreadView"), () => ({
  useLinkedThreadOpener: ((_ref: unknown, remote: unknown) =>
    remote === undefined ? null : { open: mocks.linked }) as never,
}));
vi.mock(import("../../state/use-atom-command"), () => ({
  useAtomCommand: ((command: unknown) =>
    command === orchestrationEnvironment.stopWorkflow
      ? mocks.stop
      : command === threadEnvironment.interruptTurn
        ? mocks.interrupt
        : vi.fn()) as never,
}));
vi.mock(import("../../state/query"), () => ({
  useEnvironmentQuery: (() => ({
    data: { children: [] },
    error: null,
    isPending: false,
    refresh: vi.fn(),
  })) as never,
}));

const environmentId = EnvironmentId.make("environment");
const threadId = ThreadId.make("thread-test");
function setup() {
  mocks.interrupt.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  mocks.stop.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  mocks.linked.mockReset();
}

it("hides without agents or when find/desktop disables the pill and opens the complete list", async () => {
  setup();
  const projection = { ...makeThreadProjectionFixture(), subagents: [mobileAgent()] };
  const scroll = vi.fn();
  const ui = (visible: boolean, subagents = projection.subagents) => (
    <FloatingSubagentsPill
      environmentId={environmentId}
      threadId={threadId}
      projection={{ ...projection, subagents }}
      visible={visible}
      bottom={120}
      showScrollToEnd
      onScrollToEnd={scroll}
    />
  );
  await using screen = await render(ui(false));
  await expect.element(page.getByText("1/1", { exact: true })).not.toBeInTheDocument();
  await screen.rerender(ui(true, []));
  await expect.element(page.getByText("1/1", { exact: true })).not.toBeInTheDocument();
  await screen.rerender(ui(true));
  const scrollButton = page.getByRole("button", { name: "Scroll to end", exact: true });
  await scrollButton.click();
  expect(scroll).toHaveBeenCalledOnce();
  const agentBox = page
    .getByRole("button", { name: "1 of 1 agents working" })
    .element()
    .getBoundingClientRect();
  const scrollBox = scrollButton.element().getBoundingClientRect();
  expect(scrollBox.left - agentBox.right).toBe(10);
  await page.getByRole("button", { name: "1 of 1 agents working" }).click();
  await expect.element(page.getByRole("dialog", { name: "Agents", exact: true })).toBeVisible();
  await expect.element(page.getByRole("button", { name: /Mobile implementation/ })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect
    .element(page.getByRole("dialog", { name: "Agents", exact: true }))
    .not.toBeInTheDocument();
  await screen.rerender(ui(true, [mobileAgent({ status: "completed" })]));
  await expect.element(page.getByText("1 done", { exact: true })).toBeVisible();
});

it("navigates to a local child and closes the sheet", async () => {
  setup();
  const close = vi.fn();
  await using screen = await render(
    <MobileThreadAgentsSheet
      environmentId={environmentId}
      threadId={threadId}
      subagents={[mobileAgent()]}
      open
      onOpenChange={close}
    />,
  );
  await page.getByRole("button", { name: /Mobile implementation/ }).click();
  expect(close).toHaveBeenCalledWith(false);
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/environment/child-worker"),
  );
});

it("opens remote children using the linked-thread callback", async () => {
  setup();
  const close = vi.fn();
  await using _screen = await render(
    <MobileThreadAgentsSheet
      environmentId={environmentId}
      threadId={threadId}
      subagents={[
        mobileAgent({
          childThreadId: null,
          remoteChild: {
            environmentId: EnvironmentId.make("remote"),
            threadId: ThreadId.make("remote-child"),
            label: "Remote host",
          },
        }),
      ]}
      open
      onOpenChange={close}
    />,
  );
  await page.getByRole("button", { name: /Mobile implementation/ }).click();
  expect(close).toHaveBeenCalledWith(false);
  expect(mocks.linked).toHaveBeenCalledWith("main");
});

it.each([false, true])(
  "confirms stopping through the official command (workflow=%s)",
  async (workflow) => {
    setup();
    const agent = workflow
      ? mobileAgent({
          origin: "provider_native",
          driver: ProviderDriverKind.make("claudeAgent"),
          nativeTaskRef: {
            driver: ProviderDriverKind.make("claudeAgent"),
            nativeId: "workflow-native",
            strength: "strong",
          },
          workflow: { name: "Mobile workflow", phases: [], agents: [] },
        })
      : mobileAgent();
    await using _screen = await render(
      <MobileThreadAgentsSheet
        environmentId={environmentId}
        threadId={threadId}
        subagents={[
          agent,
          mobileAgent({ id: NodeId.make("done"), title: "Completed review", status: "completed" }),
        ]}
        open
        onOpenChange={vi.fn()}
      />,
    );
    await expect.element(page.getByText("Completed review", { exact: true })).toBeVisible();
    await page
      .getByRole("button", { name: workflow ? "Stop workflow" : "Stop agent", exact: true })
      .click();
    expect(mocks.interrupt).not.toHaveBeenCalled();
    expect(mocks.stop).not.toHaveBeenCalled();
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await vi.waitFor(() =>
      expect(workflow ? mocks.stop : mocks.interrupt).toHaveBeenCalledWith({
        environmentId,
        input: { threadId, subagentId: agent.id },
      }),
    );
  },
);

function AttachmentHarness({ native }: { readonly native: boolean }) {
  const [input, setInput] = useState<HTMLInputElement | null>(null);
  return (
    <>
      <ComposerAttachButton isNativeNav={native} onOpenPicker={() => input?.click()} />
      <ComposerAttachInput
        ref={setInput}
        addComposerAttachments={vi.fn().mockResolvedValue(true)}
        focusComposer={vi.fn()}
      />
    </>
  );
}
it.each([false, true])(
  "keeps the official unrestricted file picker with the correct icon (native=%s)",
  async (native) => {
    setup();
    await using screen = await render(<AttachmentHarness native={native} />);
    const input = screen.container.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(input.multiple).toBe(true);
    expect(input.hasAttribute("accept")).toBe(false);
    const attach = page.getByRole("button", { name: "Attach files", exact: true });
    expect(
      attach.element().querySelector(native ? ".lucide-plus" : ".lucide-paperclip"),
    ).not.toBeNull();
    using click = vi.spyOn(input, "click").mockImplementation(() => {});
    await attach.click();
    expect(click).toHaveBeenCalledOnce();
  },
);

it("opens provider-native read-only work when the agent has no navigable child", async () => {
  setup();
  function NativeHarness() {
    const [open, setOpen] = useState(true);
    return (
      <MobileThreadAgentsSheet
        environmentId={environmentId}
        threadId={threadId}
        subagents={[mobileAgent({ childThreadId: null, origin: "provider_native" })]}
        open={open}
        onOpenChange={setOpen}
      />
    );
  }
  await using _screen = await render(<NativeHarness />);
  await page.getByRole("button", { name: /Mobile implementation/ }).click();
  await expect
    .element(page.getByRole("dialog", { name: "Subagent work", exact: true }))
    .toBeVisible();
  await expect
    .element(page.getByText("Read only. These subagents cannot take messages.", { exact: true }))
    .toBeVisible();
});

it("keeps the workflow phases, completed members and failure details reachable", async () => {
  setup();
  const agent = mobileAgent({
    workflow: {
      phases: [{ index: 0, title: "Review" }],
      agents: [
        {
          index: 0,
          label: "Failed check",
          phaseIndex: 0,
          state: "failed",
          result: "Compilation failed in the child",
          model: "deepseek-v4.1-flash",
          effort: "max",
        },
        {
          index: 1,
          label: "Finished check",
          state: "completed",
          childThreadId: ThreadId.make("finished-child"),
        },
      ],
    },
  });
  await using screen = await render(
    <MobileThreadAgentsSheet
      environmentId={environmentId}
      threadId={threadId}
      subagents={[agent]}
      open
      onOpenChange={vi.fn()}
    />,
  );
  await expect.element(page.getByRole("heading", { name: "Review", exact: true })).toBeVisible();
  await expect
    .element(page.getByText("Compilation failed in the child", { exact: true }))
    .toBeVisible();
  await page.getByRole("button", { name: /Finished check/ }).click();
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/environment/finished-child"),
  );
});

it("reports a rejected interrupt and leaves the agent controls usable", async () => {
  setup();
  mocks.interrupt.mockResolvedValue(AsyncResult.failure(Cause.fail(new Error("Connection lost"))));
  await using _screen = await render(
    <ToastProvider timeout={0}>
      <MobileThreadAgentsSheet
        environmentId={environmentId}
        threadId={threadId}
        subagents={[mobileAgent()]}
        open
        onOpenChange={vi.fn()}
      />
    </ToastProvider>,
  );
  await page.getByRole("button", { name: "Stop agent", exact: true }).click();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect.element(page.getByText("Could not stop subagent", { exact: true })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Stop agent", exact: true })).toBeEnabled();
});
