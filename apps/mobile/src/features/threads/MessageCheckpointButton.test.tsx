import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
const mocks = vi.hoisted(() => ({ revert: vi.fn(), alert: vi.fn(), scope: vi.fn(() => true) }));
vi.mock("react-native", () => ({
  Pressable: ({
    children,
    onPress,
    disabled,
  }: {
    children?: ReactNode;
    onPress: () => void;
    disabled?: boolean;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: mocks.alert }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../state/threads", () => ({ threadEnvironment: { revertCheckpoint: {} } }));
vi.mock("../../state/use-thread-detail", () => ({
  useQuietThreadStructure: () => ({ projection: {} }),
}));
vi.mock("../../state/session", () => ({ readEnvironmentScope: mocks.scope }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => mocks.revert }));
vi.mock("./threadCheckpoint", () => ({
  messageRevertCheckpoint: () => ({
    turnCount: 2,
    checkpointId: "checkpoint",
    scopeId: "scope",
    canRestoreFiles: true,
  }),
}));
import { MessageCheckpointButton } from "./MessageCheckpointButton";
let root: Root, element: HTMLDivElement;
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  mocks.scope.mockReturnValue(true);
  mocks.revert.mockResolvedValue({ _tag: "Success", value: undefined });
  element = document.createElement("div");
  document.body.append(element);
  root = createRoot(element);
  await act(async () =>
    root.render(
      <MessageCheckpointButton
        environmentId={EnvironmentId.make("env")}
        threadId={ThreadId.make("thread")}
        runId="run"
        inputIntent="turn_start"
      />,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  element.remove();
});
it("requires confirmation and sends the selected restoration scope", async () => {
  await act(async () => element.querySelector("button")!.click());
  expect(mocks.revert).not.toHaveBeenCalled();
  const choices = mocks.alert.mock.calls[0]![2] as { text: string; onPress?: () => void }[];
  expect(choices.map((choice) => choice.text)).toEqual([
    "Cancel",
    "Conversation only",
    "Conversation and files",
  ]);
  await act(async () => choices[2]!.onPress?.());
  expect(mocks.revert).toHaveBeenCalledWith({
    environmentId: "env",
    input: {
      threadId: "thread",
      turnCount: 2,
      checkpointId: "checkpoint",
      scopeId: "scope",
      restoreFiles: true,
    },
  });
});
it("enforces the current environment permission at confirmation time", async () => {
  await act(async () => element.querySelector("button")!.click());
  mocks.scope.mockReturnValue(false);
  await act(async () => mocks.alert.mock.calls[0]![2][1].onPress());
  expect(mocks.revert).not.toHaveBeenCalled();
});
