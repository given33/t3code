import {
  htmlRenderThemeMessage,
  readHtmlRenderContentHeight,
  readHtmlRenderImageRequest,
  type HtmlRenderTheme,
} from "@t3tools/shared/htmlRender";
import { T, useGT } from "gt-react-native";
import { useCallback, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { WebView } from "react-native-webview";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { useDelayedStatus } from "../../lib/useDelayedStatus";
import { uuidv4 } from "../../lib/uuid";
import { webViewDecelerationRate } from "../../lib/webViewDecelerationRate";

const POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const HEAD = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta http-equiv="x-dns-prefetch-control" content="off">`;
const WATCH = `<script>
addEventListener('error',function(){parent.postMessage('failed','*')});
addEventListener('unhandledrejection',function(){parent.postMessage('failed','*')});
addEventListener('load',function(){
  var observer=new MutationObserver(check);
  function check(){
    if(!document.body)return;
    if(!document.body.innerText.trim()&&!document.body.querySelector('canvas,svg,img,video,audio,input,textarea,select,button')&&!document.body.getBoundingClientRect().height)return;
    observer.disconnect();parent.postMessage('ready','*');
  }
  observer.observe(document.documentElement,{childList:true,subtree:true,characterData:true,attributes:true});check();
});
</script>`;

function renderDocument(text: string, secret: string) {
  const child = `${HEAD}<meta http-equiv="Content-Security-Policy" content="${POLICY}">${WATCH}${text}`;
  return `${HEAD}<meta http-equiv="Content-Security-Policy" content="${POLICY}; frame-src about:">
<style>html,body,iframe{display:block;margin:0;border:0;width:100%;height:100%;overflow:hidden}</style>
<iframe sandbox="allow-scripts" allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'" referrerpolicy="no-referrer"></iframe>
<script>(function(){
  var frame=document.querySelector('iframe');
  addEventListener('message',function(event){
    if(event.source!==frame.contentWindow)return;
    var data=event.data;
    if(data!=='ready'&&data!=='failed'&&(!data||data.jsonrpc!=='2.0'))return;
    window.ReactNativeWebView.postMessage(JSON.stringify({secret:${JSON.stringify(secret)},data:data}));
  });
  frame.srcdoc=${JSON.stringify(child).replaceAll("<", "\\u003c")};
})();</script>`;
}

export function EmbeddedHtmlRender(props: {
  readonly text: string;
  readonly title: string;
  readonly theme: HtmlRenderTheme;
  readonly onRetry: () => void;
  readonly onContentHeight?: (height: number) => void;
  readonly onFallback?: () => void;
}) {
  const gt = useGT();
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [secret, setSecret] = useState(uuidv4);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const restarted = useRef(false);
  const nested = props.onContentHeight !== undefined;
  const { theme } = props;
  const timedOut = useDelayedStatus(secret, state === "loading" ? true : null, 15_000);
  const syncTheme = useCallback(
    (view: WebView<object> | null) => {
      if (state !== "ready" || !view) return;
      view.injectJavaScript(
        `document.querySelector('iframe').contentWindow.postMessage(${JSON.stringify(htmlRenderThemeMessage(theme))},'*');true;`,
      );
    },
    [state, theme],
  );
  const fail = () => setState("failed");
  const restart = () => {
    if (restarted.current) return fail();
    restarted.current = true;
    setState("loading");
    setSecret(uuidv4());
  };
  if (state === "failed" || timedOut) {
    return (
      <View className="flex-1 items-center justify-center gap-2">
        <Text className="text-sm text-foreground-muted">
          <T>Page unavailable</T>
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Reload ${{ title: props.title }}`}
          onPress={props.onRetry}
        >
          <Text className="text-sm text-foreground">{gt`Try again`}</Text>
        </Pressable>
        {props.onFallback ? (
          <Pressable accessibilityRole="button" onPress={props.onFallback}>
            <Text className="text-sm text-foreground">{gt({
              context: "file view mode, raw source text",
            })`Source`}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: theme.variables["--background"] }}>
      <WebView<object>
        key={secret}
        ref={syncTheme}
        source={{ html: renderDocument(props.text, secret) }}
        accessibilityLabel={props.title}
        style={{ flex: 1, backgroundColor: "transparent" }}
        javaScriptCanOpenWindowsAutomatically={false}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        domStorageEnabled={false}
        cacheEnabled={false}
        sharedCookiesEnabled={false}
        thirdPartyCookiesEnabled={false}
        incognito
        dataDetectorTypes="none"
        allowsLinkPreview={false}
        originWhitelist={["*"]}
        onShouldStartLoadWithRequest={({ url }) => url === "about:blank" || url === "about:srcdoc"}
        onOpenWindow={() => {}}
        onError={fail}
        onHttpError={fail}
        onContentProcessDidTerminate={restart}
        onRenderProcessGone={restart}
        contentInsetAdjustmentBehavior={nested ? "never" : "automatic"}
        bounces={!nested}
        nestedScrollEnabled={nested}
        decelerationRate={webViewDecelerationRate}
        onMessage={(event) => {
          let message;
          try {
            message = JSON.parse(event.nativeEvent.data);
          } catch {
            return;
          }
          if (message?.secret !== secret) return;
          const data: unknown = message.data;
          if (data === "failed") return fail();
          if (data === "ready")
            return setState((current) => (current === "failed" ? current : "ready"));
          const height = readHtmlRenderContentHeight(data);
          if (height !== undefined) return props.onContentHeight?.(height);
          const image = readHtmlRenderImageRequest(data);
          if (
            !image ||
            !image.images.every(({ src }) => /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(src))
          )
            return;
          const gallery = image.images.map(({ src, name }) => ({
            kind: "image" as const,
            uri: src,
            name,
          }));
          const selected = gallery[image.index];
          if (selected) setPreview({ ...selected, gallery });
        }}
      />
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
      {state === "loading" ? (
        <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
          <AppActivityIndicator />
        </View>
      ) : null}
    </View>
  );
}
