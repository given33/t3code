import {
  magpieDrawerGeometry,
  magpieDrawerSwipe,
  magpiePadSidebarGeometry,
  magpieSubagentPaneGeometry,
} from "./layout";
import { describe, expect, it } from "vite-plus/test";

import { deriveLayout, deriveWorkspacePaneLayout, nativeInspectorColumnWidth } from "./layout";

describe("native workspace sizing", () => {
  it("keeps the subagent beside a usable main thread across sidebar toggles and resizing", () => {
    expect(magpieSubagentPaneGeometry(1194)).toEqual({ split: true, width: 358 });
    expect(magpieSubagentPaneGeometry(1194, 874)).toEqual({ split: true, width: 358 });
    expect(magpieSubagentPaneGeometry(834)).toEqual({ split: true, width: 320 });
    expect(magpieSubagentPaneGeometry(1194, 650)).toEqual({ split: true, width: 330 });
    expect(magpieSubagentPaneGeometry(1194, 600)).toEqual({ split: false, width: 420 });
    expect(magpieSubagentPaneGeometry(390).width).toBeCloseTo(343.2);
    expect(magpieSubagentPaneGeometry(340)).toEqual({ split: false, width: 320 });
    expect(magpieSubagentPaneGeometry(300)).toEqual({ split: false, width: 300 });
  });

  it("matches Magpie's 320pt column and reflows when the host or orientation changes", () => {
    for (const [width, height, expectedSidebar] of [
      [1194, 834, 320],
      [874, 834, null],
      [834, 1194, null],
      [1194, 834, 320],
      [1366, 1024, 320],
      [1046, 1024, 320],
      [1024, 500, null],
    ] as const) {
      const layout = deriveLayout({ width, height, embedded: true });
      expect(layout.listPaneWidth).toBe(expectedSidebar);
      for (const visible of [true, false]) {
        const panes = deriveWorkspacePaneLayout({
          layout,
          viewportWidth: width,
          primarySidebarPreferredVisible: visible,
          auxiliaryPanePreferredVisible: false,
        });
        expect(panes.contentPaneWidth).toBe(width - (visible ? (expectedSidebar ?? 0) : 0));
      }
    }
    expect(deriveLayout({ width: 1194, height: 834 }).listPaneWidth).toBe(380);
  });

  it.each([
    [834, 1194, false],
    [870, 834, false],
    [1194, 834, true],
  ] as const)("fits an embedded %s x %s workspace", (width, height, split) => {
    const layout = deriveLayout({ width, height, embedded: true });
    expect(layout.usesSplitView).toBe(split);
    expect(width - (layout.listPaneWidth ?? 0)).toBeGreaterThanOrEqual(800);
    expect(deriveLayout({ width, height }).usesSplitView).toBe(true);
  });

  it.each([
    { width: 669, height: 951, hasHinge: true, nativeWorkspace: true, overlay: true },
    { width: 669, height: 951, hasHinge: false, nativeWorkspace: true, overlay: false },
  ])(
    "overlays only a native unfolded portrait Duo sidebar: %j",
    ({ overlay, nativeWorkspace, ...size }) => {
      const nativeMetrics = {
        ...size,
        horizontalSizeClass: "regular" as const,
        verticalBarEdge: "none" as const,
        safeArea: { top: 24, bottom: 20, left: 0, right: 0 },
        reservedRegions: [],
      };
      const layout = deriveLayout({ ...size, nativeMetrics, nativeWorkspace });
      expect(layout.variant === "medium").toBe(overlay);
      expect(layout.listPaneWidth).toBe(overlay ? 350 : size.width === 951 ? 304 : 280);
      for (const primarySidebarPreferredVisible of [true, false]) {
        expect(
          deriveWorkspacePaneLayout({
            layout,
            viewportWidth: size.width,
            primarySidebarPreferredVisible,
            auxiliaryPanePreferredVisible: false,
          }).contentPaneWidth,
        ).toBe(
          !overlay && primarySidebarPreferredVisible
            ? size.width - (layout.listPaneWidth ?? 0)
            : size.width,
        );
      }
    },
  );

  it.each([
    { width: 600, horizontalSizeClass: "regular" as const, split: true },
    { width: 599, horizontalSizeClass: "regular" as const, split: false },
    { width: 715, horizontalSizeClass: "compact" as const, split: false },
  ])("respects UIKit collapse and native column minimums: %j", ({ split, ...size }) => {
    const nativeMetrics = {
      ...size,
      height: 800,
      verticalBarEdge: "none" as const,
      safeArea: { top: 32, bottom: 20, left: 0, right: 0 },
      reservedRegions: [],
    };
    expect(
      deriveLayout({ ...nativeMetrics, nativeMetrics, nativeWorkspace: true }).usesSplitView,
    ).toBe(split);
  });
});

