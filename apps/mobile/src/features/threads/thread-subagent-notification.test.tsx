import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";
import * as atomReact from "@effect/atom-react";
import * as environment from "@t3tools/client-runtime/environment";
import * as providerDisplay from "@t3tools/client-runtime/state/provider-instance-display";
import * as subagentDisplay from "@t3tools/client-runtime/state/subagent-display";
import * as subagentRuntime from "@t3tools/client-runtime/state/subagentRuntime";
import * as threadExecution from "@t3tools/client-runtime/state/thread-execution";
import * as threadSubagents from "@t3tools/client-runtime/state/thread-subagents";
import {
  EnvironmentId,
  NodeId,
  ThreadId,
  type OrchestrationV2Notification,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";
import * as translations from "gt-react-native";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

import { cn } from "../../lib/cn";
import * as elapsed from "./subagent-card-presentation";
import * as notifications from "./subagent-notification-presentation";
import * as presentation from "./threadAgentsPresentation";

const requireMobile = NodeModule.createRequire(import.meta.url);
const babel = requireMobile("@babel/core") as {
  transformFileSync(file: string, options: Record<string, unknown>): { code: string };
};
const config = requireMobile("../../../babel.config.js")({ cache: () => {} });

function compileComponent(file: string) {
  const filename = NodePath.resolve(__dirname, `${file}.tsx`);
  const { code } = babel.transformFileSync(filename, {
    babelrc: false,
    configFile: false,
    plugins: config.plugins,
    presets: [[requireMobile.resolve("babel-preset-expo"), { enableBabelRuntime: false }]],
    caller: {
      name: "metro",
      bundler: "metro",
      platform: "ios",
      isDev: false,
      isServer: false,
      isNodeModule: false,
      supportsStaticESM: false,
      supportsReactCompiler: true,
    },
  });
  return NodeVM.compileFunction(code, ["require", "exports"], { filename });
}

const components = ["./SubagentStatusDot", "./SubagentRow", "./thread-subagent-group"].map(
  (file) => ({ file, load: compileComponent(file) }),
);
const environmentId = EnvironmentId.make("env");
const threadId = ThreadId.make("parent");
const childThreadId = ThreadId.make("child");
const createdAt = "2026-12-16T12:34:00.000Z";
const timestamp = new Date(createdAt).toLocaleTimeString([], {
  hour: "numeric",
  minute: "2-digit",
});
const agent = {
  id: NodeId.make("review"),
  threadId,
  childThreadId,
  title: "Review patch",
  prompt: "Review the changes",
  status: "idle",
  model: "gpt-5.4",
  result: "No regressions found",
  startedAt: DateTime.makeUnsafe(0),
  completedAt: null,
};
const notification: OrchestrationV2Notification = {
  source: { kind: "delegated_task", taskIds: [agent.id] },
  outcome: "completed",
  summary: "Review finished",
};

type ViewProps = { children?: ReactNode; className?: string };
type PressableProps = ViewProps & {
  testID: string;
  accessibilityLabel: string;
  accessibilityRole: string;
  disabled?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
};

function renderNotice(subagents: readonly object[], notice = notification) {
  const threadAtom = vi.fn(() => Atom.make({ projection: { subagents } }));
  const openInspector = vi.fn(() => true);
  const openLinkedRead = vi.fn();
  const dispatch = vi.fn();
  const onCopyRow = vi.fn();
  const pressables = new Map<string, PressableProps>();
  const modules: Record<string, unknown> = {
    "@effect/atom-react": atomReact,
    "gt-react-native": translations,
    "@t3tools/client-runtime/environment": environment,
    "@t3tools/client-runtime/state/provider-instance-display": providerDisplay,
    "@t3tools/client-runtime/state/subagent-display": subagentDisplay,
    "@t3tools/client-runtime/state/subagentRuntime": subagentRuntime,
    "@t3tools/client-runtime/state/thread-execution": threadExecution,
    "@t3tools/client-runtime/state/thread-subagents": threadSubagents,
    "./subagent-notification-presentation": notifications,
    "./subagent-card-presentation": elapsed,
    "./threadAgentsPresentation": presentation,
    "../../lib/cn": { cn },
    "react-native": {
      View: ({ children, className }: ViewProps) => <div className={className}>{children}</div>,
      Pressable: (props: PressableProps) => {
        pressables.set(props.testID, props);
        return <button className={props.className}>{props.children}</button>;
      },
    },
    "../../components/ui/AppText": {
      AppText: ({ children, className }: ViewProps) => (
        <span className={className}>{children}</span>
      ),
    },
    "../../components/ui/AppSymbol": {
      SymbolView: ({ name }: { name: string }) => <span data-symbol={name} />,
    },
    "../../components/ProviderIcon": { ProviderIcon: () => null },
    "../../state/server": {},
    "../../state/threads": { environmentThreadDetails: { threadAtom } },
    "../../state/entities": {
      useEnvironmentServerConfig: () => null,
      useThreadShell: () => null,
      useProject: () => null,
    },
    "../../state/linkedThread": {
      useLinkedThreadReach: () => ({ ownConnection: () => undefined, isLinked: () => true }),
    },
    "@react-navigation/native": {
      useNavigation: () => ({ dispatch }),
      StackActions: { push: (name: string, params: object) => ({ name, params }) },
    },
    "./thread-inspector-navigation": { useOpenThreadInspector: () => openInspector },
    "./useOpenLinkedThread": { useOpenLinkedThreadRead: () => openLinkedRead },
    "./use-visible-second-clock": { useVisibleSecondClock: () => 65_000 },
    "./work-log-layout": {},
  };
  const resolve = (name: string) => (name in modules ? modules[name] : requireMobile(name));
  for (const { file, load } of components) {
    const exports = {};
    load(resolve, exports);
    modules[file] = exports;
  }
  const { ThreadSubagentNotificationRow } = modules[
    "./thread-subagent-group"
  ] as typeof import("./thread-subagent-group");
  const markup = renderToStaticMarkup(
    <ThreadSubagentNotificationRow
      environmentId={environmentId}
      notification={{ ...notice, threadId }}
      createdAt={createdAt}
      onCopyRow={onCopyRow}
      fallback={<span>{notice.summary}</span>}
    />,
  );
  const card = pressables.get("thread-subagent-notification-card");
  return { markup, card, onCopyRow, threadAtom, openInspector, openLinkedRead, dispatch };
}

it("shows the completed result and notification time and opens the child in the inspector", () => {
  const { markup, card, onCopyRow, threadAtom, openInspector, dispatch } = renderNotice([agent]);
  expect(threadAtom).toHaveBeenCalledWith({ environmentId, threadId });
  expect(markup).toContain(agent.title);
  expect(markup).toContain("Completed");
  expect(markup).toContain(agent.result);
  expect(markup).toContain(timestamp);
  expect(markup).toContain("bg-adaptive-emerald-600-400");
  expect(markup).toContain("chevron.right");
  expect(card?.accessibilityRole).toBe("link");
  expect(card?.accessibilityLabel).toContain(agent.result);
  card!.onPress!();
  expect(openInspector).toHaveBeenCalledWith(
    { environmentId, threadId },
    { type: "thread", environmentId, threadId: childThreadId },
  );
  expect(dispatch).not.toHaveBeenCalled();
  card!.onLongPress!();
  expect(onCopyRow).toHaveBeenCalledOnce();
});

it("renders a failure before child creation without a dead link and still allows copying", () => {
  const { markup, card, onCopyRow } = renderNotice(
    [{ ...agent, result: null, childThreadId: null }],
    {
      ...notification,
      outcome: "failed",
      detail: "Provider unavailable",
    },
  );
  expect(markup).toContain("Failed");
  expect(markup).toContain("bg-adaptive-rose-600-400");
  expect(markup).toMatch(/text-adaptive-rose-600-400[^>]*>Provider unavailable</);
  expect(markup).not.toContain("chevron.right");
  expect(card?.onPress).toBeUndefined();
  expect(card?.disabled).not.toBe(true);
  card!.onLongPress!();
  expect(onCopyRow).toHaveBeenCalledOnce();
});

it("preserves the original log row if the projection has no matching task", () => {
  const { markup, card } = renderNotice([{ ...agent, id: NodeId.make("another-task") }]);
  expect(card).toBeUndefined();
  expect(markup).toBe(`<span>${notification.summary}</span>`);
});

it("shows live progress after a resume and pushes the child when no inspector is available", () => {
  const { markup, card, openInspector, dispatch } = renderNotice(
    [{ ...agent, status: "running", progress: "Checking tests" }],
    {
      ...notification,
      source: { kind: "subagent", childThreadId },
    },
  );
  expect(markup).toContain("Working");
  expect(markup).toContain("Checking tests");
  expect(markup).not.toContain(timestamp);
  openInspector.mockReturnValue(false);
  card!.onPress!();
  expect(dispatch).toHaveBeenCalledWith({
    name: "Thread",
    params: { environmentId, threadId: childThreadId },
  });
});

it("opens a cancelled remote task read-only through its parent environment", () => {
  const remoteChild = {
    environmentId: EnvironmentId.make("remote"),
    threadId: childThreadId,
    label: "Remote",
  };
  const { markup, card, openLinkedRead, openInspector, dispatch } = renderNotice(
    [{ ...agent, childThreadId: null, remoteChild }],
    {
      ...notification,
      outcome: "cancelled",
    },
  );
  expect(markup).toContain("Cancelled");
  card!.onPress!();
  const linked = { viaEnvironmentId: environmentId, label: remoteChild.label };
  expect(openLinkedRead).toHaveBeenCalledWith(
    { environmentId: remoteChild.environmentId, threadId: childThreadId, linked },
    linked,
    agent.title,
    { source: { environmentId, threadId } },
  );
  expect(openInspector).not.toHaveBeenCalled();
  expect(dispatch).not.toHaveBeenCalled();
});
