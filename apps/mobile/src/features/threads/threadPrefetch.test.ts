import { ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { makeThreadShellFixture } from "../../test-fixtures";
import { installThreadPrefetch, prefetchBudget, selectThreadsToPrefetch } from "./threadPrefetch";

const now = Date.parse("2026-01-02T00:00:00Z");
const recent = Array.from({ length: 10 }, (_, index) =>
  makeThreadShellFixture({
    id: ThreadId.make(`thread-${index}`),
    updatedAt: new Date(now - index * 1000).toISOString(),
  }),
);
const running = makeThreadShellFixture({
  id: ThreadId.make("running"),
  runtime: {
    status: "running",
    activeRunId: RunId.make("run"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError: null,
    updatedAt: "2026-01-01T00:00:00Z",
  },
});

describe("thread prefetch", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("prioritizes attention and running threads, excludes parked rows and bounds the warm set", () => {
    const threads = [
      ...recent,
      running,
      makeThreadShellFixture({ id: ThreadId.make("attention"), hasPendingUserInput: true }),
      makeThreadShellFixture({
        id: ThreadId.make("archived"),
        archivedAt: "2026-01-01T00:00:00Z",
        hasPendingApprovals: true,
      }),
      makeThreadShellFixture({
        id: ThreadId.make("parked"),
        settledOverride: "settled",
        hasPendingApprovals: true,
      }),
    ];
    const budget = prefetchBudget({ type: "CELLULAR" });
    const selected = selectThreadsToPrefetch(threads, budget, now, new Map());
    expect(selected.map((entry) => entry.threadId)).toEqual([
      "attention",
      "running",
      "thread-0",
      "thread-1",
    ]);
    const history = new Map(
      selected.map(({ key, fingerprint }) => [key, { fingerprint, time: now }]),
    );
    expect(selectThreadsToPrefetch(threads, budget, now + 44_999, history)).toEqual([]);
    expect(selectThreadsToPrefetch(threads, budget, now + 45_000, history)).toEqual([selected[1]]);
    expect(selectThreadsToPrefetch(threads, budget, now + 240_000, history)).toEqual(selected);
    expect(prefetchBudget({ type: "WIFI" })).toBe(8);
    expect(prefetchBudget({ type: "ETHERNET" })).toBe(8);
    expect(prefetchBudget({ isConnected: false })).toBe(0);
  });

  it("caps overlapping passes, stops immediately on background or disconnect, and releases on disposal", async () => {
    vi.useFakeTimers();
    let activity!: (active: boolean) => void;
    let memory!: () => void;
    let network!: (state: { isConnected: boolean }) => void;
    let schedule!: () => void;
    const leases = new Map<string, () => void>();
    const unsubscribe = vi.fn();
    const dispose = installThreadPrefetch({
      active: true,
      threads: () => recent,
      subscribe: (callback) => {
        schedule = callback;
        return unsubscribe;
      },
      onActivity: (update, lowMemory) => {
        activity = update;
        memory = lowMemory;
        return unsubscribe;
      },
      onNetwork: (update) => {
        network = update;
        return unsubscribe;
      },
      warm: ({ key }, done) => {
        leases.set(key, done);
        expect(leases.size).toBeLessThanOrEqual(2);
        return () => leases.delete(key);
      },
    });
    network({ isConnected: true });
    for (let pass = 0; pass < 5; pass++) {
      schedule();
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(leases.size).toBe(2);
    schedule();
    await vi.advanceTimersByTimeAsync(1_200);
    const [finishedKey, done] = [...leases.entries()][0]!;
    done();
    await Promise.resolve();
    expect(leases.has(finishedKey)).toBe(false);
    expect(leases.size).toBe(2);
    const stale = [...leases.values()][0]!;
    activity(false);
    expect(leases.size).toBe(0);
    stale();
    schedule();
    expect(vi.getTimerCount()).toBe(0);
    activity(true);
    await vi.advanceTimersByTimeAsync(1_200);
    expect(leases.size).toBe(2);
    network({ isConnected: false });
    expect(leases.size).toBe(0);
    network({ isConnected: true });
    await vi.advanceTimersByTimeAsync(1_200);
    memory();
    expect(leases.size).toBe(0);
    schedule();
    dispose();
    expect(unsubscribe).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("backs off timed-out attempts and releases synchronously warm atoms exactly once", async () => {
    vi.useFakeTimers();
    const release = vi.fn();
    let schedule!: () => void;
    const warm = vi.fn(({ threadId }: { threadId: string }, done: () => void) => {
      if (threadId === "thread-0") done();
      return release;
    });
    const dispose = installThreadPrefetch({
      active: true,
      threads: () => recent.slice(0, 2),
      subscribe: (callback) => {
        schedule = callback;
        return () => {};
      },
      onActivity: () => () => {},
      onNetwork: (update) => {
        update({});
        return () => {};
      },
      warm,
    });
    await vi.advanceTimersByTimeAsync(9_200);
    expect(release).toHaveBeenCalledTimes(2);
    schedule();
    await vi.advanceTimersByTimeAsync(1_200);
    expect(warm).toHaveBeenCalledTimes(2);
    dispose();
    expect(release).toHaveBeenCalledTimes(2);
  });

  it("drops the Wi-Fi backlog before running another job on cellular", async () => {
    vi.useFakeTimers();
    let network!: (state: { type: string }) => void;
    const jobs: Array<() => void> = [];
    const dispose = installThreadPrefetch({
      active: true,
      threads: () => recent,
      subscribe: () => () => {},
      onActivity: () => () => {},
      onNetwork: (update) => {
        network = update;
        return () => {};
      },
      warm: (_candidate, done) => {
        jobs.push(done);
        return () => {};
      },
    });
    network({ type: "WIFI" });
    await vi.advanceTimersByTimeAsync(1_200);
    expect(jobs).toHaveLength(2);
    network({ type: "CELLULAR" });
    for (const done of jobs) {
      done();
      await Promise.resolve();
    }
    await vi.advanceTimersByTimeAsync(1_200);
    expect(jobs).toHaveLength(4);
    dispose();
  });

  it("keeps warming other threads if one subscription fails synchronously", async () => {
    vi.useFakeTimers();
    const release = vi.fn();
    const warm = vi.fn(({ threadId }: { threadId: string }, done: () => void) => {
      if (threadId === recent[0]!.id) throw new Error("Thread no longer available");
      done();
      return release;
    });
    const dispose = installThreadPrefetch({
      active: true,
      threads: () => recent,
      subscribe: () => () => {},
      onActivity: () => () => {},
      onNetwork: (update) => {
        update({ type: "CELLULAR" });
        return () => {};
      },
      warm,
    });
    await vi.advanceTimersByTimeAsync(1_200);
    expect(warm).toHaveBeenCalledTimes(4);
    expect(release).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
    dispose();
  });
});
