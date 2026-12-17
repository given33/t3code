import { describe, expect, it } from "vite-plus/test";
import * as Cause from "effect/Cause";
import {
  pickProjectLinkMatch,
  workspaceLinkLookupQuery,
} from "@t3tools/client-runtime/workspace-basename-lookup";
import { resolveMarkdownLinkPresentation } from "../../lib/markdownLinks";
import { formatEnvironmentQueryError } from "../../state/query";

import {
  fileRoutePathSegments,
  needsWorkspaceFileContents,
  normalizeFileRoutePath,
  resolveFileLinkPath,
  resolveMarkdownFileLinkPath,
  resolveWorkspaceRelativeFilePath,
  resolveWorkspaceFilePath,
  workspaceBrowserPreview,
} from "./filePath";

describe("resolveFileLinkPath", () => {
  it.each([
    ["/home/maria/project", "~/.agents/AGENTS.md", "/home/maria/.agents/AGENTS.md"],
    ["C:\\Users\\maria\\project", "~\\.agents\\AGENTS.md", "C:\\Users\\maria\\.agents\\AGENTS.md"],
  ])("expands a home link from %s", (cwd, path, expected) => {
    expect(resolveFileLinkPath(cwd, path)).toBe(expected);
    expect(fileRoutePathSegments(expected).join("/")).toBe(expected.replaceAll("\\", "/"));
  });
});

describe("Markdown file navigation", () => {
  it("reads Magpie HTML links as scoped file contents without changing PDF or standalone previews", () => {
    for (const href of ["file:///D:/reports/test%20chart.HTM", "artifacts/report.html"]) {
      const link = resolveMarkdownLinkPresentation(href);
      if (link.kind !== "file") throw new Error("Expected a file link");
      const relativePath = normalizeFileRoutePath(fileRoutePathSegments(link.path));
      const browserPreview = workspaceBrowserPreview(relativePath, true);
      expect(browserPreview).toBe("static-html");
      const input = { relativePath, browserPreview, activeMode: "preview" } as const;
      expect(needsWorkspaceFileContents({ ...input, metadataKind: "file" })).toBe(true);
      expect(needsWorkspaceFileContents({ ...input, metadataKind: "directory" })).toBe(false);
      expect(workspaceBrowserPreview(relativePath, false)).toBe("asset");
    }
    expect(workspaceBrowserPreview("report.pdf", true)).toBe("asset");
  });

  const file = "apps/mobile/R100-MOBILE-SPEED-SUBAGENT-evidence.md";
  it.each([
    [`file:///D:/t3code/${file}`, `D:/t3code/${file}`],
    [`D:\\t3code\\${file.replaceAll("/", "\\")}`, `D:/t3code/${file}`],
    [`/D:/t3code/${file}`, `D:/t3code/${file}`],
    [file, file],
    ["file:///D:/other/a%20b%2520.md#L12", "D:/other/a b%20.md"],
  ])("keeps a decoded path through the file route for %s", (href, expected) => {
    const link = resolveMarkdownLinkPresentation(href);
    if (link.kind !== "file") throw new Error("Expected a file link");
    const path = fileRoutePathSegments(link.path);
    expect(path).toEqual(expected.split("/"));
    expect(normalizeFileRoutePath(path)).toBe(expected);
    expect(resolveWorkspaceFilePath("C:\\project", path.join("/")).replaceAll("\\", "/")).toBe(
      expected.startsWith("D:") ? expected : `C:/project/${expected}`,
    );
  });
  it("normalizes a raw file URL once, including an escaped drive and a literal percent", () => {
    expect(normalizeFileRoutePath("file:///D%3A/a%20b%2520.md")).toBe("D:/a b%20.md");
    expect(normalizeFileRoutePath(["", "D:", "other", "notes.md"])).toBe("D:/other/notes.md");
    expect(fileRoutePathSegments("D:\\")).toEqual(["D:", ""]);
    expect(fileRoutePathSegments("/home/a\\b.md")).toEqual(["", "home", "a\\b.md"]);
  });
  it("preserves the reason from a serialized ProjectReadFileError", () => {
    const error = { _tag: "ProjectReadFileError", message: "The file does not exist." };
    expect(formatEnvironmentQueryError(Cause.fail(error))).toBe(error.message);
    expect(formatEnvironmentQueryError(Cause.fail({}))).toBe("The environment request failed.");
  });
  it("keeps an unindexed literal from a nested project absolute across the route", () => {
    const root = "D:\\t3code\\apps\\mobile";
    const query = workspaceLinkLookupQuery(file, root)!;
    expect(query).toBe("R100-MOBILE-SPEED-SUBAGENT-evidence.md");
    const target = pickProjectLinkMatch(file, [{ root, entries: [{ kind: "file", path: query }] }]);
    const path = normalizeFileRoutePath(fileRoutePathSegments(target!));
    expect(path).toBe(`D:/t3code/${file}`);
    expect(resolveWorkspaceRelativeFilePath("C:\\project", path!)).toBeNull();
  });
});

describe("resolveMarkdownFileLinkPath", () => {
  it("collapses ../ in a link relative to the markdown file's folder", () => {
    expect(resolveMarkdownFileLinkPath("/repo", "/repo/docs/internals", "../operations/a.md")).toBe(
      "/repo/docs/operations/a.md",
    );
  });

  it("keeps an absolute link's ../ for the filesystem to resolve", () => {
    expect(
      resolveMarkdownFileLinkPath("/repo", "/repo/docs", "/tmp/artifacts/link/../only.txt"),
    ).toBe("/tmp/artifacts/link/../only.txt");
  });
});

describe("resolveWorkspaceRelativeFilePath", () => {
  it("converts absolute paths inside the workspace", () => {
    expect(
      resolveWorkspaceRelativeFilePath("/Users/julius/repo", "/Users/julius/repo/src/main.ts"),
    ).toBe("src/main.ts");
    expect(resolveWorkspaceRelativeFilePath("C:\\repo", "c:\\repo\\src\\main.ts")).toBe(
      "src/main.ts",
    );
  });

  it("rejects paths outside the workspace", () => {
    expect(resolveWorkspaceRelativeFilePath("/repo", "/other/main.ts")).toBeNull();
    expect(resolveWorkspaceRelativeFilePath("/repo", "../other/main.ts")).toBeNull();
    expect(resolveWorkspaceRelativeFilePath("/repo", "/repo/../outside.txt")).toBeNull();
    expect(resolveWorkspaceRelativeFilePath(null, "/repo/main.ts")).toBeNull();
  });
});
