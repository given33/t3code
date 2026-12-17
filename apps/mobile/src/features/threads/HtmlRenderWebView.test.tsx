import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { fetch } from "expo/fetch";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  openedLinks: [] as string[],
  openWindow: null as ((event: { nativeEvent: { targetUrl: string } }) => void) | null,
  message: null as ((event: { nativeEvent: { data: string } }) => void) | null,
  injectedJavaScript: "",
  preview: null as unknown,
  assetUri: "file:///cache/fixture.bin",
  unavailableUntil: 0,
  revisions: new Set<number>(),
  session: "current",
  unreadable: false,
  authorizedAt: 1_700_000_000_000,
  html: "",
  webView: null as null | {
    source: { html: string };
    javaScriptEnabled: boolean;
    allowFileAccess: boolean;
    onShouldStartLoadWithRequest: (request: { url: string }) => boolean;
    onError: () => void;
    onContentProcessDidTerminate: () => void;
  },
  navigate: vi.fn(),
}));

type Children = { children?: ReactNode };

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children }: Children) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: Children & {
    onPress: () => void;
    accessibilityLabel?: string;
  }) => (
    <button aria-label={accessibilityLabel} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock("react-native-webview", () => ({
  WebView: (
    props: NonNullable<typeof harness.webView> & {
      onOpenWindow: typeof harness.openWindow;
      onMessage: typeof harness.message;
      injectedJavaScript: string;
    },
  ) => {
    harness.webView = props;
    harness.openWindow = props.onOpenWindow;
    harness.message = props.onMessage;
    harness.injectedJavaScript = props.injectedJavaScript;
    return null;
  },
}));
vi.mock("../../components/ui/FilePreviewModal", () => ({
  FilePreviewModal: (props: { source: unknown }) => {
    harness.preview = props.source;
    return null;
  },
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../lib/uuid", () => ({ uuidv4: () => "fixture-relay" }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../../lib/htmlRenderTheme", () => ({
  mobileHtmlRenderTheme: () => ({ variables: {} }),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({}),
}));
vi.mock("../../state/assets", () => ({
  useAssetUrlState: () => ({ _tag: "Success", url: harness.assetUri }),
  useFreshAssetUrl: (_environment: unknown, _resource: unknown, revision: number) => {
    harness.revisions.add(revision);
    return revision < harness.unavailableUntil
      ? AsyncResult.fail(new Error("not ready"))
      : AsyncResult.success({ url: harness.assetUri, authorizedAt: harness.authorizedAt });
  },
  useRefreshAssetUrl: () => async () => null,
}));
vi.mock("../../state/session", () => ({ useEnvironmentSessionId: () => harness.session }));
vi.mock("expo-file-system", () => ({
  File: class {
    readableStream() {
      if (harness.unreadable) throw new Error("expired file");
      return new Response(harness.html).body;
    }
  },
}));
vi.mock("expo/fetch", () => ({ fetch: vi.fn() }));
vi.mock("../../native/useOpenPullRequest", () => ({
  useOpenPullRequest: () => async (url: string) => {
    harness.openedLinks.push(url);
    return true;
  },
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: harness.navigate }),
}));

import { HtmlRenderWebView, ThreadHtmlRender } from "./HtmlRenderWebView";
import { MagpieEmbedProvider } from "./MagpieEmbedContext";
import { staticHtmlDocument } from "../files/staticHtmlDocument";
import { HTML_RENDER_NATIVE_OPEN_IMAGE_SCRIPT } from "./htmlRenderNativeImage";

it("preserves static charts and encoded text while rejecting active, external and script-only content", () => {
  const html = staticHtmlDocument(`<style>h1{color:teal}</style><p>&lt;body&gt;</p>
    <svg viewBox="0 0 80 40"><rect x="0" width="40" height="20" fill="teal"/>
    <text x="1" y="30">42</text><use href="https://other.invalid/image.svg"/></svg>
    <img src="data:image/png;base64,AAAA"><img src="data:text/html,html">
    <a href="javascript:alert(1)" onclick="alert(1)">link</a>`);
  const page = new DOMParser().parseFromString(html!, "text/html");
  expect(page.querySelector("style:last-of-type")?.textContent).toContain("color:teal");
  expect(page.querySelector("p")?.textContent).toBe("<body>");
  expect(page.querySelector("svg")?.getAttribute("viewBox")).toBe("0 0 80 40");
  expect(page.querySelector("rect")?.getAttribute("fill")).toBe("teal");
  expect(page.querySelectorAll("img")).toHaveLength(1);
  expect(page.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,AAAA");
  expect(page.querySelector("[href], [onclick], use")).toBeNull();
  expect(
    staticHtmlDocument("<title>App</title><div id=root></div><script>start()</script>"),
  ).toBeNull();
});

function setupMagpieRender() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.setSystemTime(harness.authorizedAt);
  harness.webView = null;
  harness.navigate.mockClear();
  const container = document.createElement("div");
  const root = createRoot(container);
  onTestFinished(() => {
    act(() => root.unmount());
    harness.assetUri = "file:///cache/fixture.bin";
    harness.unavailableUntil = 0;
    harness.revisions.clear();
    harness.session = "current";
    harness.unreadable = false;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const render = async (attachmentId = "report") =>
    act(async () =>
      root.render(
        <MagpieEmbedProvider value={{ embeddedMode: "magpie-omni", bottomTabInset: 0 }}>
          <ThreadHtmlRender
            environmentId={EnvironmentId.make("fixture")}
            threadId={ThreadId.make("task")}
            render={{ attachmentId, title: "Report", height: 200 }}
            iconColor="blue"
            frameWidth={360}
          />
        </MagpieEmbedProvider>,
      ),
    );
  return { container, render };
}

it("loads published pages on reconnect without a tap and retains them only for the same session", async () => {
  vi.useFakeTimers();
  const { container, render } = setupMagpieRender();
  harness.html = "<p>Reconnected</p>";
  harness.unavailableUntil = 1;
  await render("cold-html");
  expect(container.textContent).not.toContain("Page unavailable");
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(harness.webView?.source.html).toContain("Reconnected");
  const view = harness.webView;
  harness.unavailableUntil = Infinity;
  await render("cold-html");
  await act(() => vi.advanceTimersByTimeAsync(4000));
  expect(container.textContent).not.toContain("Page unavailable");
  expect(harness.webView?.source.html).toBe(view?.source.html);
  expect([...harness.revisions]).toEqual([0, 1]);
  harness.session = "different";
  harness.webView = null;
  await render("cold-html");
  expect(harness.webView).toBeNull();
});

it("bounds automatic retries and provides a visible retry when the page stays unavailable", async () => {
  vi.useFakeTimers();
  const { container, render } = setupMagpieRender();
  harness.unavailableUntil = 3;
  harness.html = "<p>Recovered after outage</p>";
  await render("offline-html");
  for (const delay of [1000, 2000, 5000]) await act(() => vi.advanceTimersByTimeAsync(delay));
  expect([...harness.revisions]).toEqual([0, 1, 2]);
  expect(container.textContent).toContain("Page unavailable");
  expect(container.textContent).toContain("Try again");
  expect(harness.webView).toBeNull();
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[aria-label="Reload Report"]')!.click(),
  );
  expect(harness.webView?.source.html).toContain("Recovered after outage");
});

it("recovers a missing local file after row recycling and never reuses the previous page", async () => {
  vi.useFakeTimers();
  const { container, render } = setupMagpieRender();
  harness.html = "<p>First report</p>";
  await render("first-html");
  expect(harness.webView?.source.html).toContain("First report");
  harness.webView = null;
  harness.unreadable = true;
  harness.assetUri = "file:///cache/expired.bin";
  await render("second-html");
  expect(harness.webView).toBeNull();
  expect(container.textContent).not.toContain("Page unavailable");
  harness.unreadable = false;
  harness.html = "<p>Second report</p>";
  harness.assetUri = "file:///cache/new.bin";
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(harness.webView).toMatchObject({
    source: { html: expect.stringContaining("Second report") },
  });
});

it("fails closed without a session, retries a local read and never executes a truncated document", async () => {
  const { container, render } = setupMagpieRender();
  harness.assetUri = "https://other.invalid/api/assets/fixture/report.html";
  await render();
  expect(container.textContent).toContain("Page unavailable");
  expect(container.textContent).not.toContain("other.invalid");
  expect(harness.webView).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  harness.assetUri = "file:///cache/retry.html";
  harness.html = "<b>Recovered</b>";
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[aria-label="Reload Report"]')!.click(),
  );
  expect(harness.webView?.source.html).toContain("<b>Recovered</b>");
  harness.webView = null;
  harness.assetUri = "file:///cache/large.html";
  harness.html = "<b>Oversized</b>" + "a".repeat(1024 * 1024);
  await render("oversized");
  expect(container.textContent).toContain("Partial file");
  expect(harness.webView).toBeNull();
});

it("displays localized Magpie HTML without giving the page a URI, a bridge or navigation", async () => {
  const { container, render } = setupMagpieRender();
  const fixture = NodeFS.readFileSync(
    NodePath.join(__dirname, "../files/fixtures/report.html"),
    "utf8",
  );
  harness.html = fixture.replace(
    "<body>",
    `<meta http-equiv="refresh" content="0;url=https://other.invalid">
    <base href="file:///private/"><link rel="preconnect" href="https://other.invalid">
    <body onload="alert(1)"><iframe src="file:///private/"></iframe>
    <img src="https://other.invalid/private"><form><input type="file"></form>`,
  );
  await render();
  const view = harness.webView!;
  expect(view.source).not.toHaveProperty("uri");
  expect(view.source).not.toHaveProperty("baseUrl");
  expect(view.javaScriptEnabled).toBe(false);
  expect(view.allowFileAccess).toBe(false);
  expect(view).not.toHaveProperty("onMessage");
  expect(view).not.toHaveProperty("injectedJavaScript");
  const page = new DOMParser().parseFromString(view.source.html, "text/html");
  expect(page.querySelector("h1")?.textContent).toBe("合成报告");
  expect(
    page.head.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content"),
  ).toContain("default-src 'none'");
  expect(
    page.querySelector(
      "iframe, script, base, link, form, input, [onload], [href], [src], meta[http-equiv=refresh]",
    ),
  ).toBeNull();
  expect(view.onShouldStartLoadWithRequest({ url: "about:blank" })).toBe(true);
  for (const url of [
    "https://other.invalid",
    "file:///private/",
    "data:text/html,hi",
    "t3://task",
  ]) {
    expect(view.onShouldStartLoadWithRequest({ url })).toBe(false);
  }
  act(() => view.onError());
  expect(container.textContent).toContain("Page unavailable");
  act(() => container.querySelector<HTMLButtonElement>('[aria-label="Open Report"]')!.click());
  expect(harness.navigate).toHaveBeenCalledWith(
    "ThreadAttachment",
    expect.objectContaining({
      attachmentId: "report",
      mimeType: "text/html",
      htmlRender: "1",
    }),
  );
});

it("isolates published renders, keeps their scripts and retries a terminated renderer", async () => {
  const { container, render } = setupMagpieRender();
  harness.html = `<div id="chart"></div><script>document.getElementById('chart').textContent='Ready'</script></iframe><img src="https://outside.invalid/">`;
  await render("published-html");
  const view = harness.webView!;
  expect(view.source).not.toHaveProperty("uri");
  expect(view.source).not.toHaveProperty("baseUrl");
  expect(view.source.html).toContain("getElementById");
  expect(view.allowFileAccess).toBe(false);
  const page = new DOMParser().parseFromString(view.source.html, "text/html");
  expect(page.querySelector("iframe")?.getAttribute("sandbox")).toBe("allow-scripts");
  expect(page.querySelector("img")).toBeNull();
  expect(
    page.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content"),
  ).toContain("default-src 'none'");
  expect(view.onShouldStartLoadWithRequest({ url: "about:srcdoc" })).toBe(true);
  for (const url of [
    "https://outside.invalid/",
    "file:///private/",
    "t3://task",
    "data:text/html,test",
  ]) {
    expect(view.onShouldStartLoadWithRequest({ url })).toBe(false);
  }
  act(() => harness.message?.({ nativeEvent: { data: JSON.stringify({ type: "error" }) } }));
  expect(container.textContent).not.toContain("Page unavailable");
  act(() => view.onContentProcessDidTerminate());
  expect(container.textContent).not.toContain("Page unavailable");
  act(() => harness.webView!.onContentProcessDidTerminate());
  expect(container.textContent).toContain("Page unavailable");
  harness.html = "<p>Restored</p>";
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[aria-label="Reload Report"]')!.click(),
  );
  expect(harness.webView?.source.html).toContain("Restored");
});

