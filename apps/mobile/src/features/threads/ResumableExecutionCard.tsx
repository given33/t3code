import type { ResumableExecutionState, UnifiedMirrorThreadRecord } from "@t3tools/contracts";
import { T, useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";

export function ResumableExecutionCard({
  state,
  pendingApprovals,
}: {
  readonly state: ResumableExecutionState;
  readonly pendingApprovals: UnifiedMirrorThreadRecord["pendingApprovals"];
}) {
  const gt = useGT();
  const command = {
    idle: gt`Idle`,
    completed: gt`Completed`,
    stopped_at_safe_boundary: gt`Stopped at a safe boundary`,
    unknown: gt`Status unknown`,
  }[state.activeCommandStatus];
  const status = {
    completed: gt`Completed`,
    in_progress: gt`In progress`,
    pending: gt`Pending`,
    failed: gt`Failed`,
    stopped: gt`Stopped`,
  };
  const requests = new Map(
    [...state.pendingApprovals, ...pendingApprovals, ...state.pendingUserInputs].map((request) => [
      request.id,
      request,
    ]),
  );
  return (
    <View className="gap-1.5 rounded-xl border border-border-subtle bg-screen p-3">
      <Text className="font-t3-bold text-sm text-foreground">
        <T>Saved progress</T>
      </Text>
      {state.completedSteps.length > 0 ? (
        <Text selectable className="text-xs text-foreground-secondary">
          {state.completedSteps.map((step) => `${status[step.status]} · ${step.title}`).join("\n")}
        </Text>
      ) : null}
      {state.modifiedFiles.length > 0 ? (
        <View>
          <Text className="text-xs text-foreground-secondary">{gt`Modified files (${{ count: state.modifiedFiles.length }})`}</Text>
          <Text selectable className="font-mono text-xs text-foreground-secondary">
            {state.modifiedFiles.join("\n")}
          </Text>
        </View>
      ) : null}
      <Text selectable className="text-xs text-foreground-secondary">
        {gt`Command · ${{ status: command }}`}
        {state.activeCommandSummary ? `\n${state.activeCommandSummary}` : null}
      </Text>
      {[...requests.values()].map((request) => (
        <Text key={request.id} selectable className="text-xs text-foreground-secondary">
          {request.kind === "approval"
            ? gt`Awaiting approval · ${{ summary: request.summary }}`
            : gt`Awaiting input · ${{ summary: request.summary }}`}
        </Text>
      ))}
      {state.nextStep ? (
        <Text
          selectable
          className="font-t3-medium text-sm text-foreground"
        >{gt`Next step · ${{ step: state.nextStep }}`}</Text>
      ) : null}
    </View>
  );
}
