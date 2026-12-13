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
vi.mock("@effect/atom-react", () => ({
  useAtomMount: vi.fn(),
  useAtomValue: (value: unknown) => value,
}));
vi.mock("../../state/threads", () => ({
  environmentThreadDetails: { subagentsSourceAtom: () => mocks.turn },
  environmentThreadShells: { descendantSubagentsAtom: () => [] },
  threadFamilies: { mountAtom: () => null },
}));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../components/ui/ListSection", () => ({
  ListSection: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../components/ui/SheetPane", () => ({
  SheetPane: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../components/ui/TreeRow", () => ({
  TreeBranch: ({ children }: { children: ReactNode }) => children,
  TreeRow: ({ title, onPress }: { title: string; onPress: () => void }) => (
    <button onClick={onPress}>{title}</button>
  ),
}));
vi.mock("./SubagentStatusDot", () => ({
  SubagentStatusDot: () => null,
  SUBAGENT_TONE_TEXT_CLASS: {},
}));
vi.mock("./useSubagentStop", () => ({ useSubagentStop: () => null }));
vi.mock("../layout/workspace-inspector-sheet", async () => ({
  InspectorSheetContext: (await import("react")).createContext(null),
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
  SubagentMetadataSegments: () => null,
}));
vi.mock("./SubagentStopButton", () => ({ SubagentStopButton: () => null }));
vi.mock("./use-visible-second-clock", () => ({ useVisibleSecondClock: () => 1000 }));
vi.mock("./ThreadWorkflowGroup", () => ({
  MetaSeparator: () => null,
  ThreadWorkflowGroup: ({ onOpen }: { onOpen: (id: string) => void }) => (
    <button onClick={() => onOpen("workflow-child")}>Workflow member</button>
  ),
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
      threadId: target.threadId,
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
    mocks.turn = { subagents: [row], runs: [] };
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
        fromAgents: true,
      });
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  },
);
