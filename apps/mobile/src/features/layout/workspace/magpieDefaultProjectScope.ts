import { inferProjectTitleFromPath } from "@t3tools/client-runtime/state/projects";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import type { MagpieEmbedConfig } from "../../threads/MagpieEmbedContext";

function magpieMatchPriority(project: EnvironmentProject) {
  const identity = project.repositoryIdentity;
  if (
    identity?.canonicalKey.toLowerCase().endsWith("/magpie-omni-remote") ||
    identity?.displayName?.toLowerCase() === "given33/magpie-omni-remote"
  ) {
    return 3;
  }
  const title = project.title.trim().toLowerCase();
  if (title === "magpieomni" || title === "magpie-omni-remote") return 2;
  return inferProjectTitleFromPath(project.workspaceRoot).toLowerCase() === "magpie-omni-remote"
    ? 1
    : 0;
}

export function resolveDefaultMagpieProjectScope(
  projects: readonly EnvironmentProject[],
  options: {
    readonly embeddedMode: MagpieEmbedConfig["embeddedMode"];
    readonly environmentId?: string | null;
    readonly preferredEnvironmentId?: string | null | undefined;
    readonly canUseEnvironment?: (environmentId: EnvironmentId) => boolean;
  },
): { readonly environmentId: EnvironmentId; readonly projectId: ProjectId } | null {
  if (options.embeddedMode !== "magpie-omni") return null;
  let best: EnvironmentProject | undefined;
  let bestScore = 0;
  for (const project of projects) {
    if (
      project.isScratch ||
      (options.environmentId && project.environmentId !== options.environmentId) ||
      options.canUseEnvironment?.(project.environmentId) === false
    ) {
      continue;
    }
    const priority = magpieMatchPriority(project);
    if (priority === 0) continue;
    const score = priority * 2 + Number(project.environmentId === options.preferredEnvironmentId);
    if (
      !best ||
      score > bestScore ||
      (score === bestScore &&
        (project.environmentId < best.environmentId ||
          (project.environmentId === best.environmentId && project.id < best.id)))
    ) {
      best = project;
      bestScore = score;
    }
  }
  return best ? { environmentId: best.environmentId, projectId: best.id } : null;
}
