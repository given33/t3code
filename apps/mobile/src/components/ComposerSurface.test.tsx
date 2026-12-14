import { act, useLayoutEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
const mocks = vi.hoisted(() => ({ safe: 34, host: 80 }));
vi.mock("react-native", () => ({
  Platform: { OS: "ios", isPad: true },
  I18nManager: { isRTL: false },
}));
vi.mock("react-native-reanimated", () => ({
  default: { createAnimatedComponent: (value: unknown) => value, View: () => null },
  FadeIn: { duration: () => ({ reduceMotion: () => ({}) }) },
  ReduceMotion: { System: "system" },
  useAnimatedStyle: (read: () => object) => read(),
  useDerivedValue: (read: () => unknown) => ({ value: read() }),
  useSharedValue: (value: unknown) => ({ value }),
  withTiming: (value: unknown) => value,
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 99 }) }));
vi.mock("../features/layout/AdaptiveWorkspaceLayout", () => ({
  useAdaptiveWorkspaceLayout: () => ({ layout: { usesSplitView: false } }),
}));
vi.mock("../features/layout/workspace/useSystemWorkspaceTabBar", () => ({
  useSidebarWorkspaceTabs: () => "picker",
}));
vi.mock("../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAndroidFloatingTabs: () => false,
}));
vi.mock("../native/native-layout-metrics", () => ({
  useDeviceType: () => "pad",
  useDuoBottomBarInset: () => undefined,
  useNativeLayoutMetrics: () => ({ safeArea: { bottom: mocks.safe } }),
}));
vi.mock("../lib/useUniwindTheme", () => ({ useUniwindTheme: () => ({}) }));
vi.mock("./ui/GlassSurface", () => ({
  GlassSurface: ({ children }: { children?: ReactNode }) => children,
}));
import {
  MagpieBottomInsetHandledContext,
  MagpieEmbedProvider,
} from "../features/threads/MagpieEmbedContext";
import {
  useCompactComposerEditor,
  useComposerBottomInset,
  useComposerChrome,
} from "./ComposerSurface";
let root: Root, element: HTMLDivElement;
let actual: {
  bottom: number;
  chrome: ReturnType<typeof useComposerChrome>;
  editor: ReturnType<typeof useCompactComposerEditor>;
};
function Harness({ keyboardVisible }: { keyboardVisible: boolean }) {
  const value = {
    bottom: useComposerBottomInset(keyboardVisible),
    chrome: useComposerChrome(),
    editor: useCompactComposerEditor({ fontSize: 16, lineHeight: 26 }, false, false, true),
  };
  useLayoutEffect(() => {
    actual = value;
  });
  return null;
}
async function render(handled = false, embedded = true, keyboardVisible = false) {
  await act(async () =>
    root.render(
      <MagpieEmbedProvider
        value={{
          embeddedMode: embedded ? "magpie-omni" : "standalone",
          bottomTabInset: mocks.host,
        }}
      >
        <MagpieBottomInsetHandledContext value={handled}>
          <Harness keyboardVisible={keyboardVisible} />
        </MagpieBottomInsetHandledContext>
      </MagpieEmbedProvider>,
    ),
  );
}
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mocks.safe = 34;
  mocks.host = 80;
  element = document.createElement("div");
  document.body.append(element);
  root = createRoot(element);
  await render();
});
afterEach(async () => {
  await act(async () => root.unmount());
  element.remove();
});
it("uses the host measurement once instead of adding the home indicator or stale pushed safe area", async () => {
  expect(actual.bottom).toBe(80);
  mocks.host = 0;
  await render();
  expect(actual.bottom).toBe(34);
});
it("keeps the same sticky view and list offset through transient UIKit bar measurements", async () => {
  for (const inset of [0, 36, 300, 74]) {
    mocks.host = inset;
    await render(false, true, true);
    expect(actual.bottom).toBe(80);
  }
  await render(true, true, true);
  expect(actual.bottom).toBe(2);
  await render();
  expect(actual.bottom).toBe(74);
});
it("keeps the two-row editor expanded with the same glass shape even on iPad", () => {
  expect(actual.chrome).toMatchObject({
    usesLargeControls: false,
    borderRadius: 22,
    paddingVertical: 8,
  });
  expect(actual.editor.isExpanded).toBe(true);
  expect(actual.editor.editorStyle).toMatchObject({ width: "100%", height: 42 });
  expect(actual.editor.editorStyle).not.toHaveProperty("position");
  expect(actual.editor.editorProps.scrollEnabled).toBe(false);
});

it("keeps the full-width input above the bottom toolbar after content measurements", async () => {
  const initial = actual.editor.editorStyle;
  const padding = 2 * actual.editor.editorProps.contentInsetVertical;
  await act(async () => actual.editor.editorProps.onContentSizeChange({ width: 220, height: 78 }));
  expect(actual.editor.editorStyle).toMatchObject({ height: 78 + padding });
  const sameLine = actual.editor;
  await act(async () =>
    actual.editor.editorProps.onContentSizeChange({ width: 300, height: 78.5 }),
  );
  expect(actual.editor).toBe(sameLine);
  expect(actual.editor.editorProps.scrollEnabled).toBe(false);
  await act(async () => actual.editor.editorProps.onContentSizeChange({ width: 220, height: 900 }));
  expect(actual.editor.editorStyle).toMatchObject({ height: 104 + padding });
  expect(actual.editor.editorProps.scrollEnabled).toBe(true);
  await act(async () => actual.editor.editorProps.onContentSizeChange({ width: 0, height: 0 }));
  expect(actual.editor.editorStyle).toEqual(initial);
  expect(actual.editor.editorProps.scrollEnabled).toBe(false);
});

it("uses only the compact gutter while a terminal or subagent parent handles the bottom edge, and restores the host inset on close", async () => {
  await render(true);
  expect(actual.bottom).toBe(2);
  await render(false);
  expect(actual.bottom).toBe(80);
  await render(true, false);
  expect(actual.bottom).not.toBe(2);
});
