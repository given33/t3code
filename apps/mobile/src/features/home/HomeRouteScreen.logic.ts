export function homeRouteSurface(input: {
  readonly split: boolean;
  readonly primary: boolean;
  readonly embeddedDetail: boolean;
  readonly openingThread: boolean;
}) {
  if (input.primary) return "list";
  if (input.split) return "empty-detail";
  if (input.embeddedDetail && input.openingThread) return "canvas";
  return "list";
}
