import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import * as DateTime from "effect/DateTime";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
  openInspector: vi.fn(() => false),
  embed: "magpie-omni",
  turn: null as unknown,
}));
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({ children, onPress }: { children: ReactNode; onPress: () => void }) => (
    <button onClick={onPress}>{children}</button>
  ),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ dispatch: mocks.dispatch, goBack: vi.fn() }),
  StackActions: {
    popTo: (...args: unknown[]) => ({ type: "POP_TO", args }),
    replace: (...args: unknown[]) => ({ type: "REPLACE", args }),
  },
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => mocks.turn }));
vi.mock("../../state/threads", () => ({
  environmentThreadDetails: { turnSubagentsAtom: () => null },
}));
vi.mock("gt-react-native", () => ({
  T: ({ children }: { children: ReactNode }) => children,
  useGT: () => (value: string) => value,
  useMessages: () => (value: string) => value,
}));
vi.mock("expo-haptics", () => ({ selectionAsync: vi.fn() }));
vi.mock("../../components/ui/SheetHeader", () => ({ SheetHeader: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../native/sheet-surface", () => ({ NATIVE_GLASS_SHEET_BG_CLASS: "" }));
vi.mock("./SubagentRow", () => ({
  SubagentRow: ({ subagent }: { subagent: { title: string } }) => <span>{subagent.title}</span>,
}));
vi.mock("./SubagentStopButton", () => ({ SubagentStopButton: () => null }));
vi.mock("./use-visible-second-clock", () => ({ useVisibleSecondClock: () => 1000 }));
vi.mock("./ThreadWorkflowGroup", () => ({
  ThreadWorkflowGroup: ({ onOpen }: { onOpen: (id: string) => void }) => (
    <button onClick={() => onOpen("workflow-child")}>Workflow member</button>
  ),
}));
vi.mock("./threadAgentsPresentation", () => ({
  subagentThreadTarget: (agent: { childThreadId: string }, environmentId: string) => ({
    environmentId,
    threadId: agent.childThreadId,
  }),
}));
vi.mock("../../state/linkedThread", () => ({
  useLinkedThreadReach: () => ({ ownConnection: null, isLinked: () => false }),
}));
vi.mock("./thread-inspector-navigation", () => ({
  useOpenThreadInspector: () => mocks.openInspector,
}));
vi.mock("./useOpenLinkedThread", () => ({ useOpenLinkedThreadRead: () => vi.fn() }));
vi.mock("./MagpieEmbedContext", () => ({ useMagpieEmbed: () => ({ embeddedMode: mocks.embed }) }));
import { ThreadAgentsSheet } from "./ThreadAgentsSheet";

it.each(["ordinary", "workflow"])(
  "embedded %s selections dismiss the sheet and preserve the parent",
  (kind) => {
    vi.clearAllMocks();
    mocks.embed = "magpie-omni";
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const target = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("parent") };
    const row = {
      id: "agent",
      title: "Ordinary child",
      childThreadId: "ordinary-child",
      prompt: "",
      model: null,
      result: null,
      status: "completed",
      startedAt: null,
      completedAt: null,
      updatedAt: DateTime.makeUnsafe(0),
      ...(kind === "workflow" ? { workflow: { name: "Build", phases: [], agents: [] } } : {}),
    };
    mocks.turn = { subagents: [row], liveCount: 0 };
    const container = document.createElement("div"),
      root = createRoot(container);
    try {
      act(() => root.render(<ThreadAgentsSheet route={{ params: target }} />));
      act(() => container.querySelector<HTMLButtonElement>("button")!.click());
      const child = kind === "workflow" ? "workflow-child" : "ordinary-child";
      expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith({
        type: "POP_TO",
        args: [
          "Thread",
          { ...target, inspector: { type: "thread", environmentId: "env", threadId: child } },
          { merge: true },
        ],
      });
      expect(mocks.openInspector).toHaveBeenCalledWith(target, {
        type: "thread",
        environmentId: "env",
        threadId: child,
      });
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  },
);
