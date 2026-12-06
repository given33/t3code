import { expect, it } from "vite-plus/test";
import { MAGPIE_METRICS } from "./typography";
it("keeps Web logical points independent of Uniwind's 14-point rem", () => {
  expect(MAGPIE_METRICS.header).toEqual({
    height: 52,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "500",
  });
  expect(MAGPIE_METRICS.composer).toEqual({ height: 86, borderRadius: 16, borderWidth: 1 });
  expect(MAGPIE_METRICS.editor).toEqual({ fontSize: 16, lineHeight: 26, minHeight: 26 });
  expect(MAGPIE_METRICS.message.lineHeight).toBe(22.75);
  expect(MAGPIE_METRICS.agentsPill.height).toBe(36);
});
