import { useMagpiePanelMotion } from "./magpiePanelMotion";
import { EnvironmentId } from "@t3tools/contracts";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import {
  Animated,
  Platform,
  Pressable,
  View,
  type GestureResponderEvent,
  type ViewInstance,
} from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { WebView } from "react-native-webview";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useGT, useLocale } from "gt-react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { magpieSubagentPaneGeometry } from "../../lib/layout";
import { MAGPIE_THREAD_HEADER_HEIGHT } from "../../lib/layoutMetrics";
import { useStableCallback } from "../../lib/useStableCallback";
import { getMagpieOmniBridge } from "../../native/magpieBridge";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { useCanMoveThreads } from "../../state/threadHandoff";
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
  threadDetailsTriggerId,
} from "./magpieThreadDetailsWebViewBridge";

type DetailsProps = {
  readonly active: boolean;
  readonly visible: boolean;
  readonly environmentId: string;
  readonly threadId: string;
  readonly onClose: () => void;
  readonly onOpenExternal?: ((url: string) => void) | undefined;
};

function LinkedMachinePreview({
  environmentId,
  route,
  web,
}: {
  readonly environmentId: EnvironmentId;
  readonly route: string;
  readonly web: RefObject<WebView<object> | null>;
}) {
  const allowed = useCanMoveThreads(environmentId);
  const { presentation } = useEnvironmentPresentation(environmentId);
  // The composer already reads these server-provided names. Never send local aliases or handoff options to a hosted document.
  const names = useEnvironmentQuery(
    allowed && presentation?.connection.phase === "connected"
      ? peerLinkEnvironment.names({ environmentId, input: {} })
      : null,
  );
  const links = names.error ? undefined : names.data?.links;
  const labels = links?.length ? JSON.stringify(links.map((link) => link.label)) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Supply only the disabled loading row of an older Web menu while its own query is pending.
  useEffect(() => {
    if (!labels) return;
    const send = (value: string) =>
      web.current?.injectJavaScript(
        `window.__MAGPIE_WEB_DETAILS__?.setLinkedNames(${JSON.stringify(route)},${value});true;`,
      );
    send(labels);
    return () => send("[]");
  }, [labels, route, web]);
  return null;
}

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
  const embed = useMagpieEmbed(props.environmentId);
  if (!embed.hostId || !embed.generation || embed.environmentId !== props.environmentId)
    return null;
  return (
    <DetailsSession
      key={JSON.stringify([
        embed.hostId,
        embed.environmentId,
        embed.generation,
        embed.permissions?.readOnly,
        embed.permissions?.actions,
        embed.permissions?.terminal,
      ])}
      {...props}
    />
  );
}

