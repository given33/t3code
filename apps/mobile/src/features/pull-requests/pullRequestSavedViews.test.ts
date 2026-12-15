import { expect, it } from "vite-plus/test";
import type { PullRequestSavedView } from "../../persistence/mobile-preferences";
import {
  pullRequestSavedViewPreferences,
  withPullRequestListControls,
} from "./pullRequestSavedViews";

const view = {
  id: "review",
  name: "Review queue",
  environmentId: "remote",
  query: "bug",
  controls: {
    state: "open",
    involvement: "reviewing",
    filters: {
      author: "me",
      draft: "hide",
      labels: [["bug", "fix"], ["urgent"]],
      excludedLabels: ["hold", "later"],
    },
    sort: "created",
    projectId: "project",
    projectEnvironmentId: "remote",
  },
} as const satisfies PullRequestSavedView;

it("applies a view's environment and controls while keeping other environments' controls", () => {
  const local = { state: "merged", involvement: "authored", filters: {}, sort: "oldest" } as const;
  expect(
    pullRequestSavedViewPreferences(
      { pullRequestListFilters: { environmentId: "local", controls: { local } } },
      view,
    ),
  ).toEqual({
    pullRequestListFilters: {
      environmentId: "remote",
      controls: { local, remote: view.controls },
      explicitProjectScopes: { remote: true },
    },
  });
});

it("keeps an explicit All projects view across sort changes until that scope is reset", () => {
  const controls = { state: "open", involvement: "all", filters: {}, sort: "updated" } as const;
  const remote = withPullRequestListControls(undefined, "remote", view.controls, true);
  const all = pullRequestSavedViewPreferences(
    { pullRequestListFilters: remote },
    { ...view, environmentId: null, controls },
  ).pullRequestListFilters;
  const sorted = withPullRequestListControls(all, null, { ...controls, sort: "oldest" });
  expect(sorted.explicitProjectScopes).toEqual({ remote: true, "": true });
  expect(sorted.controls[""]?.projectId).toBeUndefined();
  const reset = withPullRequestListControls(sorted, null, controls, false);
  expect(reset.explicitProjectScopes).toEqual({ remote: true });
  expect(reset.controls.remote).toEqual(view.controls);
  expect(sorted.explicitProjectScopes?.[""]).toBe(true);
});

it("distinguishes legacy state changes from explicitly selecting All projects", () => {
  const controls = { state: "closed", involvement: "all", filters: {}, sort: "created" } as const;
  const legacy = { environmentId: "local", controls: { local: controls } };
  const sorted = withPullRequestListControls(legacy, "local", { ...controls, sort: "oldest" });
  expect(sorted.explicitProjectScopes).toBeUndefined();
  const selected = withPullRequestListControls(sorted, "local", controls, true);
  expect(selected.explicitProjectScopes).toEqual({ local: true });
  expect(selected.environmentId).toBe("local");
});
