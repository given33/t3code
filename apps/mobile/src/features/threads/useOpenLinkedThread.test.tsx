import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import { ThreadInspectorNavigationContext } from "./thread-inspector-navigation";

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
  warm: vi.fn(),
  inspector: vi.fn(() => false),
  step: "push" as "push" | "pop" | "stay",
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ dispatch: mocks.dispatch, getState: () => ({}) }),
  useRoute: () => ({ name: "Thread", params: { environmentId: "env", threadId: "parent" } }),
  StackActions: {
    push: (name: string, params: object) => ({ type: "push", name, params }),
    pop: () => ({ type: "pop" }),
  },
}));
vi.mock("../../lib/android-workspace-navigation", () => ({ linkedThreadStep: () => mocks.step }));
vi.mock("../../state/threads", () => ({ startOpeningEnvironmentThread: mocks.warm }));
vi.mock("./thread-inspector-navigation", async () => ({
  ThreadInspectorNavigationContext: (await import("react")).createContext(null),
  useOpenThreadInspector: () => mocks.inspector,
}));
function setup(inInspector = false) {
  vi.clearAllMocks();
  mocks.step = "push";
  mocks.inspector.mockReturnValue(false);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  let open!: ReturnType<typeof useOpenLinkedThread>;
  const intoInspector = vi.fn();
  function Harness() {
    open = useOpenLinkedThread();
    return null;
  }
  act(() =>
    root.render(
      <ThreadInspectorNavigationContext value={inInspector ? intoInspector : null}>
        <Harness />
      </ThreadInspectorNavigationContext>,
    ),
  );
  return {
    open: (threadId = "child") => open({ environmentId: "env", threadId }),
    intoInspector,
    [Symbol.dispose]() {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

describe("opening linked threads", () => {
  it("starts the detail subscription before a stack push", () => {
    using screen = setup();
    screen.open();
    expect(mocks.warm).toHaveBeenCalledWith("env", "child");
    expect(mocks.dispatch).toHaveBeenCalledWith({
      type: "push",
      name: "Thread",
      params: { environmentId: "env", threadId: "child" },
    });
    expect(mocks.warm.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.dispatch.mock.invocationCallOrder[0]!,
    );
    expect(mocks.warm.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.inspector.mock.invocationCallOrder[0]!,
    );
  });
  it.each([true, false])("warms before inspector opening (existing inspector %s)", (existing) => {
    using screen = setup(existing);
    mocks.inspector.mockReturnValue(true);
    screen.open();
    const inspector = existing ? screen.intoInspector : mocks.inspector;
    expect(mocks.warm.mock.invocationCallOrder[0]).toBeLessThan(
      inspector.mock.invocationCallOrder[0]!,
    );
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });
  it("does not add opening holds when staying on a thread or popping to its parent", () => {
    using screen = setup();
    mocks.step = "stay";
    screen.open();
    expect(mocks.warm).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
    mocks.step = "pop";
    screen.open("parent");
    expect(mocks.warm).not.toHaveBeenCalled();
    expect(mocks.dispatch).toHaveBeenCalledWith({ type: "pop" });
  });
});
