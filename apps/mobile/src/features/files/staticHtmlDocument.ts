const STATIC_ELEMENTS = new Set(
  (
    "html body main header footer section article aside nav div span p h1 h2 h3 h4 h5 h6 " +
    "strong b em i u s del ins small mark time sub sup br hr wbr blockquote pre code kbd samp " +
    "ul ol li dl dt dd figure figcaption table caption colgroup col thead tbody tfoot tr th td " +
    "details summary a img svg g defs path circle ellipse line polyline polygon rect text tspan " +
    "lineargradient radialgradient stop clippath mask"
  ).split(" "),
);

const STATIC_ATTRIBUTES = new Set(
  (
    "id class style lang dir title alt colspan rowspan start width height viewbox preserveaspectratio " +
    "d x y x1 y1 x2 y2 cx cy r rx ry dx dy points transform opacity fill fill-opacity fill-rule " +
    "stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-dasharray " +
    "text-anchor font-size font-weight dominant-baseline offset stop-color stop-opacity clip-path"
  ).split(" "),
);

const POLICY =
  "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";
const HEADER = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><style>body{overflow-wrap:anywhere}img,svg{max-width:100%}</style>`;

function staticAttributes(tag: string, source: string) {
  const attributes = /\s([a-z][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`=]+))/gi;
  let result = "";
  for (const match of source.matchAll(attributes)) {
    const name = match[1]!.toLowerCase();
    const value = match[2] ?? match[3] ?? match[4]!;
    if (tag === "img" && name === "src") {
      if (!/^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z\d+/\s]+={0,2}$/i.test(value)) continue;
    } else if (!STATIC_ATTRIBUTES.has(name)) continue;
    result += ` ${name}="${value.replaceAll('"', "&quot;").replaceAll("<", "&lt;")}"`;
  }
  return result;
}

export function staticHtmlDocument(source: string): string | null {
  const tags =
    /<(?:(!--)|!doctype\b[^<>]*>|(\/?)([a-z][\w:-]*)(?=[\s/>])((?:[^"'<>]|"[^"<]*"|'[^'<]*')*)>)/gi;
  const parts = [HEADER];
  let offset = 0;
  let visible = false;
  const appendText = (text: string) => {
    if (/\S/.test(text)) visible = true;
    parts.push(text.replaceAll("<", "&lt;"));
  };
  for (let match = tags.exec(source); match; match = tags.exec(source)) {
    appendText(source.slice(offset, match.index));
    offset = tags.lastIndex;
    if (match[1]) {
      const end = source.indexOf("-->", offset);
      offset = tags.lastIndex = end < 0 ? source.length : end + 3;
      continue;
    }
    const tag = match[3]?.toLowerCase();
    if (!tag) continue;
    if (!match[2] && /^(?:style|script|title|template|iframe|object)$/.test(tag)) {
      const closing = new RegExp(`</${tag}\\s*>`, "gi");
      closing.lastIndex = offset;
      const end = closing.exec(source);
      if (tag === "style" && end) {
        parts.push("<style>", source.slice(offset, end.index).replaceAll("<", "\\3c "), "</style>");
      }
      offset = tags.lastIndex = end ? closing.lastIndex : source.length;
      continue;
    }
    if (!STATIC_ELEMENTS.has(tag)) continue;
    if (match[2]) {
      parts.push(`</${tag}>`);
      continue;
    }
    const attributes = staticAttributes(tag, match[4]!);
    if (tag === "img" && !attributes.includes(' src="') && !attributes.includes(' alt="')) continue;
    if (tag === "img" || tag === "svg" || tag === "hr") visible = true;
    parts.push(`<${tag}${attributes}${match[0].endsWith("/>") ? " /" : ""}>`);
  }
  appendText(source.slice(offset));
  return visible ? parts.join("") : null;
}
