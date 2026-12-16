import { useMagpiePanelMotion } from "./magpiePanelMotion";
import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Pressable, View, type GestureResponderEvent } from "react-native";
import { WebView } from "react-native-webview";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useGT, useLocale } from "gt-react-native";
import type { OrchestrationV2Subagent } from "@t3tools/contracts";
import { AppText as Text } from "../../components/ui/AppText";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { MAGPIE_THREAD_HEADER_HEIGHT } from "../../lib/layoutMetrics";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useMagpieEmbed } from "./MagpieEmbedContext";
import { useMagpieCanvasColor } from "./magpieTheme";
import {
  parseDetailsViewState,
  allowsDetailsNavigation,
  detailsCoordinatorScript,
  detailsThemeScript,
  type DetailsViewMode,
  prepareThreadDetailsSurface,
  threadDetailsPath,
} from "./magpieThreadDetailsWebViewBridge";

type DetailsProps = {
  readonly visible: boolean;
  readonly environmentId: string;
  readonly threadId: string;
  readonly subagents?: readonly OrchestrationV2Subagent[] | undefined;
  readonly onClose: () => void;
  readonly onOpenSubagent?: ((threadId: string) => void) | undefined;
  readonly onOpenExternal?: ((url: string) => void) | undefined;
};

function DetailsLoadingMask({ onClose }: Pick<DetailsProps, "onClose">) {
  const gt = useGT();
  const tap = useRef<Pick<
    GestureResponderEvent["nativeEvent"],
    "identifier" | "pageX" | "pageY"
  > | null>(null);
  const withinTap = ({ nativeEvent }: GestureResponderEvent) => {
    const start = tap.current;
    return (
      start !== null &&
      start.identifier === nativeEvent.identifier &&
      Math.hypot(nativeEvent.pageX - start.pageX, nativeEvent.pageY - start.pageY) < 8
    );
  };
  return (
    <View
      testID="magpie-details-loading-mask"
      className="absolute inset-0"
      accessible
      accessibilityRole="button"
      accessibilityLabel={gt`Close thread details`}
      onAccessibilityTap={onClose}
      onTouchStart={({ nativeEvent: { identifier, pageX, pageY, touches } }) => {
        tap.current = touches.length === 1 ? { identifier, pageX, pageY } : null;
      }}
      onTouchMove={(event) => {
        if (!withinTap(event)) tap.current = null;
      }}
      onTouchCancel={() => {
        tap.current = null;
      }}
      onTouchEnd={(event) => {
        const dismiss = withinTap(event) && event.nativeEvent.touches.length === 0;
        tap.current = null;
        if (dismiss) onClose();
      }}
    />
  );
}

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
  const motion = useMagpiePanelMotion(props.visible, -12);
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
  const [mode, setMode] = useState<DetailsViewMode>("details");
  const { environmentId, threadId, visible } = props;
  const routePath = threadDetailsPath(environmentId, threadId);
  const childIds = JSON.stringify(
    props.subagents?.flatMap((agent) => (agent.childThreadId ? [agent.childThreadId] : [])) ?? [],
  );
  if (readyRoute && readyRoute !== routePath) setReadyRoute(null);
  const loading = readyRoute !== routePath;
  const hidden = !motion.presented;
  const fullPage = !loading && (mode === "sheet" || mode === "feature");
  const syncVisibility = useCallback(() => {
    if (ready.current !== routePath) ready.current = null;
    if (visible) {
      web.current?.injectJavaScript(
        `window.__MAGPIE_WEB_DETAILS__?.refreshVisible(${JSON.stringify(routePath)},${childIds});true;`,
      );
    } else if (hidden) {
      web.current?.injectJavaScript("window.__MAGPIE_WEB_DETAILS__?.pause();true;");
    }
  }, [routePath, childIds, hidden, visible]);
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
        opacity: motion.presented ? motion.opacity : 0,
        transformOrigin: "right top",
        transform: [{ translateY: motion.offset }, { scale: motion.scale }],
        position: "absolute",
        top: loading || mode === "details" ? insets.top + MAGPIE_THREAD_HEADER_HEIGHT : 0,
        left: 0,
        right: 0,
        bottom: 0,
        paddingBottom: Math.max(insets.bottom, embed.bottomTabInset),
        zIndex: motion.presented ? 25 : -1,
        paddingTop: fullPage ? insets.top : 0,
        backgroundColor: "transparent",
      }}
    >
      {!loading && mode === "feature" ? (
        <View
          className="flex-row items-center gap-4 px-4 border-b border-border/65"
          style={{
            height: MAGPIE_THREAD_HEADER_HEIGHT,
            backgroundColor: canvas,
          }}
        >
          <Pressable
            className="flex-1 flex-row items-center gap-1"
            accessibilityLabel={gt`Back to thread details`}
            onPress={() =>
              web.current?.injectJavaScript("window.__MAGPIE_WEB_DETAILS__?.backToDetails();true;")
            }
          >
            <SymbolView name="chevron.left" size={18} tintColorClassName="accent-foreground" />
            <Text>{gt`返回详情`}</Text>
          </Pressable>
          <Pressable accessibilityLabel={gt`Close thread details`} onPress={props.onClose}>
            <SymbolView name="xmark" size={20} tintColorClassName="accent-foreground" />
          </Pressable>
        </View>
      ) : null}
      <View
        className="flex-1"
        style={{ minHeight: 0, backgroundColor: fullPage ? canvas : "transparent" }}
      >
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
              if (visible && /^https:\/\//i.test(request.url)) props.onOpenExternal?.(request.url);
              return false;
            }}
            onMessage={(event) => {
              const state = parseDetailsViewState(event.nativeEvent.data);
              if (state && "type" in state) {
                if (state.type === "handoff") {
                  if (visible && state.route === routePath) {
                    clearLoadingTimer();
                    props.onClose();
                  }
                  return;
                }
                if (state.type === "openSubagent") {
                  if (
                    visible &&
                    !loading &&
                    state.environmentId === environmentId &&
                    state.threadId !== threadId &&
                    (!state.route || state.route === routePath)
                  ) {
                    props.onOpenSubagent?.(state.threadId);
                  }
                  return;
                }
                if (
                  !visible ||
                  loading ||
                  mode !== "details" ||
                  (state.route && state.route !== routePath)
                )
                  return;
                props.onClose();
              } else if (state) {
                if (state.route !== undefined && state.route !== routePath) return;
                if (state.ready) {
                  setMode(state.mode);
                  ready.current = routePath;
                  setReadyRoute(routePath);
                  clearLoadingTimer();
                } else if (ready.current === routePath) {
                  ready.current = null;
                  setReadyRoute(null);
                  startLoadingTimer();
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
        {motion.presented && (loading || error) ? (
          <View className="absolute inset-0">
            <DetailsLoadingMask onClose={props.onClose} />
            {error ? (
              <View
                testID="magpie-details-error-card"
                className="absolute right-3 top-1.5 gap-3 rounded-2xl border border-border/65 p-4"
                style={{ backgroundColor: canvas, maxWidth: "94%" }}
              >
                <Text>{gt`无法加载会话详情，请重试`}</Text>
                <View className="flex-row gap-4">
                  <Pressable accessibilityLabel={gt`Retry`} onPress={retry}>
                    <Text>{gt`Retry`}</Text>
                  </Pressable>
                  <Pressable accessibilityLabel={gt`Close thread details`} onPress={props.onClose}>
                    <Text>{gt`Close`}</Text>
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
