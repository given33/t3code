import { expect, it } from "@effect/vitest";
import { PlanId, TurnItemId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { command, local, now, project, projection } from "./UnifiedMirror.testkit.ts";
import { projectUnifiedMirror } from "./UnifiedMirrorProjector.ts";

it("keeps resumable work and unresolved prompts while bounding each tool output", () => {
  const record = projectUnifiedMirror(
    local,
    project,
    {
      ...projection,
      turnItems: [
        ...projection.turnItems,
        { ...command, id: TurnItemId.make("item:6"), type: "file_change", fileName: "src/main.ts" },
        {
          ...command,
          id: TurnItemId.make("item:7"),
          type: "command_execution",
          input: "build",
          output: `${"x".repeat(100000)}failure`,
          status: "failed",
          exitCode: 1,
        },
        {
          ...command,
          id: TurnItemId.make("item:8"),
          type: "todo_list",
          planId: PlanId.make("plan:1"),
          steps: [
            { id: "step:1", text: "Read", status: "completed" },
            { id: "step:2", text: "Edit", status: "running" },
            { id: "step:3", text: "Test", status: "pending" },
          ],
        },
        {
          ...command,
          id: TurnItemId.make("item:9"),
          type: "reasoning",
          text: "Reviewing results",
          streaming: false,
        },
      ],
    },
    9,
    DateTime.formatIso(now),
  );
  expect(record.turnItems[6]).toMatchObject({ truncated: true, exitCode: 1, status: "failed" });
  expect(record.turnItems[6]?.output?.length).toBeLessThanOrEqual(65536);
  expect(record.turnItems[6]?.output).toMatch(/failure$/);
  expect(record.turnItems[8]).toMatchObject({ type: "reasoning", output: "Reviewing results" });
  expect(record.executionState).toMatchObject({
    activeCommandSummary: "build",
    activeCommandStatus: "unknown",
    modifiedFiles: ["src/main.ts"],
    pendingApprovals: [{ summary: "Allow tests?" }],
    pendingUserInputs: [{ summary: "Which branch?" }],
    nextStep: "Allow tests?",
  });
  expect(record.executionState.completedSteps).toEqual(
    expect.arrayContaining([
      { title: "Read", status: "completed" },
      { title: "Edit", status: "in_progress" },
      { title: "Test", status: "pending" },
      { title: "build", status: "failed" },
    ]),
  );
});
