import { useMagpiePanelMotion } from "./magpiePanelMotion";
import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Pressable, View } from "react-native";
import { WebView } from "react-native-webview";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useGT, useLocale } from "gt-react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useMagpieEmbed } from "./MagpieEmbedContext";
import { useMagpieCanvasColor } from "./magpieTheme";
import {
  parseDetailsViewState,
  allowsDetailsNavigation,
  detailsCoordinatorScript,
  detailsThemeScript,
  prepareThreadDetailsSurface,
  threadDetailsPath,
} from "./magpieThreadDetailsWebViewBridge";

type DetailsProps = {
  readonly visible: boolean;
  readonly environmentId: string;
  readonly threadId: string;
  readonly onClose: () => void;
  readonly onOpenSubagent?: (threadId: string) => void;
};
export function MagpieThreadDetailsWebView(props: DetailsProps) {
  const [revision, setRevision] = useState(0);
  const embed = useMagpieEmbed();
  return (
    <ThreadDetailsSurface
      key={`${embed.hostId}:${embed.generation}:${revision}`}
      {...props}
      onRetry={() => setRevision((value) => value + 1)}
    />
  );
}
function ThreadDetailsSurface(props: DetailsProps & { readonly onRetry: () => void }) {
  const gt = useGT();
  const locale = useLocale();
  const insets = useSafeAreaInsets();
  const embed = useMagpieEmbed();
  const canvas = useMagpieCanvasColor();
  const { themeAppearance } = useAppearancePreferences();
  const motion = useMagpiePanelMotion(props.visible, 36);
  const openExternal = useOpenPullRequest();
  const web = useRef<WebView<object>>(null);
  const ready = useRef<string | null>(null);
  const loadingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearLoadingTimer = useCallback(() => {
    if (loadingTimer.current !== null) clearTimeout(loadingTimer.current);
    loadingTimer.current = null;
  }, []);
  const [url, setUrl] = useState<string | null>(null);
  const [readyRoute, setReadyRoute] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [mode, setMode] = useState<"details" | "dialog" | "feature">("details");
  const { environmentId, threadId, visible } = props;
  const routePath = threadDetailsPath(environmentId, threadId);
  const activeRoute = visible ? routePath : null;
  if (readyRoute && activeRoute && readyRoute !== activeRoute) setReadyRoute(null);
  const loading = readyRoute !== routePath;
  const syncVisibility = useCallback(() => {
    if (activeRoute && ready.current !== activeRoute) ready.current = null;
    web.current?.injectJavaScript(
      activeRoute
        ? `window.__MAGPIE_WEB_DETAILS__?.resume(${JSON.stringify(activeRoute)});true;`
        : "window.__MAGPIE_WEB_DETAILS__?.pause();true;",
    );
  }, [activeRoute]);
  const startLoadingTimer = useCallback(() => {
    clearLoadingTimer();
    if (visible && ready.current !== routePath && !error) {
      loadingTimer.current = setTimeout(() => {
        loadingTimer.current = null;
        setError(true);
      }, 20000);
    }
  }, [clearLoadingTimer, visible, error, routePath]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Only a visible native surface owns a readiness deadline; background prewarming must not time out.
  useEffect(() => {
    startLoadingTimer();
    return clearLoadingTimer;
  }, [startLoadingTimer, clearLoadingTimer]);
  const [initialRoute] = useState(() => ({ environmentId, threadId }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Acquires a native generation-scoped surface and ignores its response after unmount.
  useEffect(() => {
    let active = true;
    void prepareThreadDetailsSurface(initialRoute.environmentId, initialRoute.threadId).then(
      (value) => {
        if (active) setUrl(value);
      },
      () => {
        if (active) {
          setError(true);
        }
      },
    );
    return () => {
      active = false;
      if (loadingTimer.current !== null) clearTimeout(loadingTimer.current);
    };
  }, [initialRoute]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps the loaded web document theme synchronized with native appearance.
  useEffect(() => {
    web.current?.injectJavaScript(detailsThemeScript(themeAppearance, locale));
  }, [themeAppearance, locale]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Updates the retained web document route without reloading its module graph.
  useEffect(() => {
    syncVisibility();
  }, [syncVisibility]);
  const fail = () => {
    clearLoadingTimer();
    setError(true);
  };
  const retry = props.onRetry;
  return (
    <Animated.View
      testID="magpie-thread-details"
      accessibilityViewIsModal={visible}
      pointerEvents={visible ? "auto" : "none"}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? "auto" : "no-hide-descendants"}
      style={{
        opacity: motion.presented ? 1 : 0,
        transform: [{ translateY: motion.offset }],
        position: "absolute",
        top: loading || mode === "details" ? insets.top + 52 : 0,
        left: 0,
        right: 0,
        bottom: Math.max(insets.bottom, embed.bottomTabInset),
        zIndex: motion.presented ? 25 : -1,
        backgroundColor: !loading && mode === "feature" ? canvas : "transparent",
      }}
    >
      {!loading && mode === "feature" ? (
        <View
          className="flex-row items-center gap-4 px-4 border-b border-border/65"
          style={{ paddingTop: insets.top, height: insets.top + 44, backgroundColor: canvas }}
        >
          <Pressable
            className="flex-1 flex-row items-center gap-1"
            accessibilityLabel={gt("Back to thread details")}
            onPress={() =>
              web.current?.injectJavaScript("window.__MAGPIE_WEB_DETAILS__?.backToDetails();true;")
            }
          >
            <SymbolView name="chevron.left" size={18} tintColorClassName="accent-foreground" />
            <Text>{gt("返回详情")}</Text>
          </Pressable>
          <Pressable accessibilityLabel={gt("Refresh")} onPress={retry}>
            <SymbolView name="arrow.clockwise" size={20} tintColorClassName="accent-foreground" />
          </Pressable>
          <Pressable accessibilityLabel={gt("Close thread details")} onPress={props.onClose}>
            <SymbolView name="xmark" size={20} tintColorClassName="accent-foreground" />
          </Pressable>
        </View>
      ) : null}
      <View className="flex-1" style={{ minHeight: 0, backgroundColor: "transparent" }}>
        {url && !error ? (
          <WebView<object>
            ref={web}
            source={{ uri: url }}
            style={{ flex: 1, backgroundColor: "transparent" }}
            containerStyle={{ backgroundColor: "transparent", opacity: loading ? 0 : 1 }}
            // Let our predicate inspect every scheme; the library otherwise opens rejected origins through Linking before invoking it.
            originWhitelist={["*"]}
            sharedCookiesEnabled={false}
            thirdPartyCookiesEnabled={false}
            javaScriptCanOpenWindowsAutomatically={false}
            setSupportMultipleWindows={false}
            injectedJavaScriptBeforeContentLoaded={
              detailsThemeScript(themeAppearance, locale) +
              detailsCoordinatorScript(
                threadDetailsPath(initialRoute.environmentId, initialRoute.threadId),
              )
            }
            onShouldStartLoadWithRequest={(request) => {
              if (allowsDetailsNavigation(request.url, url)) return true;
              if (/^https:\/\//i.test(request.url)) void openExternal(request.url);
              return false;
            }}
            onMessage={(event) => {
              const state = parseDetailsViewState(event.nativeEvent.data);
              if (state && "type" in state) {
                if (!visible || loading || (state.route && state.route !== routePath)) return;
                props.onClose();
                if (state.type === "openSubagent") props.onOpenSubagent?.(state.threadId);
              } else if (state) {
                if (state.route !== undefined && state.route !== routePath) return;
                if (state.ready) {
                  setMode(state.mode);
                  ready.current = routePath;
                  setReadyRoute(routePath);
                  clearLoadingTimer();
                  if (!visible) syncVisibility();
                }
              }
            }}
            onLoadStart={() => {
              clearLoadingTimer();
              ready.current = null;
              setReadyRoute(null);
              startLoadingTimer();
            }}
            onLoadEnd={() => {
              web.current?.injectJavaScript(detailsThemeScript(themeAppearance, locale));
              syncVisibility();
              startLoadingTimer();
            }}
            onError={fail}
            onHttpError={fail}
            onContentProcessDidTerminate={fail}
          />
        ) : null}
        {visible && (loading || error) ? (
          <View className="absolute inset-0">
            <Pressable
              className="absolute inset-0"
              accessibilityLabel={gt("Close thread details")}
              onPress={props.onClose}
            />
            {error ? (
              <View
                testID="magpie-details-error-card"
                className="absolute right-3 top-1.5 gap-3 rounded-2xl border border-border/65 p-4"
                style={{ backgroundColor: canvas, maxWidth: "94%" }}
              >
                <Text>{gt("无法加载会话详情，请重试")}</Text>
                <View className="flex-row gap-4">
                  <Pressable accessibilityLabel={gt("Retry")} onPress={retry}>
                    <Text>{gt("Retry")}</Text>
                  </Pressable>
                  <Pressable
                    accessibilityLabel={gt("Close thread details")}
                    onPress={props.onClose}
                  >
                    <Text>{gt("Close")}</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <View pointerEvents="none" className="absolute top-3 right-4">
                <AppActivityIndicator size="small" />
              </View>
            )}
          </View>
        ) : null}
      </View>
    </Animated.View>
  );
}
