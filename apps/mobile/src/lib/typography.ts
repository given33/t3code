export const MOBILE_TYPOGRAPHY = {
  micro: { fontSize: 11, lineHeight: 14 },
  caption: { fontSize: 12, lineHeight: 16 },
  label: { fontSize: 13, lineHeight: 17 },
  footnote: { fontSize: 14, lineHeight: 19 },
  body: { fontSize: 16, lineHeight: 23 },
  headline: { fontSize: 18, lineHeight: 23 },
  title: { fontSize: 21, lineHeight: 28 },
  largeTitle: { fontSize: 26, lineHeight: 32 },
  display: { fontSize: 30, lineHeight: 36 },
} as const;

export const MOBILE_CODE_SURFACE = {
  rowHeight: 22,
  gutterWidth: 46,
  codePadding: 7,
  textVerticalInset: 2,
  fontSize: MOBILE_TYPOGRAPHY.caption.fontSize,
  lineNumberFontSize: MOBILE_TYPOGRAPHY.micro.fontSize,
} as const;

/** Class names share the same scaled CSS variables as native text roles. */
export const MOBILE_TEXT_CLASSES = {
  micro: "text-3xs",
  caption: "text-2xs",
  label: "text-xs",
  footnote: "text-sm",
  body: "text-base",
  headline: "text-lg",
  title: "text-xl",
  largeTitle: "text-2xl",
  display: "text-3xl",
} as const satisfies Record<keyof typeof MOBILE_TYPOGRAPHY, string>;

/** Web dimensions are logical points; Uniwind's 14-point rem must never scale them. */
export const MAGPIE_METRICS = {
  header: { height: 52, fontSize: 14, lineHeight: 20, fontWeight: "500" },
  badge: { height: 20, fontSize: 12, lineHeight: 12, fontWeight: "500" },
  message: { fontSize: 14, lineHeight: 22.75, fontWeight: "400" },
  composer: { height: 86, borderRadius: 16, borderWidth: 1 },
  editor: { fontSize: 16, lineHeight: 26, minHeight: 26 },
  footer: { height: 28, fontSize: 12, lineHeight: 14.4 },
  agentsPill: { height: 36, paddingHorizontal: 14, gap: 8, borderRadius: 999, borderWidth: 1 },
} as const;
