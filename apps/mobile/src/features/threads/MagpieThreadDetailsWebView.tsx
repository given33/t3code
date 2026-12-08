import { useMagpiePanelMotion } from "./magpiePanelMotion";
import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Pressable, View } from "react-native";
import { WebView } from "react-native-webview";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useGT, useLocale } from "gt-react-native";
import { AppText as Text } from "../../components/ui/AppText";
import type { OrchestrationV2Subagent } from "@t3tools/contracts";
import { magpieSubagentGroups } from "./magpieSubagentNavigation";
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
  readonly summary?: {
    readonly title: string;
    readonly cwd: string | null;
    readonly branch: string | null;
    readonly worktreePath: string | null;
    readonly status: string | null;
    readonly subagents: readonly OrchestrationV2Subagent[];
  };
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
  const [loading, setLoading] = useState(true);
  const [readyRoute, setReadyRoute] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [mode, setMode] = useState<"details" | "dialog" | "feature">("details");
  const { environmentId, threadId, visible } = props;
  const routePath = threadDetailsPath(environmentId, threadId);
  const startLoadingTimer = useCallback(() => {
    clearLoadingTimer();
    if (visible && ready.current !== routePath && !error && url !== null) {
      loadingTimer.current = setTimeout(() => {
        loadingTimer.current = null;
        setError(true);
        setLoading(false);
      }, 20000);
    }
  }, [clearLoadingTimer, visible, error, url, routePath]);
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
          setLoading(false);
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
    ready.current = null;
    // oxlint-disable-next-line react/set-state-in-effect -- The retained native WebView starts a new external document route; keep its loading mask until that route reports ready.
    setLoading(true);
    web.current?.injectJavaScript(
      `window.__MAGPIE_WEB_DETAILS__?.setRoute(${JSON.stringify(threadDetailsPath(environmentId, threadId))});true;`,
    );
  }, [environmentId, threadId]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Dismisses web feature overlays when the native details surface is hidden.
  useEffect(() => {
    if (!visible)
      web.current?.injectJavaScript("window.__MAGPIE_WEB_DETAILS__?.backToDetails();true;");
  }, [visible]);
  const fail = () => {
    clearLoadingTimer();
    setError(true);
    setLoading(false);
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
        top: mode === "details" ? insets.top + 52 : 0,
        left: 0,
        right: 0,
        bottom: Math.max(insets.bottom, embed.bottomTabInset),
        zIndex: motion.presented ? 25 : -1,
        backgroundColor: mode === "feature" ? canvas : "transparent",
      }}
    >
      {mode === "feature" ? (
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
            containerStyle={{ backgroundColor: "transparent" }}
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
                props.onClose();
                if (state.type === "openSubagent") props.onOpenSubagent?.(state.threadId);
              } else if (state) {
                if (state.route !== undefined && state.route !== routePath) return;
                setMode(state.mode);
                if (state.ready) {
                  ready.current = routePath;
                  setReadyRoute(routePath);
                  clearLoadingTimer();
                  setLoading(false);
                }
              }
            }}
            onLoadStart={() => {
              clearLoadingTimer();
              ready.current = null;
              setReadyRoute(null);
              setLoading(true);
              startLoadingTimer();
            }}
            onLoadEnd={() => {
              web.current?.injectJavaScript(detailsThemeScript(themeAppearance, locale));
              web.current?.injectJavaScript(
                `window.__MAGPIE_WEB_DETAILS__?.setRoute(${JSON.stringify(threadDetailsPath(environmentId, threadId))});true;`,
              );
              if (!visible)
                web.current?.injectJavaScript(
                  "window.__MAGPIE_WEB_DETAILS__?.backToDetails();true;",
                );
              startLoadingTimer();
            }}
            onError={fail}
            onHttpError={fail}
            onContentProcessDidTerminate={fail}
          />
        ) : null}
        {visible && (loading || error || readyRoute !== routePath) ? (
          <View className="absolute inset-0">
            <Pressable
              className="absolute inset-0"
              accessibilityLabel={gt("Close thread details")}
              onPress={props.onClose}
            />
            <View
              testID={error ? "magpie-details-error-card" : "magpie-details-summary-card"}
              className="gap-3 border border-border/65 p-4"
              style={{
                position: "absolute",
                top: 6,
                right: 12,
                width: 296,
                maxWidth: "94%",
                minHeight: 112,
                borderRadius: 16,
                backgroundColor:
                  themeAppearance === "dark" ? "rgba(20,20,20,0.94)" : "rgba(255,255,255,0.94)",
                boxShadow: "0px 12px 32px -12px rgba(0,0,0,0.28), 0px 2px 8px rgba(0,0,0,0.08)",
              }}
            >
              {error ? (
                <>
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
                </>
              ) : (
                <>
                  <Text numberOfLines={2} className="text-sm font-medium">
                    {props.summary?.title ?? gt("Thread")}
                  </Text>
                  {props.summary?.status ? (
                    <Text className="text-xs text-foreground-muted">{props.summary.status}</Text>
                  ) : null}
                  {props.summary?.cwd ? (
                    <Text numberOfLines={2} className="text-xs text-foreground-muted">
                      {props.summary.cwd}
                    </Text>
                  ) : null}
                  {props.summary?.branch ? (
                    <Text className="text-xs">{props.summary.branch}</Text>
                  ) : null}
                  {props.summary?.worktreePath ? (
                    <Text numberOfLines={2} className="text-xs text-foreground-muted">
                      {props.summary.worktreePath}
                    </Text>
                  ) : null}
                  {magpieSubagentGroups(props.summary?.subagents ?? [])
                    .flatMap((group) => group.agents)
                    .map((agent) => (
                      <Pressable
                        key={agent.childThreadId}
                        accessibilityRole="button"
                        accessibilityLabel={agent.title}
                        onPress={() => {
                          props.onClose();
                          props.onOpenSubagent?.(agent.childThreadId!);
                        }}
                        className="flex-row items-center gap-2 py-2"
                      >
                        <SymbolView name="robot" size={16} tintColorClassName="accent-foreground" />
                        <Text numberOfLines={1} className="min-w-0 flex-1 text-sm">
                          {agent.title}
                        </Text>
                      </Pressable>
                    ))}
                </>
              )}
            </View>
          </View>
        ) : null}
      </View>
    </Animated.View>
  );
}
