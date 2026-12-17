import type { LegendListRef } from "@legendapp/list/react-native";
import {
  resolveTimelineMinimapMarkIndex,
  resolveTimelineMinimapNavigation,
  resolveTimelineMinimapTopPercent,
  type TimelineMinimapItem,
} from "@t3tools/shared/timelineMinimap";
import { resolveMarkdownMinimapPreview } from "@t3tools/shared/timelineMinimapMarkdown";
import { useGT } from "gt-react-native";
import { memo, useCallback, useMemo, useState, type RefObject } from "react";
import { Pressable, View, type GestureResponderEvent, type ViewInstance } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import Animated, {
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { parseMarkdownDocument } from "../../lib/markdownDocument";
import {
  createHistoryScrub,
  historyWaveWidth,
  HISTORY_RAIL_PADDING,
  threadHistoryRail,
  threadHistoryViewport,
  type threadHistoryGutter,
} from "./ThreadHistoryNavigation.logic";

function stopFeedTouch(event: GestureResponderEvent) {
  event.stopPropagation();
}

const HistoryMark = memo(function HistoryMark({
  index,
  top,
  gutterWidth,
  current,
  visible,
  peak,
  strength,
}: {
  readonly index: number;
  readonly top: number;
  readonly gutterWidth: number;
  readonly current: boolean;
  readonly visible: boolean;
  readonly peak: SharedValue<number>;
  readonly strength: SharedValue<number>;
}) {
  const restingWidth = current ? Math.min(16, gutterWidth / 2 + 4) : 8;
  const opacity = current ? 0.78 : visible ? 0.58 : 0.17;
  const wave = useAnimatedStyle(() => {
    const distance = Math.abs(index - peak.get());
    const intensity = strength.get();
    const width = restingWidth + (historyWaveWidth(distance) - restingWidth) * intensity;
    return {
      transform: [{ scaleX: width / 8 }],
      opacity: opacity + (0.9 - opacity) * intensity * Math.max(0, 1 - distance / 3),
    };
  });
  return (
    <Animated.View
      pointerEvents="none"
      className="bg-foreground"
      style={[
        {
          position: "absolute",
          top,
          right: (gutterWidth - 8) / 2,
          height: 2,
          width: 8,
          transformOrigin: "right center",
          borderRadius: 1,
        },
        wave,
      ]}
    />
  );
});

export function ThreadHistoryNavigation(props: {
  readonly items: readonly TimelineMinimapItem[];
  readonly threadKey: string;
  readonly listRef: RefObject<LegendListRef | null>;
  readonly refreshRef: RefObject<(() => void) | null>;
  readonly gutter: NonNullable<ReturnType<typeof threadHistoryGutter>>;
  readonly reduceMotion: boolean;
  readonly height: number;
  readonly oppositeInset: number;
  readonly top: number;
  readonly bottom: number;
  readonly bottomAdjustment: SharedValue<number>;
  readonly keyboardOffset: number;
  readonly onNavigate: (id: string) => void;
}) {
  const gt = useGT();
  const { items, threadKey, listRef, refreshRef, top, bottomAdjustment, gutter, onNavigate } =
    props;
  const [composerHeight, setComposerHeight] = useState(props.bottom);
  useAnimatedReaction(
    () => Math.round(bottomAdjustment.get()),
    (height, previous) => {
      if (height !== previous) runOnJS(setComposerHeight)(height);
    },
    [bottomAdjustment],
  );
  const keyboardHeight = useKeyboardState((state) => state.height);
  const bottom = composerHeight + Math.max(0, keyboardHeight - props.keyboardOffset);
  const rail = threadHistoryRail(props.height, top, bottom, items.length, gutter.pad);
  const rowIndices = useMemo(() => items.map((item) => item.rowIndex), [items]);
  const [viewport, setViewport] = useState<ReturnType<typeof threadHistoryViewport>>(null);
  const attach = useCallback(
    (node: ViewInstance | null) => {
      if (!node) return;
      let frame: number | null = null;
      const refresh = () => {
        if (frame !== null) return;
        frame = requestAnimationFrame(() => {
          frame = null;
          const list = listRef.current;
          const next = list && threadHistoryViewport(list, threadKey, rowIndices, top, bottom);
          setViewport((current) => {
            if (!current || !next) return next;
            return current.first === next.first &&
              current.last === next.last &&
              current.currentIndex === next.currentIndex &&
              current.atEnd === next.atEnd
              ? current
              : next;
          });
        });
      };
      refreshRef.current = refresh;
      refresh();
      return () => {
        refreshRef.current = null;
        if (frame !== null) cancelAnimationFrame(frame);
      };
    },
    [bottom, listRef, refreshRef, rowIndices, threadKey, top],
  );

  const [scrub] = useState(createHistoryScrub);
  const peak = useSharedValue(0);
  const strength = useSharedValue(0);
  const [active, setActive] = useState<ReturnType<typeof scrub.move>>(null);
  const preview = useMemo(
    () => resolveMarkdownMinimapPreview(active?.item ?? null, parseMarkdownDocument),
    [active?.item],
  );
  const cancel = () => {
    strength.set(props.reduceMotion ? 0 : withTiming(0, { duration: 150 }));
    setActive(scrub.cancel());
  };
  if (!rail) {
    if (active) setActive(null);
    return null;
  }
  const move = (event: GestureResponderEvent) => {
    const next = scrub.move(event.nativeEvent);
    if (!next) return cancel();
    peak.set(next.progress * (rail.markCount - 1));
    setActive((current) => (current?.item === next.item ? current : next));
  };
  const start = (event: GestureResponderEvent) => {
    const next = scrub.start(items, rail.height, event.nativeEvent);
    if (!next) return cancel();
    peak.set(Math.round(next.progress * (rail.markCount - 1)));
    strength.set(props.reduceMotion ? 1 : withTiming(1, { duration: 100 }));
    setActive(next);
  };
  const release = (event: GestureResponderEvent) => {
    const key = scrub.release(event.nativeEvent);
    if (key === null) return cancel();
    strength.set(1);
    strength.set(withDelay(120, withTiming(0, { duration: props.reduceMotion ? 0 : 150 })));
    setActive(null);
    onNavigate(key);
  };
  const { previousItem, nextItem, current } = resolveTimelineMinimapNavigation(
    items,
    viewport?.currentIndex ?? null,
    viewport?.atEnd ?? false,
  );
  const activeIndex = active?.index ?? -1;
  const count = items.length;
  const { markCount, buttonHeight } = rail;
  const previewInset = gutter.inset + gutter.width / 2 + 52;
  const mark = (index: number) => resolveTimelineMinimapMarkIndex(index, count, markCount);
  const first = viewport?.first == null ? -1 : mark(viewport.first);
  const last = viewport?.last == null ? -1 : mark(viewport.last);
  const selected = current === null ? null : mark(current);
  const previewCenter =
    rail.top + (rail.height * resolveTimelineMinimapTopPercent(activeIndex, count)) / 100;
  const previewTop = Math.max(
    top + 4,
    Math.min(
      props.height - bottom - rail.previewHeight - 4,
      previewCenter - rail.previewHeight / 2,
    ),
  );
  const step = (direction: "up" | "down", item: TimelineMinimapItem | null) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={direction === "up" ? gt`Move up` : gt`Move down`}
      accessibilityState={{ disabled: !item }}
      disabled={!item}
      onPress={() => {
        if (item) onNavigate(item.id);
      }}
      style={({ pressed }) => ({
        height: buttonHeight,
        alignItems: "center",
        justifyContent: "center",
        opacity: !item ? 0.12 : pressed ? 0.9 : 0.42,
      })}
    >
      <SymbolView
        name={direction === "up" ? "chevron.up" : "chevron.down"}
        size={12}
        tintColorClassName="accent-foreground-muted"
      />
    </Pressable>
  );
  return (
    <>
      <View
        ref={attach}
        pointerEvents="box-none"
        onTouchStart={stopFeedTouch}
        onTouchEnd={stopFeedTouch}
        style={{
          position: "absolute",
          top: rail.top - HISTORY_RAIL_PADDING - buttonHeight,
          right: gutter.inset,
          width: gutter.width,
        }}
      >
        {step("up", previousItem)}
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={gt`Turn`}
          accessibilityValue={{ min: 1, max: count, now: (current ?? 0) + 1 }}
          accessibilityActions={[
            ...(previousItem ? [{ name: "decrement", label: gt`Move up` }] : []),
            ...(nextItem ? [{ name: "increment", label: gt`Move down` }] : []),
          ]}
          onAccessibilityAction={({ nativeEvent }) => {
            if (nativeEvent.actionName === "decrement" && previousItem) onNavigate(previousItem.id);
            if (nativeEvent.actionName === "increment" && nextItem) onNavigate(nextItem.id);
          }}
          onAccessibilityEscape={cancel}
          onStartShouldSetResponder={() => true}
          onResponderGrant={start}
          onResponderMove={move}
          onResponderRelease={release}
          onResponderTerminate={cancel}
          style={{ height: rail.height + HISTORY_RAIL_PADDING * 2 }}
        >
          {Array.from({ length: markCount }, (_, index) => (
            <HistoryMark
              key={index}
              index={index}
              peak={peak}
              strength={strength}
              current={selected === index}
              visible={first >= 0 && index >= first && index <= last}
              gutterWidth={gutter.width}
              top={
                HISTORY_RAIL_PADDING +
                (rail.height * resolveTimelineMinimapTopPercent(index, markCount)) / 100 -
                1
              }
            />
          ))}
        </View>
        {step("down", nextItem)}
      </View>
      {preview ? (
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{
            position: "absolute",
            left: props.oppositeInset + 12,
            right: previewInset,
            alignItems: "flex-end",
            height: rail.previewHeight,
            top: previewTop,
            justifyContent: "center",
          }}
        >
          <View
            className="overflow-hidden rounded-xl border border-border bg-screen p-3"
            style={{ width: "100%", maxWidth: 320, maxHeight: rail.previewHeight }}
          >
            <AppText numberOfLines={1} className="font-t3-medium text-sm text-foreground">
              {preview.userText ?? gt`User message`}
            </AppText>
            {preview.assistantText ? (
              <AppText numberOfLines={3} className="mt-1 text-sm text-foreground-muted">
                {preview.assistantText}
              </AppText>
            ) : null}
          </View>
        </View>
      ) : null}
    </>
  );
}