function DetailsSession(props: DetailsProps) {
  const [revision, setRevision] = useState(0);
  const [failure, setFailure] = useState<{ route: string | null } | null>(null);
  const route = props.visible ? threadDetailsPath(props.environmentId, props.threadId) : null;
  const fail = useStableCallback(() => setFailure({ route }));
  const retry = useCallback(() => {
    setFailure(null);
    setRevision((value) => value + 1);
  }, []);
  if (failure && route !== failure.route) {
    if (route === null) setFailure({ route: null });
    else retry();
  }
  if (failure && route === null) return null;
  return (
    <ThreadDetailsSurface
      key={revision}
      {...props}
      error={failure !== null}
      onFailure={fail}
      onRetry={retry}
    />
  );
}
function ThreadDetailsSurface(
  props: DetailsProps & {
    readonly error: boolean;
    readonly onFailure: () => void;
    readonly onRetry: () => void;
  },
) {
  const gt = useGT();
  const locale = useLocale();
  const insets = useSafeAreaInsets();
  const embed = useMagpieEmbed(props.environmentId);
  const canvas = useMagpieCanvasColor();
  const { themeAppearance } = useAppearancePreferences();
  const motion = useMagpiePanelMotion(props.visible, -12);
  const surface = useRef<ViewInstance>(null);
  const web = useRef<WebView<object>>(null);
  const preparing = useRef<Promise<string> | null>(null);
  const retired = useRef(false);
  const ready = useRef<string | null>(null);
  const loadingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearLoadingTimer = useCallback(() => {
    if (loadingTimer.current !== null) clearTimeout(loadingTimer.current);
    loadingTimer.current = null;
  }, []);
  const [url, setUrl] = useState<string | null>(null);
  const [readyRoute, setReadyRoute] = useState<string | null>(null);
  const { error, onRetry, onFailure } = props;
  const [mode, setMode] = useState<DetailsViewMode>("details");
  const { environmentId, threadId, visible, active } = props;
  const canCheckLinks = embed.permissions?.actions === true && !embed.permissions.readOnly;
  const [initialRoute] = useState(() => ({
    environmentId,
    threadId,
    hostId: embed.hostId!,
    generation: embed.generation!,
  }));
  const routePath = threadDetailsPath(environmentId, threadId);
  const initialPath = threadDetailsPath(initialRoute.environmentId, initialRoute.threadId);
  if (readyRoute && readyRoute !== routePath) setReadyRoute(null);
  const loading = readyRoute !== routePath;
  const hidden = !motion.presented;
  const fullPage = !loading && (mode === "sheet" || mode === "panel" || mode === "feature");
  const ownsPage = visible && fullPage && !error;
  const keyboardHeight = useKeyboardState((state) => state.height);
  const syncPlacement = useCallback(() => {
    if (!visible || !web.current) return;
    const page = surface.current?.parentElement?.getBoundingClientRect();
    const document = surface.current?.ownerDocument;
    if (!document || !page || page.width <= 0) return;
    const button = document.getElementById(threadDetailsTriggerId(environmentId, threadId));
    const trigger = button?.getBoundingClientRect();
    const header = button?.parentElement?.getBoundingClientRect();
    const root = document.documentElement.getBoundingClientRect();
    const left = Math.max(page.left, root.left + insets.left, header?.left ?? page.left);
    const right = Math.min(page.right, root.right - insets.right, header?.right ?? page.right);
    const panel =
      Platform.OS === "ios" && Platform.isPad
        ? magpieSubagentPaneGeometry(root.width || page.width, page.width)
        : null;
    const placement = {
      width: page.width,
      pad: panel ? true : undefined,
      panelWidth: panel?.split ? panel.width : undefined,
      left: right > left ? left - page.left : insets.left,
      right: right > left ? page.right - right : insets.right,
      anchor: trigger?.width ? trigger.left + trigger.width / 2 - page.left : undefined,
    };
    web.current.injectJavaScript(
      `window.__MAGPIE_WEB_DETAILS__?.setPlacement(${JSON.stringify(placement)});true;`,
    );
  }, [visible, environmentId, threadId, insets.left, insets.right]);
  const syncVisibility = useCallback(() => {
    if (visible) {
      syncPlacement();
      web.current?.injectJavaScript(
        `window.__MAGPIE_WEB_DETAILS__?.refreshVisible(${JSON.stringify(routePath)},${canCheckLinks});true;`,
      );
    } else if (hidden && active && ready.current !== routePath) {
      web.current?.injectJavaScript(
        `window.__MAGPIE_WEB_DETAILS__?.prewarm(${JSON.stringify(routePath)});true;`,
      );
    } else if (hidden) {
      web.current?.injectJavaScript("window.__MAGPIE_WEB_DETAILS__?.pause();true;");
    }
  }, [routePath, hidden, visible, active, canCheckLinks, syncPlacement]);
  const fail = () => {
    if (retired.current) return;
    clearLoadingTimer();
    onFailure();
  };
  const startLoadingTimer = useCallback(() => {
    clearLoadingTimer();
    if (visible && ready.current !== routePath && !error) {
      const switched = routePath !== initialPath;
      loadingTimer.current = setTimeout(
        () => {
          loadingTimer.current = null;
          if (switched) onRetry();
          else onFailure();
        },
        switched ? 5000 : 20000,
      );
    }
  }, [clearLoadingTimer, visible, error, routePath, initialPath, onRetry, onFailure]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Only a visible native surface owns a readiness deadline; background prewarming must not time out.
  useEffect(() => {
    if (ownsPage) {
      const bridge = getMagpieOmniBridge();
      void bridge?.setSessionWebPanelVisible?.(true);
      return () => {
        void bridge?.setSessionWebPanelVisible?.(false);
      };
    }
    startLoadingTimer();
    return clearLoadingTimer;
  }, [ownsPage, startLoadingTimer, clearLoadingTimer]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Acquires a native generation-scoped surface and ignores its response after unmount.
  useEffect(() => {
    let mounted = true;
    retired.current = false;
    if (!preparing.current) {
      preparing.current = prepareThreadDetailsSurface(
        initialRoute.environmentId,
        initialRoute.threadId,
        initialRoute,
      );
    }
    void preparing.current.then(
      (value) => {
        if (mounted) setUrl(value);
      },
      () => {
        if (mounted) onFailure();
      },
    );
    return () => {
      mounted = false;
      retired.current = true;
      if (loadingTimer.current !== null) clearTimeout(loadingTimer.current);
    };
  }, [initialRoute, onFailure]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps the loaded web document theme synchronized with native appearance.
  useEffect(() => {
    web.current?.injectJavaScript(detailsThemeScript(themeAppearance, locale));
  }, [themeAppearance, locale]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Updates the retained web document route without reloading its module graph.
  useEffect(() => {
    if (ready.current !== routePath) ready.current = null;
    if (web.current && active && hidden && !visible && !ready.current) {
      // Skip transient selections. A tap bypasses this delay and resumes the same document.
      web.current.injectJavaScript("window.__MAGPIE_WEB_DETAILS__?.pause();true;");
      const timer = setTimeout(syncVisibility, 250);
      return () => clearTimeout(timer);
    }
    syncVisibility();
  }, [syncVisibility, routePath, active, hidden, visible]);
  return (
    <Animated.View
      ref={surface}
      onLayout={syncPlacement}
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
        paddingBottom: Math.max(
          insets.bottom,
          embed.bottomTabInset,
          ownsPage && mode === "panel" && Platform.OS === "ios" ? keyboardHeight : 0,
        ),
        zIndex: motion.presented ? 25 : -1,
        paddingTop: fullPage ? insets.top : 0,
        backgroundColor: mode === "panel" && fullPage ? canvas : "transparent",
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
            automaticallyAdjustContentInsets={false}
            contentInsetAdjustmentBehavior="never"
            bounces={false}
            allowsBackForwardNavigationGestures={false}
            scrollEnabled={mode !== "details"}
            incognito
            sharedCookiesEnabled={false}
            thirdPartyCookiesEnabled={false}
            javaScriptCanOpenWindowsAutomatically={false}
            setSupportMultipleWindows={false}
            injectedJavaScriptBeforeContentLoaded={
              detailsThemeScript(themeAppearance, locale) + detailsCoordinatorScript(initialPath)
            }
            onShouldStartLoadWithRequest={(request) => {
              if (allowsDetailsNavigation(request.url, url)) return true;
              if (visible && /^https:\/\//i.test(request.url)) props.onOpenExternal?.(request.url);
              return false;
            }}
            onMessage={(event) => {
              if (retired.current) return;
              const state = parseDetailsViewState(event.nativeEvent.data);
              if (state && "type" in state) {
                if (state.type === "handoff") {
                  if (visible && state.route === routePath) {
                    clearLoadingTimer();
                    props.onClose();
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
                if ((state.route ?? initialPath) !== routePath) return;
                if (!visible && (!active || state.mode !== "details")) return;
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
              if (retired.current) return;
              clearLoadingTimer();
              ready.current = null;
              setReadyRoute(null);
              startLoadingTimer();
            }}
            onLoadEnd={() => {
              if (retired.current) return;
              // WebKit may replace the initial document during the one-use loopback redirect.
              web.current?.injectJavaScript(
                detailsThemeScript(themeAppearance, locale) + detailsCoordinatorScript(routePath),
              );
              syncVisibility();
              startLoadingTimer();
            }}
            onError={fail}
            onHttpError={fail}
            onContentProcessDidTerminate={fail}
          />
        ) : null}
        {visible && !loading && !error && mode === "details" && canCheckLinks ? (
          <LinkedMachinePreview
            environmentId={EnvironmentId.make(environmentId)}
            route={routePath}
            web={web}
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
                  <Pressable accessibilityLabel={gt`Retry`} onPress={onRetry}>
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