it("opens a render's issue link the way the thread's own links open", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(<HtmlRenderWebView uri="https://assets.test/render.html" title="Links" nested />),
  );

  const issueUrl = "https://github.com/pingdotgg/t3code/issues/41939";
  await act(async () => harness.openWindow?.({ nativeEvent: { targetUrl: issueUrl } }));

  expect(harness.openedLinks).toEqual([issueUrl]);
  await act(async () => root.unmount());
});

it("opens a tapped render image in the image viewer with the page's other images", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <HtmlRenderWebView uri="https://assets.test/render.html" title="Gallery" nested={false} />,
    ),
  );

  expect(harness.injectedJavaScript).toContain("t3/notifications/open-image");
  const images = [
    { src: "data:image/png;base64,AAAA", name: "settings.png" },
    { src: "https://assets.test/profile.png", name: "profile.png" },
  ];
  await act(async () =>
    harness.message?.({
      nativeEvent: {
        data: JSON.stringify({
          jsonrpc: "2.0",
          method: "t3/notifications/open-image",
          params: { src: images[1]!.src, name: images[1]!.name, images, index: 1 },
        }),
      },
    }),
  );

  const gallery = images.map((image) => ({ kind: "image", uri: image.src, name: image.name }));
  expect(harness.preview).toEqual({ ...gallery[1], gallery });
  await act(async () => root.unmount());
});

