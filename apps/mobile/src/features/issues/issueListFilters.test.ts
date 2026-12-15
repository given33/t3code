import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { AtomRegistry } from "effect/reactivity";
import { expect, it } from "vite-plus/test";
import {
  issueProjectFilterAtom,
  issueProjectFilterTouchedAtom,
  issueProjectSelection,
} from "./issueListFilters";

it("keeps All projects or another host selected across issue lists until reset", () => {
  const registry = AtomRegistry.make();
  const magpie = {
    environmentId: EnvironmentId.make("local"),
    projectId: ProjectId.make("magpie"),
  };
  const remote = { ...magpie, environmentId: EnvironmentId.make("remote") };
  const selection = () =>
    issueProjectSelection(
      registry.get(issueProjectFilterAtom),
      registry.get(issueProjectFilterTouchedAtom),
      magpie,
    );
  try {
    expect(selection()).toEqual({ project: magpie, customized: false });
    registry.set(issueProjectFilterTouchedAtom, true);
    registry.set(issueProjectFilterAtom, null);
    expect(selection()).toEqual({ project: null, customized: true });
    registry.set(issueProjectFilterAtom, remote);
    expect(selection()).toEqual({ project: remote, customized: true });
    registry.set(issueProjectFilterTouchedAtom, false);
    registry.set(issueProjectFilterAtom, null);
    expect(selection()).toEqual({ project: magpie, customized: false });
    expect(issueProjectSelection({ ...magpie }, true, magpie).customized).toBe(false);
    expect(issueProjectSelection(null, false, null)).toEqual({ project: null, customized: false });
  } finally {
    registry.dispose();
  }
});
