import type { IssueListFilters, IssueProjectFilter } from "@t3tools/client-runtime/issue-list";
import { Atom } from "effect/reactivity";

export { issueSearchQuery, unofferedIssueFilters } from "@t3tools/client-runtime/issue-list";

/** Shared by the list and the sheets that search a tracker for a label or person. */
export const issueListFiltersAtom = Atom.make<IssueListFilters>({
  labels: [],
  assignee: null,
}).pipe(Atom.keepAlive, Atom.withLabel("mobile:issues:list-filters"));

/** Shared across compact and split issue lists so workspace layout changes keep the selected project. */
export const issueProjectFilterAtom = Atom.make<IssueProjectFilter | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:issues:project-filter"),
);

export const issueProjectFilterTouchedAtom = Atom.make(false).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:issues:project-filter-touched"),
);

export function issueProjectSelection(
  savedProject: IssueProjectFilter | null,
  projectTouched: boolean,
  defaultProject: IssueProjectFilter | null,
) {
  const project = projectTouched ? savedProject : (savedProject ?? defaultProject);
  return {
    project,
    customized:
      project?.environmentId !== defaultProject?.environmentId ||
      project?.projectId !== defaultProject?.projectId,
  };
}
