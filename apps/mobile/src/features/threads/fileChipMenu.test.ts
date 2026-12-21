import { ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  fileChipMenu,
  fileChipShareSource,
  replyDownloadLinks,
  resolveFileChipTarget,
} from "./fileChipMenu";

describe("resolveFileChipTarget", () => {
  it("resolves a workspace-relative link to both paths", () => {
    expect(resolveFileChipTarget("src/app.ts:12", "/repo")).toEqual({
      fullPath: "/repo/src/app.ts",
      relativePath: "src/app.ts",
    });
  });
});

describe("file chip downloads", () => {
  const threadId = ThreadId.make("thread-1");

  it("recovers linked deliverables from a saved reply using only the owning workspace", () => {
    const markdown = [
      "[build](</D:/My App/release/版本 (2).ipa>)",
      "[same build](release/%E7%89%88%E6%9C%AC%20(2).ipa)",
      "[manual](file:///D:/My%20App/manual.pdf)",
      "[archive](D:\\My%20App\\release\\pack.zip)",
      "[note](./notes.md)",
    ].join("\n");
    const links = replyDownloadLinks(markdown, "D:\\My App", threadId, [{ name: "manual.pdf" }]);
    expect(links.map(({ name }) => name)).toEqual(["版本 (2).ipa", "pack.zip", "notes.md"]);
    expect(links[0]?.resource).toEqual({
      _tag: "media-file",
      threadId,
      path: "release/版本 (2).ipa",
      disposition: "attachment",
      hostOnly: true,
    });
    expect(
      replyDownloadLinks("[r](sandbox:/repo/out/result.pdf)", "/repo", threadId, [])[0],
    ).toMatchObject({ name: "result.pdf", resource: { path: "out/result.pdf" } });
  });

  it("does not turn arbitrary paths, citations or code into reply downloads", () => {
    const markdown = [
      "[one](../secret.zip) [two](/repo/../secret.zip) [three](/repo-other/a.zip)",
      "[four](%2e%2e%2Fprivate.pdf) [five](%252e%252e%252fprivate.pdf)",
      "[remote](https://host.invalid/a.zip) [network](//host.invalid/a.zip)",
      "[other](file:///private/file.txt) [share](file://host.invalid/repo/out.zip)",
      "[hidden](.private/key.txt) [line](src/file.ts:12) [directory](dist/)",
      "[ads](out/report.pdf:label) [null](out/%00file.tar) [root](~/file.pdf)",
      "[link](javascript:alert(1)) [other](sandbox:/tmp/report.pdf)",
      "[encoded](./%7E/private.txt) [device](%5C%5Chost.invalid%5Cshare%5Cfile.txt)",
      "[whitespace](./%20/private.pdf) [home](./%20~/private.pdf)",
      "`[fake](sample.zip)`",
      "```\n[sample](build.ipa)\n```",
    ].join("\n");
    expect(replyDownloadLinks(markdown, "/repo", threadId, [])).toEqual([]);
    expect(replyDownloadLinks("[r](C:/repo/file.pdf)", "D:/repo", threadId, [])).toEqual([]);
    expect(replyDownloadLinks("[r](out/report.pdf)", "//server/share", threadId, [])).toEqual([]);
    expect(replyDownloadLinks("[r](/tmp/report.pdf)", "/", threadId, [])).toEqual([]);
    expect(replyDownloadLinks("[r](out/report.pdf)", null, threadId, [])).toEqual([]);
  });

  it.each([
    [
      "/tmp/maria-counter/maria-counter-final.mp4",
      "/tmp/maria-counter/maria-counter-final.mp4",
      "video/mp4",
    ],
  ])("offers a host download for %s", (href, path, mimeType) => {
    const target = resolveFileChipTarget(href, "/repo")!;
    expect(fileChipMenu(target).actions).toContainEqual({
      id: "save",
      title: "Save or share",
    });
    expect(fileChipMenu(target, undefined, () => "video").actions).toEqual(
      expect.arrayContaining([
        { id: "save-to-library", title: "Save video" },
        { id: "save", title: "Share" },
      ]),
    );
    expect(fileChipShareSource(target, threadId)).toEqual({
      name: path.split("/").at(-1),
      mimeType,
      resource: { _tag: "media-file", threadId, path },
    });
  });
});
