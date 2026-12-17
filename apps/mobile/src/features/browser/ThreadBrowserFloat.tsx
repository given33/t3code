import { useIsFocused } from "@react-navigation/native";
import { useAtom } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { PreviewStreamControl } from "@t3tools/client-runtime/preview/server-browser-stream";
import {
  AuthPreviewOperateScope,
  type EnvironmentId,
  type PreviewSessionSnapshot,
  type ThreadId,
} from "@t3tools/contracts";
import { previewPdfAssetUrl } from "@t3tools/shared/preview";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import Animated, { FadeIn, FadeOut, ReduceMotion } from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { useAppForeground } from "../../lib/appState";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { browserTabTitle } from "./browserTabs";
import { previewWatchingLabel, PreviewStreamWebView } from "./PreviewStreamWebView";
import {
  dismissedBrowserRevealsAtom,
  nextBrowserReveal,
  useThreadServerBrowserTabs,
} from "../../state/preview";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";

const PLAYER_LONG_SIDE = 184;
const PLAYER_ENTERING = FadeIn.duration(180).reduceMotion(ReduceMotion.System);
const PLAYER_EXITING = FadeOut.duration(120).reduceMotion(ReduceMotion.System);

export function ThreadBrowserFloat(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** Whether the environment serves browser tabs. */
  readonly enabled: boolean;
  readonly top: number;
  readonly onOpen: (tabId: string, takeControl?: boolean) => void;
}) {
  // Read here rather than by the thread screen, so a list read re-renders only the float.
  const { tabs, loaded } = useThreadServerBrowserTabs(props);
  const [tabId, setTabId] = useState<string | null>(null);
  const threadKey = scopedThreadKey(props);
  const [dismissed, dismiss] = useAtom(dismissedBrowserRevealsAtom);
  const [seen, setSeen] = useState<{
    readonly tabs: ReadonlyArray<PreviewSessionSnapshot>;
    readonly reveals: ReadonlyMap<string, string | undefined>;
  } | null>(null);
  if (loaded && seen?.tabs !== tabs) {
    setSeen({
      tabs,
      reveals: new Map(
        tabs.filter((tab) => tab.reveal).map((tab) => [tab.tabId, tab.revealRequest?.id]),
      ),
    });
    const opened = nextBrowserReveal(tabs, seen?.reveals, dismissed.get(threadKey));
    if (opened) setTabId(opened.tabId);
    else if (tabId && !tabs.some((tab) => tab.tabId === tabId && tab.reveal)) setTabId(null);
  }
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const tab = tabs.find((entry) => entry.tabId === tabId) ?? null;
  const onOpen = props.onOpen;
  const close = () => {
    if (seen) dismiss((current) => new Map(current).set(threadKey, seen.reveals));
    setTabId(null);
  };
  if (!tab || !focused) return null;
  return (
    <FloatingBrowserPlayer
      key={tab.tabId}
      environmentId={props.environmentId}
      threadId={props.threadId}
      tab={tab}
      live={foreground}
      top={props.top}
      onOpen={() => onOpen(tab.tabId)}
      onTakeControl={() => onOpen(tab.tabId, true)}
      onClose={close}
    />
  );
}

function FloatingBrowserPlayer(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly tab: PreviewSessionSnapshot;
  readonly live: boolean;
  readonly top: number;
  readonly onOpen: () => void;
  readonly onTakeControl: () => void;
  readonly onClose: () => void;
}) {
  const { themeVariables } = useAppearancePreferences();
  const gt = useGT();
  const resolveMessage = useMessages();
  const prepared = usePreparedConnection(props.environmentId);
  const mayOperate = useEnvironmentScope(props.environmentId, AuthPreviewOperateScope);
  const [control, setControl] = useState<PreviewStreamControl | null>(null);
  const [streaming, setStreaming] = useState(false);
  const httpBaseUrl = Option.isSome(prepared) ? prepared.value.httpBaseUrl : null;
  const [viewport, setViewport] = useState<{ width: number; height: number } | null>(null);
  const aspect = Math.min(Math.max(viewport ? viewport.width / viewport.height : 16 / 10, 0.5), 2);
  const width = PLAYER_LONG_SIDE;
  const height = Math.min(PLAYER_LONG_SIDE, Math.round(width / aspect));
  const background = themeVariables["--color-sheet-solid"];
  return (
    <Animated.View
      entering={PLAYER_ENTERING}
      exiting={PLAYER_EXITING}
      className="absolute right-3 z-20 overflow-hidden rounded-2xl border border-border shadow-md shadow-black/20"
      style={{ top: props.top, width, backgroundColor: background }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Open browser, ${{ title: browserTabTitle(props.tab, resolveMessage) }}`}
        accessibilityHint={gt`Opens the browser tab full screen`}
        onPress={props.onOpen}
        style={{ height }}
      >
        <View pointerEvents="none" className="flex-1">
          <PreviewStreamWebView
            environmentId={props.environmentId}
            threadId={props.threadId}
            tabId={props.tab.tabId}
            pdfUri={
              props.tab.navStatus._tag === "Success"
                ? previewPdfAssetUrl(props.tab.navStatus.url, httpBaseUrl)
                : null
            }
            interactive={false}
            background={background}
            compact
            paused={!props.live}
            onViewport={setViewport}
            onControl={setControl}
            onStreamingChange={setStreaming}
            onGone={props.onClose}
          />
        </View>
      </Pressable>
      {streaming && control ? (
        <View className="min-h-11 flex-row items-center gap-1 border-t border-border px-2">
          <AppText className="flex-1 text-xs text-foreground-muted" numberOfLines={2}>
            {previewWatchingLabel(control, mayOperate, resolveMessage)}
          </AppText>
          {mayOperate && control.controller !== "another-viewer" ? (
            <Pressable
              accessibilityRole="button"
              className="min-h-11 justify-center px-1"
              onPress={props.onTakeControl}
            >
              <AppText className="text-xs font-semibold text-accent">{gt`Take control`}</AppText>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Close floating preview`}
        hitSlop={8}
        onPress={props.onClose}
        className="absolute right-1.5 top-1.5 size-6 items-center justify-center rounded-full bg-black/55"
      >
        <SymbolView name="xmark" size={11} tintColor="#ffffff" type="monochrome" />
      </Pressable>
    </Animated.View>
  );
}
