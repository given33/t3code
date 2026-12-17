import { toHast } from "mdast-util-to-hast";
import type { Root } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { renderCodexDirectivesForCopy } from "./codexMarkdownDirectives.ts";
import { remarkKeepWindowsProsePaths } from "./markdownWindowsPaths.ts";
import { timelineMinimapPlainText } from "./timelineMinimapText.ts";
import { resolveTimelineMinimapPreview, type TimelineMinimapItem } from "./timelineMinimap.ts";

const userParser = unified()
  .use(remarkParse)
  .use(remarkGfm, { singleTilde: false })
  .use(remarkKeepWindowsProsePaths);

export function resolveMarkdownMinimapPreview(
  item: TimelineMinimapItem | null,
  parseAssistant: (markdown: string) => Root,
) {
  return resolveTimelineMinimapPreview(item, (markdown, options) => {
    const source = renderCodexDirectivesForCopy(markdown);
    const tree = options?.escapeHtml
      ? toHast(userParser.parse(source), {
          handlers: { html: (_state, node) => ({ type: "text", value: node.value }) },
        })
      : toHast(parseAssistant(source));
    return timelineMinimapPlainText(tree);
  });
}
