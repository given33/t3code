import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const { Children, loaded } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => <>{children}</>,
  loaded: [] as string[],
}));

vi.mock("react-native", () => ({ View: Children, Platform: { OS: "ios" } }));
const openBrowserAsync = vi.hoisted(() => vi.fn());
vi.mock("expo-web-browser", () => ({ openBrowserAsync }));
vi.mock("../../components/ui/ControlPill", () => ({
  ControlPill: ({ onPress }: { onPress: () => void }) => <button onClick={onPress} />,
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: Children }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ goBack: vi.fn() }) }));
vi.mock("../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../components/ui/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("../../state/entities", () => ({ useEnvironmentPreviewTunnelOff: () => false }));
vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({ presentationById: new Map() }),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeVariables: {} }),
}));
vi.mock("./BrowserBar", () => ({
  BrowserChrome: (props: {
    bar: { trailing?: ReactNode };
    children: (page: { topInset: number; onScrollDirection: () => void }) => ReactNode;
  }) => (
    <>
      {props.bar.trailing}
      {props.children({ topInset: 0, onScrollDirection: () => {} })}
    </>
  ),
}));
vi.mock("./TunnelWebView", () => ({
  TunnelWebView: ({ url }: { url: string }) => {
    loaded.push(url);
    return null;
  },
}));

import { LocalPreviewRouteScreen } from "./LocalPreviewRouteScreen";
import { deviceSignInPage, presentDeviceBrowser } from "./browserTabs";

it("opens local and cloud visits in the same system-managed in-app browser", async () => {
  openBrowserAsync.mockClear();
  const url = "https://example.com/login";
  expect(await presentDeviceBrowser("https://localhost:8443")).toBe(false);
  expect(await presentDeviceBrowser("https://user@example.com")).toBe(false);
  expect(openBrowserAsync).not.toHaveBeenCalled();
  expect(await presentDeviceBrowser(url)).toBe(true);
  expect(await presentDeviceBrowser(deviceSignInPage(url + "?code=cloud")!)).toBe(true);
  expect(openBrowserAsync).toHaveBeenCalledTimes(2);
  expect(openBrowserAsync.mock.calls[0]).toEqual(openBrowserAsync.mock.calls[1]);
  expect(openBrowserAsync.mock.calls[0]?.[0]).toBe(url);
  openBrowserAsync.mockRejectedValueOnce(new Error("unavailable"));
  expect(await presentDeviceBrowser(url)).toBe(false);
});

it("offers in-app Safari only for a device-accessible HTTPS page", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const show = (url: string) =>
    act(() =>
      root.render(
        <LocalPreviewRouteScreen key={url} route={{ params: { environmentId: "env-1", url } }} />,
      ),
    );
  try {
    show("https://localhost:5173/app");
    expect(container.querySelector("button")).toBeNull();
    show("https://example.com/sign-in?state=local#fragment");
    await act(async () => container.querySelector("button")?.click());
    await vi.dynamicImportSettled();
    expect(openBrowserAsync).toHaveBeenCalledWith(
      "https://example.com/sign-in",
      expect.any(Object),
    );
  } finally {
    act(() => root.unmount());
  }
});

it("gives the webview only web addresses from the route, on open and on a later link", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement("div"));
  const show = (url: string) => {
    loaded.length = 0;
    act(() =>
      root.render(<LocalPreviewRouteScreen route={{ params: { environmentId: "env-1", url } }} />),
    );
    return loaded.at(-1);
  };

  try {
    expect(show("http://0.0.0.0:5173/app")).toBe("http://localhost:5173/app");
    expect(show("javascript:document.title='x'")).toBe("");
    expect(show("https://example.com/docs")).toBe("https://example.com/docs");
    expect(show("file:///data/local/tmp/a.html")).toBe("");
    expect(show("intent://example.com#Intent;scheme=http;end")).toBe("");
  } finally {
    act(() => root.unmount());
  }
});
