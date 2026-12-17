import { expect, it } from "vite-plus/test";
import { parseDetailsViewState } from "./magpieThreadDetailsWebViewBridge";

it("requires the source route when handing navigation back to the native thread", () => {
  const handoff = { type: "handoff", route: "/env/thread" };
  expect(parseDetailsViewState(JSON.stringify(handoff))).toEqual(handoff);
  expect(parseDetailsViewState('{"type":"handoff"}')).toBeNull();
  expect(parseDetailsViewState('{"type":"handoff","route":""}')).toBeNull();
});

it("accepts Web sheet state but never forwards legacy child navigation to native", () => {
  const route = "/env/thread";
  for (const mode of ["details", "dialog", "sheet", "panel", "feature"]) {
    expect(
      parseDetailsViewState(JSON.stringify({ type: "viewState", mode, ready: true, route })),
    ).toEqual({ mode, ready: true, route });
  }
  expect(
    parseDetailsViewState(
      JSON.stringify({ type: "openSubagent", environmentId: "env", threadId: "child", route }),
    ),
  ).toBeNull();
  expect(parseDetailsViewState('{"type":"viewState","mode":"unknown"}')).toBeNull();
  expect(parseDetailsViewState("invalid")).toBeNull();
});
