import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import * as DateTime from "effect/DateTime";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { usePrewarmThreadSubagents } from "./usePrewarmThreadSubagents";

const mocks = vi.hoisted(() => ({
  mount: vi.fn(),
  stateAtom: vi.fn((env: string, id: string) => env + ":" + id),
}));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: { mount: mocks.mount } }));
vi.mock("../../state/threads", () => ({ environmentThreads: { stateAtom: mocks.stateAtom } }));
function Harness(props: Parameters<typeof usePrewarmThreadSubagents>[0]) {
  usePrewarmThreadSubagents(props);
  return null;
}
const child = (id: string | null, time: number, status: "running" | "completed" = "completed") => ({
  childThreadId: id === null ? null : ThreadId.make(id),
  updatedAt: DateTime.makeUnsafe(time),
  status,
});

it("staggers active and recent children, deduplicates and releases holds on blur, parent change and unmount", () => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  const releases: ReturnType<typeof vi.fn>[] = [];
  mocks.mount.mockImplementation(() => {
    const release = vi.fn();
    releases.push(release);
    return release;
  });
  const root = createRoot(document.createElement("div"));
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  const props: ComponentProps<typeof Harness> = {
    environmentId: EnvironmentId.make("env"),
    parentThreadId: ThreadId.make("parent"),
    enabled: true,
    subagents: [
      child(null, 100),
      child("parent", 100),
      child("active", 0, "running"),
      ...Array.from({ length: 10 }, (_, i) => child("child-" + i, i + 1)),
      child("child-9", 11),
    ],
  };
  const render = (updates: Partial<typeof props> = {}) =>
    act(() => root.render(<Harness {...props} {...updates} />));
  render();
  expect(mocks.mount).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(200));
  expect(mocks.mount).toHaveBeenCalledExactlyOnceWith("env:active");
  act(() => vi.advanceTimersByTime(240));
  expect(mocks.mount.mock.calls.map(([atom]) => atom)).toEqual([
    "env:active",
    "env:child-9",
    "env:child-8",
  ]);
  render({ subagents: [...props.subagents] });
  expect(mocks.mount).toHaveBeenCalledTimes(3);
  expect(releases.every((release) => release.mock.calls.length === 0)).toBe(true);
  render({ subagents: [child("child-9", 20), child("new", 21)] });
  act(() => vi.advanceTimersByTime(250));
  expect(mocks.mount).toHaveBeenCalledTimes(4);
  expect(releases.filter((release) => release.mock.calls.length === 1)).toHaveLength(2);
  render({
    environmentId: EnvironmentId.make("other"),
    parentThreadId: ThreadId.make("other-parent"),
    subagents: [child("new", 1)],
  });
  expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
  act(() => vi.advanceTimersByTime(250));
  expect(mocks.mount).toHaveBeenLastCalledWith("other:new");
  render({ enabled: false });
  expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
  render({ subagents: [child("last", 1)] });
  act(() => root.unmount());
  expect(vi.getTimerCount()).toBe(0);
  expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
});

it("also prewarms workflow members when the coordinator has no child thread", () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.mount.mockClear();
  mocks.mount.mockImplementation(() => vi.fn());
  const root = createRoot(document.createElement("div"));
  try {
    act(() =>
      root.render(
        <Harness
          environmentId={EnvironmentId.make("env")}
          parentThreadId={ThreadId.make("parent")}
          enabled
          subagents={[
            {
              ...child(null, 0),
              workflow: {
                agents: [
                  {
                    index: 0,
                    label: "Member",
                    state: "running",
                    childThreadId: ThreadId.make("member"),
                  },
                ],
              },
            } as never,
          ]}
        />,
      ),
    );
    act(() => vi.advanceTimersByTime(200));
    expect(mocks.mount).toHaveBeenCalledExactlyOnceWith("env:member");
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
