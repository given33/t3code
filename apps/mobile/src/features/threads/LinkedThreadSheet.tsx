import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { offersUnifiedMirror } from "@t3tools/client-runtime/link-request";
import {
  isLinkedThreadWorking,
  linkedThreadFailure,
  projectMirroredThreadToProjection,
  restoreHandoffTimeline,
  type LinkedThreadFailure,
  type LinkedThreadTarget,
} from "@t3tools/client-runtime/linked-thread";
import {
  toolCallLines,
  turnItemDetailRevision,
  turnItemOutputText,
} from "@t3tools/client-runtime/work-log/item-detail";
import {
  INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE,
  transitionThreadHistoryAutoLoad,
  type ThreadHistoryAutoLoadState,
} from "@t3tools/client-runtime/state/threads";
import {
  EnvironmentId,
  isThreadMoveMessage,
  type RunId,
  ThreadId,
  type UnifiedMirrorHandoffHop,
} from "@t3tools/contracts";
import { T, useGT, useLocale, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type * as React from "react";
import { AppState, Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useEnvironments } from "../../state/environments";
import {
  buildThreadFeed,
  createThreadFeedCache,
  deriveThreadFeedPresentation,
  formatItemFullDetail,
  workEntryRowLabel,
  type ThreadFeedActivity,
  type ThreadFeedEntry,
} from "@t3tools/client-runtime/work-log/thread-feed";
import { useConnectLinkedEnvironment, useLinkedThreadView } from "../../state/linkedThread";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { useEnvironmentQuery } from "../../state/query";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { deriveThreadWorkLogSizing } from "../../lib/layout";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { resolveWorkEntryToolPresentation } from "@t3tools/client-runtime/work-log/presentation";
import {
  CommandCodeText,
  ThreadDisclosureChevron,
  ThreadWorkGroupToggle,
  WorkLogIcon,
  workRowSymbolName,
} from "./thread-work-log";
import {
  WorkLogBlock,
  WorkLogIconSlot,
  WorkLogLabel,
  WorkLogPressable,
  WorkLogRows,
} from "./work-log-layout";
import type { LinkedThreadRouteParams } from "./linkedThreadRoute";
import { ReadOnlyComposerBar } from "./ReadOnlyComposerBar";
import { ResumableExecutionCard } from "./ResumableExecutionCard";
import { ThreadMovedDivider } from "./thread-handoff-row";
import { ThreadInspectorHeader, type ThreadInspectorPresentation } from "./thread-inspector-header";
import { useOpenLinkedThread } from "./useOpenLinkedThread";

function toggleExpanded<Key extends string>(previous: ReadonlySet<Key>, id: Key) {
  const next = new Set(previous);
  if (!next.delete(id)) next.add(id);
  return next;
}

function ActivityRow(props: {
  readonly activity: ThreadFeedActivity;
  readonly target: LinkedThreadTarget;
  readonly mirrored: boolean;
}) {
  const { activity, target } = props;
  const gt = useGT();
  const messages = useMessages();
  const { themeAppearance } = useAppearancePreferences();
  const color = useMarkdownPreviewStyles().nativeTextStyle.mutedColor;
  const [open, setOpen] = useState(false);
  const row = activity.projectedItem;
  const saved = props.mirrored || row.item.id.startsWith("thread-import:history:");
  // The stream leaves long output out; an open row reads its item in full through the link.
  const fetched = useEnvironmentQuery(
    open && activity.fetchesDetail && !saved
      ? peerLinkEnvironment.threadItem({
          environmentId: target.viaEnvironmentId,
          input: {
            environmentId: target.environmentId,
            threadId: row.sourceThreadId,
            itemId: row.sourceItemId,
            revision: turnItemDetailRevision(row.item),
          },
        })
      : null,
  );
  const fetchedItem = fetched.data?.item ?? null;
  const shownItem = fetchedItem ?? row.item;
  // A command or tool call reads as what was called, as on the thread screen; only an item with
  // no call to show falls back to its full detail.
  const call = !open
    ? null
    : shownItem.type === "command_execution"
      ? toolCallLines({ command: shownItem.input })
      : shownItem.type === "dynamic_tool"
        ? toolCallLines({ args: shownItem.input })
        : shownItem.type === "file_search"
          ? toolCallLines({ args: { pattern: shownItem.pattern } })
          : shownItem.type === "web_search"
            ? toolCallLines({ args: { query: shownItem.patterns?.join(", ") } })
            : null;
  const callText = call
    ? (call.command ??
      call.args?.map(({ key, text }) => `${key}: ${text}`).join("\n") ??
      call.argsText)
    : null;
  const body = !open
    ? null
    : call
      ? callText
      : shownItem.type === "reasoning"
        ? shownItem.text
        : shownItem.type === "file_change" && shownItem.diffStr
          ? shownItem.diffStr
          : fetchedItem
            ? formatItemFullDetail(row, fetchedItem)
            : (activity.getFullDetail() ?? activity.detail);
  const output = !open
    ? null
    : saved || !activity.fetchesDetail
      ? turnItemOutputText(row.item)
      : fetchedItem
        ? (turnItemOutputText(fetchedItem) ?? gt`No output.`)
        : fetched.error
          ? gt`Couldn't load output: ${{ error: fetched.error }}`
          : fetched.data
            ? gt`Output is no longer available.`
            : gt`Loading output…`;
  const expandable =
    activity.canExpand || Boolean(saved && row.item.type === "dynamic_tool" && row.item.output);
  const icon =
    row.item.type === "reasoning"
      ? "brain"
      : (resolveWorkEntryToolPresentation(activity.workEntry, undefined, messages)?.icon ??
        workRowSymbolName(activity.icon));
  const label =
    activity.groupStandIn?.label ?? workEntryRowLabel(activity.workEntry, open, messages);
  return (
    <View>
      <WorkLogPressable
        accessibilityRole={expandable ? "button" : undefined}
        accessibilityLabel={label}
        accessibilityState={expandable ? { expanded: open } : undefined}
        disabled={!expandable}
        onPress={() => setOpen(!open)}
      >
        <WorkLogIconSlot>
          <WorkLogIcon icon={icon} color={color} />
        </WorkLogIconSlot>
        <WorkLogLabel tone={activity.status === "failure" ? "danger" : "default"}>
          {label}
        </WorkLogLabel>
        {expandable ? (
          <ThreadDisclosureChevron
            expanded={open}
            collapsedDirection="down"
            size={11}
            tintColor={color}
          />
        ) : null}
      </WorkLogPressable>
      {body ? (
        <View className="pb-1 pt-0.5">
          {call?.command ? (
            <CommandCodeText command={call.command} theme={themeAppearance} />
          ) : (
            <Text selectable className="font-mono text-xs text-foreground-muted">
              {body}
            </Text>
          )}
        </View>
      ) : null}
      {output && output !== body ? (
        <ScrollView nestedScrollEnabled directionalLockEnabled className="max-h-60 pb-1">
          <Text selectable className="font-mono text-2xs leading-normal text-foreground-muted">
            {output}
          </Text>
        </ScrollView>
      ) : null}
      {open && fetched.error ? (
        <View className="mt-1.5 self-start">
          <Button size="compact" tone="secondary" label={gt`Try again`} onPress={fetched.refresh} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * One entry of the thread's feed, as the thread screen's own feed model has it. Only reading
 * rows are drawn: what needs the thread's environment (files, visuals, apps) is left out.
 */
function LinkedThreadEntry(props: {
  readonly entry: ThreadFeedEntry;
  readonly target: LinkedThreadTarget;
  readonly mirrored: boolean;
  readonly history: readonly UnifiedMirrorHandoffHop[] | undefined;
  readonly toggleRun: (id: RunId) => void;
  readonly toggleGroup: (id: string) => void;
  readonly rowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
}) {
  const { entry } = props;
  const styles = useMarkdownPreviewStyles();
  const { themeAppearance } = useAppearancePreferences();
  const iconColor = styles.nativeTextStyle.mutedColor;
  if (entry.type === "run-fold") {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: entry.expanded }}
        hitSlop={4}
        className="min-h-11 min-w-0 flex-row items-center gap-2"
        onPress={() => props.toggleRun(entry.runId)}
      >
        <Text
          numberOfLines={1}
          className="shrink font-t3-medium text-sm tabular-nums text-foreground-muted"
        >
          {entry.label}
        </Text>
        <ThreadDisclosureChevron
          expanded={entry.expanded}
          collapsedDirection="right"
          size={15}
          tintColor={iconColor}
        />
      </Pressable>
    );
  }
  if (entry.type === "work-toggle") {
    return (
      <ThreadWorkGroupToggle
        {...entry}
        environmentId={props.target.environmentId}
        rowSizing={props.rowSizing}
        iconSubtleColor={iconColor}
        themeAppearance={themeAppearance}
        onToggle={() => props.toggleGroup(entry.groupId)}
      />
    );
  }
  if (entry.type === "activity-group") {
    return (
      <WorkLogBlock continues={entry.continuesWorkLog}>
        <WorkLogRows>
          {entry.activities.map((activity) => (
            <ActivityRow
              key={activity.id}
              activity={activity}
              target={props.target}
              mirrored={props.mirrored}
            />
          ))}
        </WorkLogRows>
      </WorkLogBlock>
    );
  }
  // A message the agent sent with a tool reads as its own words, as on the thread screen.
  if (entry.type === "sent-message") {
    return <SelectableMarkdownText markdown={entry.text} textStyle={styles.nativeTextStyle} />;
  }
  if (entry.type !== "message") return null;
  if (entry.message.role === "user" && isThreadMoveMessage(entry.message)) {
    return (
      <ThreadMovedDivider
        messageId={entry.message.id}
        handoffHistory={props.history}
        fromEnvironmentId={entry.message.linkedSender?.environmentId}
        toEnvironmentId={props.target.environmentId}
        iconColor={styles.nativeTextStyle.mutedColor}
      />
    );
  }
  if (entry.message.text.trim() === "") return null;
  return entry.message.role === "user" ? (
    <View className="max-w-[88%] self-end rounded-2xl bg-user-bubble px-3.5 py-2.5">
      <Text selectable className="text-sm text-user-bubble-foreground">
        {entry.message.text}
      </Text>
    </View>
  ) : (
    <SelectableMarkdownText markdown={entry.message.text} textStyle={styles.nativeTextStyle} />
  );
}

function FailureCard(props: {
  readonly failure: LinkedThreadFailure;
  readonly stale: boolean;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  return (
    <View
      accessibilityLiveRegion="polite"
      className="gap-1 rounded-2xl border border-danger-border bg-danger px-3.5 py-3"
    >
      <Text className="font-t3-medium text-sm text-danger-foreground">{props.failure.title}</Text>
      <Text className="text-sm text-danger-foreground">
        {props.failure.detail}
        {props.stale ? ` ${gt`Showing what was read before.`}` : ""}
      </Text>
      {props.failure.retryable ? (
        <View className="mt-2 self-start">
          <Button size="compact" tone="secondary" label={gt`Try again`} onPress={props.onRetry} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * Stands where a composer would: the thread takes no messages from here. `action` is the one way
 * forward it offers, and `notice` what came of it.
 */
function LinkedThreadComposer(props: {
  /** The linked environment the thread is on. */
  readonly label: string;
  /** The environment that reads it. */
  readonly via: string;
  readonly working: boolean;
  readonly mirrorOwner: string | null;
  readonly action?: React.ReactNode;
  readonly notice?: React.ReactNode;
}) {
  const { label, via } = props;
  const gt = useGT();
  return (
    <>
      {props.notice}
      <ReadOnlyComposerBar>
        <View accessible className="min-w-0 flex-1 gap-0.5">
          <Text numberOfLines={1} className="font-t3-bold text-sm text-foreground">
            {props.mirrorOwner !== null ? <T>Offline mirror · Read-only</T> : <T>Read-only</T>}
          </Text>
          <Text numberOfLines={1} className="font-sans text-xs text-foreground-secondary">
            {props.mirrorOwner !== null
              ? gt`Execution machine: ${{ label: props.mirrorOwner }}`
              : props.working
                ? gt`On ${{ label }} via ${{ via }} · Working`
                : gt`On ${{ label }} via ${{ via }}`}
          </Text>
        </View>
        {props.action}
      </ReadOnlyComposerBar>
    </>
  );
}

const subscribeAppState = (onChange: () => void) => {
  const subscription = AppState.addEventListener("change", onChange);
  return () => subscription.remove();
};
const appIsActive = () => AppState.currentState === "active";
const nowTimestampMs = () => performance.now();

/**
 * A linked environment's thread, read through the environment this app is connected to. The app
 * never connects to the linked one, so the view only reads. It shows in the inspector, where
 * `presentation` maximizes it, or as its own screen, where `presentation` closes it.
 */
export function LinkedThreadView(props: {
  readonly target: LinkedThreadTarget;
  /** Closes the screen by going back when absent. */
  readonly presentation?: ThreadInspectorPresentation;
}) {
  const { target } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const navigation = useNavigation();
  const presentation = props.presentation ?? { onClose: () => navigation.goBack() };
  const inInspector = "onMaximize" in presentation;
  const insets = useSafeAreaInsets();
  const { environments } = useEnvironments();
  const host = environments.find(
    (environment) => environment.environmentId === target.viaEnvironmentId,
  );
  const via = host?.label ?? gt`this environment`;
  // The stream runs only while this screen is the one being looked at.
  const focused = useIsFocused();
  const appActive = useSyncExternalStore(subscribeAppState, appIsActive);
  const { view, error, retry } = useLinkedThreadView(target, focused && appActive);
  const live = view?.thread.projection ?? null;
  const mirror = useEnvironmentQuery(
    focused &&
      appActive &&
      live === null &&
      error !== null &&
      host?.connection.phase === "connected" &&
      offersUnifiedMirror(host.serverConfig)
      ? peerLinkEnvironment.mirroredThread({
          environmentId: target.viaEnvironmentId,
          input: { environmentId: target.environmentId, threadId: target.threadId },
        })
      : null,
  );
  const record = mirror.data?.thread?.deletedAt === null ? mirror.data.thread : null;
  const projection = useMemo(
    () => live ?? (record ? projectMirroredThreadToProjection(record) : null),
    [live, record],
  );
  const mirrorOwner =
    record === null
      ? null
      : record.ownerEnvironmentId === record.sourceEnvironmentId
        ? record.sourceEnvironmentLabel
        : (environments.find(
            (environment) => environment.environmentId === record.ownerEnvironmentId,
          )?.label ??
          record.handoffHistory.findLast((hop) => hop.toEnvironmentId === record.ownerEnvironmentId)
            ?.toLabel ??
          record.ownerEnvironmentId);
  const label = target.label;
  const failure =
    error === null || record || mirror.isPending
      ? null
      : linkedThreadFailure(error, { via, label }, m);
  const [feedCache] = useState(() => createThreadFeedCache());
  const [expandedRuns, setExpandedRuns] = useState<ReadonlySet<RunId>>(() => new Set());
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(() => new Set());
  const { appearance } = useAppearancePreferences();
  const { fontScale } = useWindowDimensions();
  const rowSizing = deriveThreadWorkLogSizing({ baseFontSize: appearance.baseFontSize, fontScale });
  const rawFeed = useMemo(
    () =>
      projection === null
        ? []
        : buildThreadFeed(restoreHandoffTimeline(projection.visibleTurnItems), {
            attempts: projection.attempts,
            nodes: projection.nodes,
            cache: feedCache,
            resolve: m,
            locale,
          }),
    [projection, feedCache, m, locale],
  );
  const feed = useMemo(
    () =>
      deriveThreadFeedPresentation(
        rawFeed,
        null,
        expandedRuns,
        expandedGroups,
        null,
        false,
        feedCache,
        undefined,
        m,
        locale,
      ),
    [rawFeed, expandedRuns, expandedGroups, feedCache, m, locale],
  );
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  // Follows new items only while the reader is already at the end.
  const atEnd = useRef(true);
  const showHistoryError =
    view !== null && view.thread.historyCursor !== null && view.history.failed;
  const lastLayoutHadHistoryError = useRef(false);
  const linkedThreadKey = `${target.viaEnvironmentId}:${target.environmentId}:${target.threadId}`;
  const historyAutoLoadRef = useRef<ThreadHistoryAutoLoadState>(
    INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE,
  );
  const autoLoadKeyRef = useRef(linkedThreadKey);
  const isDraggingRef = useRef(false);
  const hasInitializedScrollRef = useRef(false);
  const previousFeedStartIdRef = useRef<string | null>(null);
  const previousHistoryCursorRef = useRef<string | null>(null);
  const contentInsetsRef = useRef({ top: 0, bottom: 0 });
  const autoLoadSettleFrameRef = useRef<number | null>(null);
  const scrollMetricsRef = useRef({ scrollOffset: 0, viewportSize: 0, contentSize: 0 });
  const cancelAutoLoadSettleFrame = () => {
    if (autoLoadSettleFrameRef.current !== null) {
      cancelAnimationFrame(autoLoadSettleFrameRef.current);
      autoLoadSettleFrameRef.current = null;
    }
  };
  const dispatchHistoryAutoLoad = (
    type: "scroll" | "intent-up" | "sync" | "layout-settled",
    metrics?: {
      readonly scrollOffset: number;
      readonly viewportSize: number;
      readonly contentSize: number;
    },
  ) => {
    if (view === null || projection === null) return;
    if (view.thread.historyCursor === null && historyAutoLoadRef.current.phase === "idle") {
      return;
    }
    const currentMetrics = metrics ?? scrollMetricsRef.current;
    const next = transitionThreadHistoryAutoLoad(historyAutoLoadRef.current, {
      type,
      viewport: {
        scrollOffset: currentMetrics.scrollOffset,
        viewportSize: currentMetrics.viewportSize,
        contentSize: currentMetrics.contentSize,
        timestampMs: nowTimestampMs(),
        suppressed: !hasInitializedScrollRef.current,
      },
      boundary: {
        hasMoreHistory: view.thread.historyCursor !== null,
        loading: view.history.loading,
        error: showHistoryError ? "failed" : null,
        leadingItemId: view.thread.historyCursor ?? feed[0]?.id ?? null,
        gaps: [],
      },
    });
    historyAutoLoadRef.current = next.state;
    if (next.effect?.type === "load" && next.effect.target.kind === "top") {
      atEnd.current = false;
      view.loadEarlier();
    }
  };
  const dispatchSettledFromEffect = useEffectEvent(() => {
    if (historyAutoLoadRef.current.phase === "settling") {
      dispatchHistoryAutoLoad("layout-settled");
    }
  });
  const syncLinkedHistoryEffect = useEffectEvent(
    (snapshot: {
      readonly threadKey: string;
      readonly hasMoreHistory: boolean;
      readonly loading: boolean;
      readonly failed: boolean;
      readonly leadingItemId: string | null;
    }) => {
      if (autoLoadKeyRef.current !== snapshot.threadKey) {
        autoLoadKeyRef.current = snapshot.threadKey;
        isDraggingRef.current = false;
        hasInitializedScrollRef.current = false;
        previousFeedStartIdRef.current = null;
        previousHistoryCursorRef.current = null;
        contentInsetsRef.current = { top: 0, bottom: 0 };
        cancelAutoLoadSettleFrame();
        atEnd.current = true;
        scrollMetricsRef.current = { scrollOffset: 0, viewportSize: 0, contentSize: 0 };
        historyAutoLoadRef.current = transitionThreadHistoryAutoLoad(historyAutoLoadRef.current, {
          type: "reset",
        }).state;
      }
      dispatchHistoryAutoLoad("sync");
      if (historyAutoLoadRef.current.phase === "settling") {
        cancelAutoLoadSettleFrame();
        autoLoadSettleFrameRef.current = requestAnimationFrame(() => {
          autoLoadSettleFrameRef.current = null;
          dispatchSettledFromEffect();
        });
      } else {
        cancelAutoLoadSettleFrame();
      }
    },
  );
  const historyHasMore = view?.thread.historyCursor != null;
  const historyLoading = view?.history.loading ?? false;
  const historyLeadingItemId = view?.thread.historyCursor ?? feed[0]?.id ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs the imperative scroll history auto-loader with linked thread history changes
  useEffect(
    () =>
      syncLinkedHistoryEffect({
        threadKey: linkedThreadKey,
        hasMoreHistory: historyHasMore,
        loading: historyLoading,
        failed: showHistoryError,
        leadingItemId: historyLeadingItemId,
      }),
    [historyHasMore, historyLeadingItemId, historyLoading, linkedThreadKey, showHistoryError],
  );
  const working = projection !== null && isLinkedThreadWorking(projection);
  const connection = useConnectLinkedEnvironment(target);
  const connectState = connection.state;
  const openThread = useOpenLinkedThread();
  const shown = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records unmount, so a connect that resolves after the view is gone navigates nowhere
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
      if (autoLoadSettleFrameRef.current !== null) {
        cancelAnimationFrame(autoLoadSettleFrameRef.current);
        autoLoadSettleFrameRef.current = null;
      }
    };
  }, []);
  const connect = async () => {
    const outcome = await connection.connect();
    if (outcome.type === "unreachable" || !shown.current) return;
    // The read-only view gives way either way: the thread opens where the app is now connected,
    // or the add-environment screen takes its place. In the inspector the thread replaces it there.
    if (outcome.type === "connected") {
      if (!inInspector) navigation.goBack();
      openThread({ environmentId: target.environmentId, threadId: target.threadId });
      return;
    }
    if (inInspector) navigation.navigate("ConnectionsNew", { linked: target.environmentId });
    else {
      navigation.dispatch(StackActions.replace("ConnectionsNew", { linked: target.environmentId }));
    }
  };
  return (
    <View collapsable={false} className={inInspector ? "flex-1 bg-screen" : "flex-1 bg-sheet"}>
      <ThreadInspectorHeader
        {...presentation}
        title={projection?.thread.title || target.title || gt`Thread on ${{ label }}`}
      />
      <ScreenContent>
        <ScrollView
          ref={scroll}
          nestedScrollEnabled
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="gap-3 px-5 pb-3 pt-3"
          // An earlier page lands above what is being read without moving it.
          maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
          scrollEventThrottle={16}
          onLayout={({ nativeEvent }) => {
            scrollMetricsRef.current = {
              ...scrollMetricsRef.current,
              viewportSize: Math.max(0, nativeEvent.layout.height - contentInsetsRef.current.top),
            };
          }}
          onScrollBeginDrag={() => {
            isDraggingRef.current = true;
            hasInitializedScrollRef.current = true;
          }}
          onScrollEndDrag={() => {
            isDraggingRef.current = false;
          }}
          onScroll={({ nativeEvent }) => {
            const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
            const topInset = nativeEvent.contentInset?.top ?? 0;
            const bottomInset = nativeEvent.contentInset?.bottom ?? 0;
            contentInsetsRef.current = { top: topInset, bottom: bottomInset };
            const scrollOffset = contentOffset.y + topInset;
            const previousOffset = scrollMetricsRef.current.scrollOffset;
            const scrollingUp = isDraggingRef.current && scrollOffset < previousOffset - 1;
            const metrics = {
              scrollOffset,
              viewportSize: Math.max(0, layoutMeasurement.height - topInset),
              contentSize: contentSize.height + bottomInset,
            };
            scrollMetricsRef.current = metrics;
            if (scrollingUp) {
              atEnd.current = false;
            } else if (
              historyAutoLoadRef.current.phase === "idle" ||
              historyAutoLoadRef.current.phase === "paused-error"
            ) {
              atEnd.current =
                contentSize.height + bottomInset - layoutMeasurement.height - contentOffset.y < 80;
            }
            if (view?.thread.historyCursor == null && historyAutoLoadRef.current.phase === "idle") {
              return;
            }
            dispatchHistoryAutoLoad(
              isDraggingRef.current && scrollOffset < -1 ? "intent-up" : "scroll",
              metrics,
            );
          }}
          onContentSizeChange={(_contentWidth, contentHeight) => {
            scrollMetricsRef.current = {
              ...scrollMetricsRef.current,
              contentSize: contentHeight + contentInsetsRef.current.bottom,
            };
            if (projection === null) return;
            const firstFeedId = feed[0]?.id ?? null;
            const currentHistoryCursor = view?.thread.historyCursor ?? null;
            const historyPrepended =
              (previousFeedStartIdRef.current !== null &&
                firstFeedId !== null &&
                firstFeedId !== previousFeedStartIdRef.current) ||
              (previousHistoryCursorRef.current !== null &&
                currentHistoryCursor !== previousHistoryCursorRef.current);
            previousFeedStartIdRef.current = firstFeedId;
            previousHistoryCursorRef.current = currentHistoryCursor;
            // A page error can resize the top of a short feed whose reader is also near the end.
            const historyErrorChanged = lastLayoutHadHistoryError.current !== showHistoryError;
            lastLayoutHadHistoryError.current = showHistoryError;
            if (historyAutoLoadRef.current.phase === "settling") {
              cancelAutoLoadSettleFrame();
              autoLoadSettleFrameRef.current = requestAnimationFrame(() => {
                autoLoadSettleFrameRef.current = null;
                if (historyAutoLoadRef.current.phase === "settling") {
                  dispatchHistoryAutoLoad("layout-settled");
                }
              });
            }
            if (historyPrepended) {
              atEnd.current = false;
              hasInitializedScrollRef.current = true;
              return;
            }
            if (
              atEnd.current &&
              !historyErrorChanged &&
              (historyAutoLoadRef.current.phase === "idle" ||
                historyAutoLoadRef.current.phase === "paused-error")
            ) {
              scroll.current?.scrollToEnd({ animated: false });
            }
            hasInitializedScrollRef.current = true;
          }}
        >
          {projection === null ? (
            failure === null ? (
              <View className="flex-row items-center gap-2 pt-6">
                <AppActivityIndicator size="small" />
                <Text className="text-sm text-foreground-muted">
                  {gt`Reading from ${{ label }}…`}
                </Text>
              </View>
            ) : (
              <FailureCard failure={failure} stale={false} onRetry={retry} />
            )
          ) : (
            <>
              {view !== null && view.thread.historyCursor !== null ? (
                <View className="flex-row flex-wrap justify-center">
                  <Button
                    size="compact"
                    tone="text"
                    label={gt`Load earlier`}
                    loading={view.history.loading}
                    disabled={view.history.loading}
                    onPress={() => {
                      atEnd.current = false;
                      view.loadEarlier();
                    }}
                  />
                  {showHistoryError ? (
                    <Text
                      accessibilityLiveRegion="polite"
                      accessibilityRole="alert"
                      className="w-full text-center text-xs text-danger-foreground"
                    >
                      {gt`Could not load earlier turns. Try again.`}
                    </Text>
                  ) : null}
                </View>
              ) : null}
              {feed.length === 0 ? (
                <Text className="text-sm text-foreground-muted">
                  <T>Nothing in this thread yet.</T>
                </Text>
              ) : null}
              {feed.map((entry) => (
                <LinkedThreadEntry
                  key={entry.id}
                  entry={entry}
                  target={target}
                  mirrored={record !== null}
                  history={projection.thread.handoffHistory}
                  rowSizing={rowSizing}
                  toggleRun={(id) => setExpandedRuns((previous) => toggleExpanded(previous, id))}
                  toggleGroup={(id) =>
                    setExpandedGroups((previous) => toggleExpanded(previous, id))
                  }
                />
              ))}
              {record ? (
                <ResumableExecutionCard
                  state={record.executionState}
                  pendingApprovals={record.pendingApprovals}
                />
              ) : null}
              {failure === null ? null : <FailureCard failure={failure} stale onRetry={retry} />}
            </>
          )}
        </ScrollView>
        <View
          className="gap-2 px-3 pt-1.5"
          style={{ paddingBottom: Math.max(insets.bottom, 10) + 6 }}
        >
          <LinkedThreadComposer
            label={label}
            via={via}
            working={working}
            mirrorOwner={mirrorOwner}
            action={
              record ? null : (
                <Button
                  tone="secondary"
                  label={gt`Connect to interact`}
                  loading={connectState.phase === "connecting"}
                  onPress={() => void connect()}
                />
              )
            }
            notice={
              connectState.phase === "connecting" ? (
                <Text
                  accessibilityLiveRegion="polite"
                  className="px-2 text-xs text-foreground-muted"
                >
                  {gt`Connecting to ${{ environment: label }}...`}
                </Text>
              ) : connectState.phase === "unreachable" ? (
                <View
                  accessibilityLiveRegion="polite"
                  className="gap-1 rounded-2xl border border-danger-border bg-danger px-3.5 py-3"
                >
                  <Text className="font-t3-medium text-sm text-danger-foreground">
                    {gt`${{ label: connectState.label }} is not reachable from this device`}
                  </Text>
                  <Text className="text-sm text-danger-foreground">
                    <T>
                      Join a network it is on, such as its Tailscale network, and try again. You can
                      keep reading here.
                    </T>
                  </Text>
                </View>
              ) : null
            }
          />
        </View>
      </ScreenContent>
    </View>
  );
}

/** The read-only view as its own screen: a sheet, or the whole screen when maximized from the inspector. */
export function LinkedThreadSheet({ route }: StaticScreenProps<LinkedThreadRouteParams>) {
  const { viaEnvironmentId, environmentId, threadId, label, title } = route.params;
  return (
    <LinkedThreadView
      key={`${viaEnvironmentId}:${environmentId}:${threadId}`}
      target={{
        viaEnvironmentId: EnvironmentId.make(viaEnvironmentId),
        environmentId: EnvironmentId.make(environmentId),
        threadId: ThreadId.make(threadId),
        label,
        title: title ?? null,
      }}
    />
  );
}
