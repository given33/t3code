import { expect, it } from "vite-plus/test";
import { parseDetailsViewState } from "./magpieThreadDetailsWebViewBridge";

it("accepts Web sheet state but never forwards legacy child navigation to native", () => {
  const route = "/env/thread";
  for (const mode of ["details", "dialog", "sheet", "feature"]) {
    expect(
      parseDetailsViewState(JSON.stringify({ type: "viewState", mode, ready: true, route })),
    ).toEqual({ mode, ready: true, route });
  }
  expect(
    parseDetailsViewState(JSON.stringify({ type: "openSubagent", threadId: "child", route })),
  ).toBeNull();
  expect(parseDetailsViewState('{"type":"viewState","mode":"unknown"}')).toBeNull();
  expect(parseDetailsViewState("invalid")).toBeNull();
});
