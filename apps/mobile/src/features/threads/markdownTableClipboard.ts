import type { RootContent, Table } from "mdast";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";

export type TableCopyFormat = "markdown" | "csv" | "html";
export type ClipboardTable = Table & { readonly source?: string };
export function markdownTables(source: string): ClipboardTable[] {
  const tree = unified().use(remarkParse).use(remarkGfm).parse(source);
  const tables: ClipboardTable[] = [];
  const visit = (node: RootContent | typeof tree) => {
    if (node.type === "table")
      tables.push({
        ...node,
        source: source.slice(node.position?.start.offset, node.position?.end.offset),
      });
    else if ("children" in node) for (const child of node.children) visit(child as RootContent);
  };
  visit(tree);
  return tables;
}
function content(node: {
  readonly type: string;
  readonly value?: string;
  readonly children?: readonly unknown[];
}): string {
  if (node.value !== undefined) return node.value;
  if (node.type === "break") return "\n";
  return (node.children ?? [])
    .map((child) => content(child as Parameters<typeof content>[0]))
    .join("");
}
const html = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
function inlineHtml(node: {
  readonly type: string;
  readonly value?: string;
  readonly url?: string;
  readonly alt?: string;
  readonly children?: readonly unknown[];
}): string {
  const children = () =>
    (node.children ?? [])
      .map((child) => inlineHtml(child as Parameters<typeof inlineHtml>[0]))
      .join("");
  if (node.type === "strong") return `<strong>${children()}</strong>`;
  if (node.type === "emphasis") return `<em>${children()}</em>`;
  if (node.type === "delete") return `<del>${children()}</del>`;
  if (node.type === "inlineCode") return `<code>${html(node.value ?? "")}</code>`;
  if (node.type === "break") return "<br>";
  if (node.type === "image") return html(node.alt ?? "");
  if (node.type === "link")
    return /^(https?:|mailto:|\/|#)/i.test(node.url ?? "")
      ? `<a href="${html(node.url ?? "")}">${children()}</a>`
      : children();
  return node.value === undefined ? children() : html(node.value);
}
export function serializeMarkdownTable(table: ClipboardTable, format: TableCopyFormat): string {
  const rows = table.children.map((row) => row.children.map(content));
  if (format === "csv")
    return rows
      .map((row) =>
        row
          .map((cell) => (/[",\n\r]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell))
          .join(","),
      )
      .join("\n");
  if (format === "html") {
    const row = (index: number, tag: "th" | "td") =>
      `<tr>${table.children[index]!.children.map((cell) => `<${tag}>${inlineHtml(cell)}</${tag}>`).join("")}</tr>`;
    return `<table><thead>${table.children.length ? row(0, "th") : ""}</thead><tbody>${table.children
      .slice(1)
      .map((_, index) => row(index + 1, "td"))
      .join("")}</tbody></table>`;
  }
  if (table.source !== undefined) return table.source;
  const row = (cells: readonly string[]) =>
    `| ${cells.map((cell) => cell.replaceAll("\\", "\\\\").replaceAll("|", "\\|").replaceAll("\n", "<br>")).join(" | ")} |`;
  return [
    row(rows[0] ?? []),
    row(
      (rows[0] ?? []).map((_, index) =>
        table.align?.[index] === "center"
          ? ":---:"
          : table.align?.[index] === "right"
            ? "---:"
            : table.align?.[index] === "left"
              ? ":---"
              : "---",
      ),
    ),
    ...rows.slice(1).map(row),
  ].join("\n");
}