it("ignores malformed image messages and keeps the preview dismissible", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(<HtmlRenderWebView uri="https://assets.test/render.html" title="Images" nested />),
  );
  expect(harness.preview).toBeNull();
  for (const data of [
    "not-json",
    "null",
    JSON.stringify({
      jsonrpc: "2.0",
      method: "t3/notifications/open-image",
      params: { src: "javascript:alert(1)" },
    }),
  ]) {
    await act(async () => harness.message?.({ nativeEvent: { data } }));
    expect(harness.preview).toBeNull();
  }
  await act(async () => root.unmount());
});

it("injects a trusted image-click bridge without hijacking links or cancelled gestures", () => {
  vi.useFakeTimers();
  const postMessage = vi.fn();
  const originalBridge = Object.getOwnPropertyDescriptor(window, "ReactNativeWebView");
  Object.defineProperty(window, "ReactNativeWebView", {
    configurable: true,
    value: { postMessage },
  });
  const listeners = vi.spyOn(window, "addEventListener").mockImplementation(() => {});
  const gallery = document.createElement("div");
  gallery.innerHTML = `<img src="https://assets.test/a.png" alt="First"><a href="https://other.test/"><img src="https://assets.test/link.png"></a><img src="https://assets.test/b.png" alt="Second">`;
  document.body.append(gallery);
  try {
    window.eval(HTML_RENDER_NATIVE_OPEN_IMAGE_SCRIPT);
    const listener = listeners.mock.calls.find(([type]) => type === "click")?.[1];
    expect(listener).toBeTypeOf("function");
    const images = gallery.querySelectorAll("img");
    const click = (target: HTMLImageElement, overrides: Record<string, unknown> = {}) => {
      const event = {
        isTrusted: true,
        defaultPrevented: false,
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        composedPath: () => [target],
        ...overrides,
      };
      (listener as (event: unknown) => void)(event);
      return event;
    };
    click(images[2]!);
    vi.runAllTimers();
    expect(JSON.parse(postMessage.mock.lastCall![0])).toMatchObject({
      jsonrpc: "2.0",
      method: "t3/notifications/open-image",
      params: {
        src: "https://assets.test/b.png",
        index: 1,
        images: [
          { src: "https://assets.test/a.png", name: "First" },
          { src: "https://assets.test/b.png", name: "Second" },
        ],
      },
    });
    postMessage.mockClear();
    click(images[1]!);
    click(images[0]!, { isTrusted: false });
    click(images[0]!, { ctrlKey: true });
    const cancelled = click(images[0]!);
    cancelled.defaultPrevented = true;
    vi.runAllTimers();
    expect(postMessage).not.toHaveBeenCalled();
  } finally {
    listeners.mockRestore();
    gallery.remove();
    if (originalBridge) Object.defineProperty(window, "ReactNativeWebView", originalBridge);
    else Reflect.deleteProperty(window, "ReactNativeWebView");
    vi.useRealTimers();
  }
});
