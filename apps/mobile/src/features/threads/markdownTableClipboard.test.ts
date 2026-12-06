import { describe, expect, it } from "vite-plus/test";
import { markdownTables, serializeMarkdownTable } from "./markdownTableClipboard";
const source = '| Name | Value |\n| :--- | ---: |\n| **Bold** | a,b |\n| `code` | He said "hi" |';
describe("native Markdown table clipboard", () => {
  it("copies the original Markdown including alignment and inline formatting", () => {
    const table = markdownTables(source)[0]!;
    expect(serializeMarkdownTable(table, "markdown")).toBe(source);
  });
  it("quotes CSV commas and doubles quotes while copying visible cell text", () => {
    expect(serializeMarkdownTable(markdownTables(source)[0]!, "csv")).toBe(
      'Name,Value\nBold,"a,b"\ncode,"He said ""hi"""',
    );
  });
  it("copies semantic HTML with escaped text, formatted cells and safe links", () => {
    const table = markdownTables(
      "| A | B |\n| --- | --- |\n| **x** | [site](https://example.com?q=a&b=c) |\n| <tag> | `a&b` |",
    )[0]!;
    const result = serializeMarkdownTable(table, "html");
    expect(result).toContain("<thead><tr><th>A</th><th>B</th></tr></thead>");
    expect(result).toContain("<strong>x</strong>");
    expect(result).toContain('href="https://example.com?q=a&amp;b=c"');
    expect(result).toContain("<code>a&amp;b</code>");
    expect(result).not.toContain("<tag>");
  });
  it("finds multiple nested tables, ignores code fences and handles escaped pipes", () => {
    const tables = markdownTables(
      "```md\n| not | table |\n| --- | --- |\n```\n\n> | A | B |\n> | --- | --- |\n> | x\\|y | z |\n\n" +
        source,
    );
    expect(tables).toHaveLength(2);
    expect(serializeMarkdownTable(tables[0]!, "csv")).toBe("A,B\nx|y,z");
  });
});
