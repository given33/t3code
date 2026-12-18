import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";
import { homeRouteSurface } from "./HomeRouteScreen.logic";

it.each([
  [false, false, true, "canvas"],
  [false, false, false, "list"],
  [true, false, true, "empty-detail"],
  [true, true, true, "list"],
] as const)(
  "selects Home for split=%s primary=%s opening=%s",
  (split, primary, openingThread, expected) => {
    expect(homeRouteSurface({ split, primary, openingThread, embeddedDetail: true })).toBe(
      expected,
    );
    if (!split)
      expect(homeRouteSurface({ split, primary, openingThread, embeddedDetail: false })).toBe(
        "list",
      );
  },
);

it("does not render standalone action buttons in the Home route", () => {
  const route = NodeFS.readFileSync(new URL("HomeRouteScreen.tsx", import.meta.url), "utf8");
  expect(route).not.toMatch(/<Button\b|Manage environments|New task/);
});