describe("width classes", () => {
  it.each([
    { width: 599, height: 900, variant: "compact" },
    { width: 600, height: 900, variant: "medium" },
    { width: 720, height: 900, variant: "expanded" },
    { width: 900, height: 599, variant: "compact" },
  ] as const)("classes a window without native columns by size: %j", ({ variant, ...size }) => {
    expect(deriveLayout(size).variant).toBe(variant);
  });
});

describe("deriveWorkspacePaneLayout", () => {
  it.each([
    { width: 1_194, height: 834, horizontalSafeArea: 0, fraction: 0.4, suppressed: false },
    { width: 1_032, height: 1_376, horizontalSafeArea: 0, fraction: 0.4, suppressed: true },
  ])(
    "steps the sidebar aside for the native inspector only when the page gets too narrow ($width wide)",
    ({ width, height, horizontalSafeArea, fraction, suppressed }) => {
      const layout = deriveLayout({ width, height });
      for (const primarySidebarPreferredVisible of [true, false]) {
        expect(
          deriveWorkspacePaneLayout({
            layout,
            viewportWidth: width,
            horizontalSafeArea,
            nativeWorkspace: true,
            primarySidebarPreferredVisible,
            auxiliaryPanePreferredVisible: true,
            nativeInspectorWidth: nativeInspectorColumnWidth({
              viewportWidth: width,
              horizontalSafeArea,
              fraction,
            }),
          }),
        ).toMatchObject({
          primarySidebarVisible: primarySidebarPreferredVisible && !suppressed,
          primarySidebarSuppressedByAuxiliary: primarySidebarPreferredVisible && suppressed,
          auxiliaryPaneVisible: true,
        });
      }
    },
  );
});

describe("Magpie compact drawer", () => {
  it("uses the full iPad column and keeps the host toggle outside the list", () => {
    const safe = { top: 24, left: 0, right: 0, bottom: 20 };
    const wide = magpiePadSidebarGeometry(1194, safe, 0);
    expect(wide.column).toEqual({ paddingTop: 24, paddingBottom: 20, paddingLeft: 0 });
    expect(deriveLayout({ width: 1194, height: 834, embedded: true }).listPaneWidth).toBe(320);
    const portrait = magpiePadSidebarGeometry(834, safe, 20);
    expect(portrait.drawer).toMatchObject({ top: 34, left: 10, width: 320, bottom: 30 });
    const narrow = magpiePadSidebarGeometry(360, { ...safe, left: 12, right: 8 }, 84);
    expect(narrow.drawer.bottom).toBe(94);
    expect(narrow.column.paddingLeft).toBe(12);
    expect(narrow.drawer.left).toBe(22);
    expect(narrow.drawer.width).toBeGreaterThan(0);
    expect(narrow.drawer.left + narrow.drawer.width + 44 + 8).toBeLessThanOrEqual(360);
  });

  it("uses measured safe edges and caps width at 320 points", () => {
    const geometry = magpieDrawerGeometry(390, { top: 59, left: 0, bottom: 34 });
    expect(geometry.width).toBeCloseTo(319.8);
    expect(geometry).toMatchObject({
      top: 69,
      left: 10,
      bottom: 44,
      borderRadius: 14,
      borderWidth: 1,
    });
    expect(magpieDrawerGeometry(500, { top: 0, left: 20, bottom: 0 }).width).toBe(320);
  });
  it("accepts short directional flicks without stealing taps or vertical drags", () => {
    expect(magpieDrawerSwipe(17, 0, 800)).toBeNull();
    expect(magpieDrawerSwipe(35, 0)).toBeNull();
    expect(magpieDrawerSwipe(20, 2, -600)).toBeNull();
    expect(magpieDrawerSwipe(20, 2, 600)).toBe("open");
    expect(magpieDrawerSwipe(-20, 2, -600)).toBe("close");
    expect(magpieDrawerSwipe(36, 10)).toBe("open");
    expect(magpieDrawerSwipe(52, 35)).toBeNull();
    expect(magpieDrawerSwipe(52, 20)).toBe("open");
    expect(magpieDrawerSwipe(-52, 20)).toBe("close");
  });
});
