/** Minimum heights of tappable rows: a header control, and a list item. */
export const ROW_MIN_HEIGHT = { control: 44, item: 44 } as const;

export const READABLE_WIDTH_STYLE = { width: "100%", maxWidth: 720, alignSelf: "center" } as const;

/** Insets for a scroll view of grouped list sections. */
export function groupedListInsets(inInspector: boolean) {
  return { paddingHorizontal: inInspector ? 12 : 20, gap: 14 };
}
