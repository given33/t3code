import { describe, expect, it } from "vite-plus/test";

import { ENRICHED_INLINE_FILE_LINK_REGEX } from "./enrichedLinkPresentation";
import { markdownForNativeRendering, prepareCachedNativeMarkdown } from "./markdownDocument";
const render = (markdown: string) =>
  markdownForNativeRendering(markdown, ENRICHED_INLINE_FILE_LINK_REGEX);

describe("bare URLs next to CJK text", () => {
  it.each([
    [
      "参考链接：https://github.com/pingdotgg/t3code",
      "参考链接：<https://github.com/pingdotgg/t3code>",
    ],
    [
      "详见 https://github.com/pingdotgg/t3code，这里有说明",
      "详见 <https://github.com/pingdotgg/t3code>，这里有说明",
    ],
  ])("are wrapped for the native renderer: %s", (markdown, expected) => {
    expect(render(markdown)).toBe(expected);
  });

  it.each(["Control: see https://github.com/pingdotgg/t3code here", "参考：<https://example.com>"])(
    "are left alone when md4c already decides them: %s",
    (markdown) => {
      expect(render(markdown)).toBe(markdown);
    },
  );
});

describe("prepareCachedNativeMarkdown", () => {
  it("reuses cached preparation across recycled message renders", () => {
    const sample = "See `apps/mobile/src/App.tsx` and https://example.com";
    const first = prepareCachedNativeMarkdown(sample, ENRICHED_INLINE_FILE_LINK_REGEX);
    const second = prepareCachedNativeMarkdown(sample, ENRICHED_INLINE_FILE_LINK_REGEX);
    expect(second).toBe(first);
    expect(first.fileHrefs.size).toBe(0);
  });

  it("bypasses the static cache when dynamic image embeds are present", () => {
    const sample = "![report](file:///tmp/report.pdf)";
    const a = prepareCachedNativeMarkdown(sample, ENRICHED_INLINE_FILE_LINK_REGEX, () => "Doc A");
    const b = prepareCachedNativeMarkdown(sample, ENRICHED_INLINE_FILE_LINK_REGEX, () => "Doc B");
    expect(a.markdown).toContain("Doc A");
    expect(b.markdown).toContain("Doc B");
    expect(a.fileHrefs.has("file:///tmp/report.pdf")).toBe(true);
  });
});
