import type {
  Preferences,
  PullRequestListControls,
  PullRequestListPreferences,
  PullRequestSavedView,
} from "../../persistence/mobile-preferences";

export {
  pullRequestViewMatches,
  type PullRequestSavedViewScope,
} from "@t3tools/client-runtime/pull-request-list";

export function withPullRequestListControls(
  saved: PullRequestListPreferences | undefined,
  environment: string | null,
  controls: PullRequestListControls,
  explicitProjectScope?: boolean,
): PullRequestListPreferences {
  const key = environment ?? "";
  const next = {
    ...saved,
    environmentId: saved?.environmentId ?? null,
    controls: { ...saved?.controls, [key]: controls },
  };
  if (explicitProjectScope === undefined) return next;
  const explicitProjectScopes = { ...saved?.explicitProjectScopes };
  if (explicitProjectScope) explicitProjectScopes[key] = true;
  else delete explicitProjectScopes[key];
  return { ...next, explicitProjectScopes };
}

/** Apply environment and controls in one preference write, retaining other environments' controls. */
export function pullRequestSavedViewPreferences(current: Preferences, view: PullRequestSavedView) {
  return {
    pullRequestListFilters: {
      ...withPullRequestListControls(
        current.pullRequestListFilters,
        view.environmentId,
        view.controls,
        true,
      ),
      environmentId: view.environmentId,
    },
  };
}
