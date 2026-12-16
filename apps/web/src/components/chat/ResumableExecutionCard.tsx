import type { ResumableExecutionState, UnifiedMirrorHandoffHop } from "@t3tools/contracts";
import { T, useGT } from "gt-react";

export function ResumableExecutionCard({
  state,
  history,
}: {
  readonly state: ResumableExecutionState;
  readonly history: readonly UnifiedMirrorHandoffHop[];
}) {
  const gt = useGT();
  const command = {
    idle: gt`Idle`,
    completed: gt`Completed`,
    stopped_at_safe_boundary: gt`Stopped at a safe boundary`,
    unknown: gt`Status unknown`,
  }[state.activeCommandStatus];
  const steps = {
    completed: gt`Completed`,
    in_progress: gt`In progress`,
    pending: gt`Pending`,
    failed: gt`Failed`,
    stopped: gt`Stopped`,
  };
  return (
    <div className="chat-content-lane py-2">
      <details open className="rounded-lg border border-border/70 p-3 text-sm wrap-anywhere">
        <summary className="cursor-pointer font-medium">
          <T>Saved progress</T>
        </summary>
        <div className="mt-2 flex flex-col gap-1 text-xs text-muted-foreground">
          {history.map((hop) => (
            <div key={hop.handoffId}>
              {hop.fromLabel ?? hop.fromEnvironmentId} → {hop.toLabel ?? hop.toEnvironmentId}
            </div>
          ))}
          {state.completedSteps.length > 0 ? (
            <div className="whitespace-pre-wrap">
              {state.completedSteps
                .map((step) => `${steps[step.status]} · ${step.title}`)
                .join("\n")}
            </div>
          ) : null}
          {state.modifiedFiles.length > 0 ? (
            <div>
              <T>Modified files</T> · {state.modifiedFiles.join(", ")}
            </div>
          ) : null}
          <div>
            <T>Command</T> · {command} {state.activeCommandSummary}
          </div>
          {state.pendingApprovals.map((request) => (
            <div key={request.id}>
              <T>Awaiting approval</T> · {request.summary}
            </div>
          ))}
          {state.pendingUserInputs.map((request) => (
            <div key={request.id}>
              <T>Awaiting input</T> · {request.summary}
            </div>
          ))}
          {state.nextStep ? (
            <div className="font-medium text-foreground">
              <T>Next step</T> · {state.nextStep}
            </div>
          ) : null}
        </div>
      </details>
    </div>
  );
}
