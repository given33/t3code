import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { resolveDefaultMagpieProjectScope } from "./magpieDefaultProjectScope";

const embedded = { embeddedMode: "magpie-omni" } as const;
const local = EnvironmentId.make("local");
const remote = EnvironmentId.make("remote");
const repository = (name: string) => ({
  canonicalKey: `github.com/${name}`,
  locator: {
    source: "git-remote" as const,
    remoteName: "origin",
    remoteUrl: `https://github.com/${name}`,
  },
});
const t3: EnvironmentProject = {
  id: ProjectId.make("t3"),
  environmentId: local,
  title: "T3 Code 源码",
  workspaceRoot: "D:\\t3code",
  repositoryIdentity: repository("pingdotgg/t3code"),
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};
const magpie = {
  ...t3,
  id: ProjectId.make("magpie"),
  title: "MagpieOmni",
  workspaceRoot: "D:\\Projects\\magpie-omni-remote",
  repositoryIdentity: repository("given33/Magpie-Omni-Remote"),
};
const scope = { environmentId: local, projectId: magpie.id };

describe("Magpie list project scope", () => {
  it("selects MagpieOmni alongside the official T3 project only when embedded", () => {
    const projects = [t3, magpie];
    expect(resolveDefaultMagpieProjectScope(projects, embedded)).toEqual(scope);
    expect(resolveDefaultMagpieProjectScope(projects, { embeddedMode: "standalone" })).toBeNull();
  });

  it("ranks repository identity above a preferred host's title and path fallbacks", () => {
    const byTitle = { ...t3, environmentId: remote, title: "  mAGpieOmni  " };
    const byPath = { ...t3, workspaceRoot: "/work/magpie-omni-remote/" };
    const byKey = { ...t3, id: magpie.id, repositoryIdentity: magpie.repositoryIdentity };
    const byDisplayName = {
      ...byKey,
      repositoryIdentity: {
        ...repository("mirror/fork"),
        displayName: "Given33/Magpie-Omni-Remote",
      },
    };
    for (const match of [byKey, byDisplayName]) {
      expect(
        resolveDefaultMagpieProjectScope([byTitle, byPath, match], {
          ...embedded,
          preferredEnvironmentId: remote,
        }),
      ).toEqual(scope);
    }
    expect(resolveDefaultMagpieProjectScope([byPath, byTitle], embedded)).toEqual({
      environmentId: remote,
      projectId: byTitle.id,
    });
    for (const workspaceRoot of [byPath.workspaceRoot, "D:\\Work\\MAGPIE-OMNI-REMOTE\\"]) {
      expect(resolveDefaultMagpieProjectScope([{ ...t3, workspaceRoot }], embedded)).toEqual({
        environmentId: local,
        projectId: t3.id,
      });
    }
  });

  it("breaks equal matches by preferred host, then stable environment and project ids", () => {
    const projects = [
      { ...magpie, environmentId: remote },
      { ...magpie, id: ProjectId.make("second") },
      magpie,
    ];
    expect(resolveDefaultMagpieProjectScope(projects, embedded)).toEqual(scope);
    expect(resolveDefaultMagpieProjectScope([...projects].reverse(), embedded)).toEqual(scope);
    const preferred = { ...embedded, preferredEnvironmentId: remote };
    expect(resolveDefaultMagpieProjectScope(projects, preferred)).toEqual({
      ...scope,
      environmentId: remote,
    });
    expect(
      resolveDefaultMagpieProjectScope(projects, { ...preferred, environmentId: local }),
    ).toEqual(scope);
  });

  it("excludes scratch and incapable projects and falls back to all in an empty environment", () => {
    const candidates = [magpie, { ...magpie, environmentId: remote, isScratch: true as const }];
    expect(
      resolveDefaultMagpieProjectScope(candidates, {
        ...embedded,
        canUseEnvironment: (id) => id === remote,
      }),
    ).toBeNull();
    expect(
      resolveDefaultMagpieProjectScope([magpie], { ...embedded, environmentId: "ecsr4VOo" }),
    ).toBeNull();
    expect(resolveDefaultMagpieProjectScope([], embedded)).toBeNull();
    expect(resolveDefaultMagpieProjectScope([t3], embedded)).toBeNull();
  });
});
