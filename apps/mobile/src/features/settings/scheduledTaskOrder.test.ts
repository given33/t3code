import { ScheduledTaskId, type ScheduledTask } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { orderScheduledTasks, moveScheduledTask } from "./scheduledTaskOrder";
const task = (id: string) => ({ id: ScheduledTaskId.make(id) }) as ScheduledTask;
describe("scheduled task ordering", () => {
  it("puts newly discovered tasks before a saved ordering and ignores removed IDs", () => {
    const tasks = [task("a"), task("b"), task("c")];
    expect(
      orderScheduledTasks(tasks, [ScheduledTaskId.make("removed"), tasks[2]!.id, tasks[0]!.id]).map(
        (item) => item.id,
      ),
    ).toEqual(["b", "c", "a"]);
    expect(orderScheduledTasks(tasks, undefined)).toBe(tasks);
  });
  it("moves only visible slots when a project filter is active", () => {
    const tasks = [task("a"), task("hidden"), task("b"), task("c")];
    expect(
      moveScheduledTask(
        tasks,
        new Set([tasks[0]!.id, tasks[2]!.id, tasks[3]!.id]),
        tasks[3]!.id,
        tasks[0]!.id,
      ),
    ).toEqual(["c", "hidden", "a", "b"]);
    expect(tasks.map((item) => item.id)).toEqual(["a", "hidden", "b", "c"]);
  });
  it("ignores missing or identical targets", () => {
    const tasks = [task("a"), task("b")],
      visible = new Set(tasks.map((item) => item.id));
    expect(moveScheduledTask(tasks, visible, tasks[0]!.id, tasks[0]!.id)).toBeUndefined();
    expect(
      moveScheduledTask(tasks, visible, ScheduledTaskId.make("deleted"), tasks[1]!.id),
    ).toBeUndefined();
  });
});
