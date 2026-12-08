import type { OrchestrationV2Subagent } from "@t3tools/contracts";
import {
  deriveWorkflowGroups,
  projectedSubagentsToRuntime,
} from "@t3tools/client-runtime/state/subagentRuntime";

/** Keep the same phase/member order as the official workflow rail. */
export function magpieSubagentGroups(subagents: readonly OrchestrationV2Subagent[]) {
  const runtime = projectedSubagentsToRuntime(subagents);
  const workflows = new Map(
    deriveWorkflowGroups(runtime).map((group) => [group.workflow.id, group]),
  );
  const members = new Set(
    [...workflows.values()].flatMap((group) =>
      [...group.phases.flatMap((phase) => phase.members), ...group.unphasedMembers].map(
        (agent) => agent.id,
      ),
    ),
  );
  const seen = new Set<string>();
  return runtime
    .filter((agent) => !members.has(agent.id))
    .map((agent) => {
      const group = workflows.get(agent.id);
      const ordered = group
        ? [
            group.workflow,
            ...group.phases.flatMap((phase) => phase.members),
            ...group.unphasedMembers,
          ]
        : [agent];
      return {
        id: agent.id,
        title: group?.workflow.workflowName ?? agent.title,
        agents: ordered.filter((child) => {
          if (!child.childThreadId || seen.has(child.childThreadId)) return false;
          seen.add(child.childThreadId);
          return true;
        }),
      };
    })
    .filter((group) => group.agents.length > 0);
}
