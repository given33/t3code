import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts";
const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  dirty: vi.fn(),
  confirm: vi.fn(),
  allowed: true,
  data: {
    single: true,
    files: [
      {
        name: "workflow.ts",
        source: "export const workflows = [];",
        problems: [] as { message: string }[],
      },
    ],
    problems: [] as { message: string }[],
  },
}));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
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
  TextInput: ({
    accessibilityLabel,
    value,
    onChangeText,
    editable,
    multiline,
  }: {
    accessibilityLabel: string;
    value: string;
    onChangeText: (value: string) => void;
    editable: boolean;
    multiline: boolean;
  }) =>
    multiline ? (
      <textarea
        aria-label={accessibilityLabel}
        value={value}
        onChange={(event) => onChangeText(event.target.value)}
        readOnly={!editable}
      />
    ) : (
      <input
        aria-label={accessibilityLabel}
        value={value}
        onChange={(event) => onChangeText(event.target.value)}
        readOnly={!editable}
      />
    ),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => mocks.allowed }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: vi.fn() }) }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({ data: mocks.data, error: null }),
  formatEnvironmentQueryError: String,
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    workflowDefinition: () => ({}),
    saveWorkflowDefinition: { permissionAtom: () => ({}) },
  },
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => mocks.save }));
vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({ environments: [], isReady: true }),
}));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: {},
  saveMobilePreferences: {},
}));
vi.mock("../../components/ui/Dialog", () => ({ confirm: mocks.confirm }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/RelativeTime", () => ({ RelativeTime: () => null }));
vi.mock("../../components/ui/Chip", () => ({ Chip: () => null }));
vi.mock("../../components/ui/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: () => null }));
vi.mock("../../components/ui/SegmentedControl", () => ({ SegmentedControl: () => null }));
vi.mock("./WorkflowSubject", () => ({
  useWorkflowSubjectOpener: () => vi.fn(),
  workflowSubjectLine: String,
}));
import { MobileWorkflowDefinitions, workflowDefinitionName } from "./WorkflowsScreen";
let root: Root, element: HTMLDivElement;
const render = async () => {
  await act(async () =>
    root.render(
      <MobileWorkflowDefinitions
        environmentId={EnvironmentId.make("env")}
        onDirtyChange={mocks.dirty}
      />,
    ),
  );
};
async function source(text: string) {
  const field = element.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="Workflow definition source"]',
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function save() {
  const button = [...element.querySelectorAll("button")].find(
    (item) => item.textContent === "Save definition",
  )!;
  await act(async () => button.click());
}
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  mocks.allowed = true;
  mocks.data = {
    single: true,
    files: [{ name: "workflow.ts", source: "export const workflows = [];", problems: [] }],
    problems: [],
  };
  mocks.save.mockResolvedValue({ _tag: "Success", value: { changed: true, problems: [] } });
  element = document.createElement("div");
  document.body.append(element);
  root = createRoot(element);
  await render();
});
afterEach(async () => {
  await act(async () => root.unmount());
  element.remove();
});
describe("mobile Workflow Definitions editor", () => {
  it("loads the single definition and saves edited source through the official command", async () => {
    expect(element.querySelector("textarea")?.value).toBe("export const workflows = [];");
    await source("export const workflows = [task];");
    expect(mocks.dirty).toHaveBeenLastCalledWith(true);
    await save();
    expect(mocks.dirty).toHaveBeenLastCalledWith(false);
    expect(mocks.save).toHaveBeenCalledWith({
      environmentId: "env",
      input: { name: "workflow.ts", source: "export const workflows = [task];" },
    });
    expect(element.textContent).not.toContain("changed on the server");
  });
  it("requires confirmation before replacing a concurrently changed definition", async () => {
    await source("local edit");
    mocks.data.files[0]!.source = "remote edit";
    await render();
    await save();
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.confirm).toHaveBeenCalledOnce();
    await act(async () => mocks.confirm.mock.calls[0]![0].onConfirm());
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({ input: { name: "workflow.ts", source: "local edit" } }),
    );
  });
  it("keeps validation problems visible and allows correcting an unsaved definition", async () => {
    mocks.save.mockResolvedValue({
      _tag: "Success",
      value: { changed: false, problems: [{ message: "Unknown workflow task" }] },
    });
    await source("invalid source");
    await save();
    expect(element.textContent).toContain("Unknown workflow task");
    expect(element.querySelector("textarea")?.value).toBe("invalid source");
  });
  it("keeps read-only definitions viewable while preventing writes", async () => {
    mocks.allowed = false;
    await render();
    expect(element.querySelector("textarea")?.readOnly).toBe(true);
    await save();
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("normalizes safe names and rejects traversal", () => {
    expect(workflowDefinitionName("my-workflow")).toBe("my-workflow.ts");
    expect(workflowDefinitionName("../secrets.ts")).toBeNull();
    expect(workflowDefinitionName("folder/a.ts")).toBeNull();
  });
});
