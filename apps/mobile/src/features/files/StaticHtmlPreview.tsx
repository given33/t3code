import { T, useGT } from "gt-react-native";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { WebView } from "react-native-webview";

import { AppText as Text } from "../../components/ui/AppText";
import { webViewDecelerationRate } from "../../lib/webViewDecelerationRate";
import { staticHtmlDocument } from "./staticHtmlDocument";

export function StaticHtmlPreview(props: {
  readonly text: string;
  readonly title: string;
  readonly nested?: boolean;
  readonly onFallback: () => void;
}) {
  const gt = useGT();
  const [failed, setFailed] = useState(false);
  const html = useMemo(() => staticHtmlDocument(props.text), [props.text]);
  if (failed || !html) {
    return (
      <Pressable
        accessibilityRole="button"
        className="flex-1 items-center justify-center gap-1 px-4"
        onPress={props.onFallback}
      >
        <Text className="text-sm text-foreground-muted">
          <T>Page unavailable</T>
        </Text>
        <Text className="text-sm text-foreground">
          {props.nested
            ? gt`Open ${{ title: props.title }}`
            : gt({ context: "file view mode, raw source text" })`Source`}
        </Text>
      </Pressable>
    );
  }
  const fail = () => setFailed(true);
  return (
    <View className="flex-1 bg-white">
      <WebView
        accessibilityLabel={props.title}
        source={{ html }}
        javaScriptEnabled={false}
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
        onShouldStartLoadWithRequest={({ url }) => url === "about:blank"}
        onOpenWindow={() => {}}
        onError={fail}
        onHttpError={fail}
        onContentProcessDidTerminate={fail}
        onRenderProcessGone={fail}
        contentInsetAdjustmentBehavior={props.nested ? "never" : "automatic"}
        bounces={!props.nested}
        nestedScrollEnabled={props.nested}
        decelerationRate={webViewDecelerationRate}
        style={{ flex: 1 }}
      />
    </View>
  );
}
