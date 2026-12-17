import { useMagpiePanelMotion } from "./magpiePanelMotion";
import { MAGPIE_THREAD_HEADER_HEIGHT } from "../../lib/layoutMetrics";
import { magpieDrawerSwipe, magpieSubagentPaneGeometry } from "../../lib/layout";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Animated,
  PanResponder,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  View,
  useWindowDimensions,
} from "react-native";
import type { OrchestrationV2Subagent } from "@t3tools/contracts";
import type { RouteProp } from "@react-navigation/native";
import { deriveSubagentElapsedMs } from "@t3tools/shared/orchestrationTiming";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useGT, useMessages } from "gt-react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { InspectorContentScope } from "./thread-inspector-preview";
import { ThreadPreviewRoute } from "./thread-preview-route";
import { ThreadInspectorNavigationContext } from "./thread-inspector-navigation";
import { MagpieExternalKeyboardOverlayContext } from "./MagpieEmbedContext";
import { useMagpieCanvasColor } from "./magpieTheme";
import { MagpiePanelIcon } from "./MagpiePanelIcon";
import { magpieSubagentGroups } from "./magpieSubagentNavigation";
import { useVisibleSecondClock } from "./use-visible-second-clock";

export type MagpiePaneTerminal = {
  readonly threadId: string;
  readonly enabled: boolean;
  readonly visible: boolean;
  readonly toggle: () => void;
};

const TAB_WIDTH = 152;
const TAB_HEIGHT = 44;

function SubagentTabs(props: {
  readonly ids: readonly string[];
  readonly activeId: string;
  readonly titles: ReadonlyMap<string, string>;
  readonly width: number;
  readonly onSelect: (id: string) => void;
  readonly onClose: (id: string) => void;
}) {
  const gt = useGT();
  const scroll = useRef<ScrollViewInstance>(null);
  const activeIndex = props.ids.indexOf(props.activeId);
  const offset = Math.max(
    0,
    Math.min(
      props.ids.length * TAB_WIDTH - props.width,
      activeIndex * TAB_WIDTH - (props.width - TAB_WIDTH) / 2,
    ),
  );
  const reveal = useCallback(
    (view: ScrollViewInstance | null) => {
      scroll.current = view;
      view?.scrollTo({ x: offset, animated: false });
    },
    [offset],
  );
  return (
    <ScrollView
      horizontal
      ref={reveal}
      onContentSizeChange={() => reveal(scroll.current)}
      testID="magpie-subagent-tabs"
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      className="border-b border-border"
      style={{ flexGrow: 0, height: TAB_HEIGHT }}
    >
      {props.ids.map((id) => {
        const selected = id === props.activeId;
        const title = props.titles.get(id) || `${gt`Subagent`} · ${id.slice(0, 8)}`;
        return (
          <View
            key={id}
            className={`flex-row items-center border-r border-border ${selected ? "bg-subtle border-b-2 border-b-foreground" : ""}`}
            style={{ width: TAB_WIDTH }}
          >
            <Pressable
              accessibilityRole="tab"
              accessibilityLabel={title}
              accessibilityState={{ selected }}
              onPress={() => props.onSelect(id)}
              className="min-w-0 flex-1 self-stretch justify-center pl-3"
            >
              <Text
                numberOfLines={1}
                className={selected ? "text-sm font-t3-medium" : "text-sm text-foreground-muted"}
              >
                {title}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Close ${{ title }}`}
              onPress={() => props.onClose(id)}
              className="items-center justify-center self-stretch"
              style={{ width: 40 }}
            >
              <SymbolView name="xmark" size={13} tintColorClassName="accent-foreground-muted" />
            </Pressable>
          </View>
        );
      })}
    </ScrollView>
  );
}

export function MagpieSubagentSidePane(props: {
  readonly environmentId: string;
  readonly childThreadId: string;
  readonly parentThreadId?: string;
  readonly geometry?: ReturnType<typeof magpieSubagentPaneGeometry>;
  readonly tabIds?: readonly string[];
  readonly onCloseTab?: (id: string) => void;
  readonly subagents: readonly OrchestrationV2Subagent[];
  readonly onSelect: (id: string) => void;
  readonly onMaximize: () => void;
  readonly onClose: () => void;
  readonly renderThread: (
    route: RouteProp<{ Thread: { environmentId: string; threadId: string } }, "Thread">,
    onTerminal: (controls: MagpiePaneTerminal) => void,
  ) => ReactNode;
}) {
  const gt = useGT();
  const messages = useMessages();
  const canvas = useMagpieCanvasColor();
  const insets = useSafeAreaInsets();
  const windowWidth = useWindowDimensions().width;
  const { split, width } = props.geometry ?? magpieSubagentPaneGeometry(windowWidth);
  const [menu, setMenu] = useState(false);
  const [terminal, setTerminal] = useState({ threadId: "", enabled: false, visible: false });
  const terminalControl = useRef<MagpiePaneTerminal | null>(null);
  const onTerminal = useCallback((controls: MagpiePaneTerminal) => {
    terminalControl.current = controls;
    setTerminal((previous) =>
      previous.threadId === controls.threadId &&
      previous.enabled === controls.enabled &&
      previous.visible === controls.visible
        ? previous
        : { threadId: controls.threadId, enabled: controls.enabled, visible: controls.visible },
    );
  }, []);
  const groups = useMemo(() => magpieSubagentGroups(props.subagents), [props.subagents]);
  const agents = useMemo(() => groups.flatMap((group) => group.agents), [groups]);
  const titles = useMemo(
    () => new Map(agents.map((agent) => [String(agent.childThreadId), agent.title])),
    [agents],
  );
  const index = agents.findIndex((agent) => agent.childThreadId === props.childThreadId);
  const now = useVisibleSecondClock(
    menu && agents.some((agent) => ["running", "pending", "waiting"].includes(agent.status)),
  );
  const {
    offset: translateX,
    opacity,
    close: closeMotion,
    settle,
  } = useMagpiePanelMotion(true, width);
  const switcher = useMagpiePanelMotion(menu, -10);
  const onClose = props.onClose;
  const close = useCallback(() => closeMotion(onClose), [closeMotion, onClose]);

  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) => {
          if (gesture.numberActiveTouches > 1) return false;
          const distance = Math.abs(gesture.dx);
          return distance > 12 && distance > Math.abs(gesture.dy) * 1.5;
        },
        onPanResponderGrant: () => translateX.stopAnimation(),
        onPanResponderMove: (_, gesture) => translateX.setValue(Math.max(0, gesture.dx)),
        onPanResponderRelease: (_, gesture) => {
          if (
            gesture.dx > width * 0.22 ||
            (gesture.dx > 20 && gesture.vx > 0.6) ||
            magpieDrawerSwipe(gesture.dx, gesture.dy) === "close"
          ) {
            close();
          } else settle();
        },
        onPanResponderTerminate: settle,
      }),
    [close, translateX, width, settle],
  );
  const select = (id: string) => {
    setMenu(false);
    props.onSelect(id);
  };
  const button = (
    label: string,
    icon: AppSymbolName | "details" | "terminal",
    onPress: () => void,
    disabled = false,
  ) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={4}
      style={{
        width: 34,
        height: 40,
        alignItems: "center",
        justifyContent: "center",
        opacity: disabled ? 0.28 : 1,
      }}
    >
      {icon === "details" || icon === "terminal" ? (
        <MagpiePanelIcon kind={icon} />
      ) : (
        <SymbolView name={icon} size={18} tintColorClassName="accent-foreground" />
      )}
    </Pressable>
  );
  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        left: split ? undefined : 0,
        width: split ? width : undefined,
        bottom: 0,
        zIndex: 30,
      }}
    >
      {!split ? (
        <Animated.View style={{ position: "absolute", inset: 0, opacity }}>
          <Pressable
            testID="magpie-subagent-backdrop"
            accessibilityLabel={gt`Close`}
            onPress={close}
            style={{ position: "absolute", inset: 0, backgroundColor: "rgba(0,0,0,0.18)" }}
          />
        </Animated.View>
      ) : null}
      <Animated.View
        testID="magpie-subagent-panel"
        accessibilityViewIsModal={!split}
        onAccessibilityEscape={close}
        className="border-l border-border"
        style={{
          position: "absolute",
          right: 0,
          top: 0,
          bottom: 0,
          width: split ? width : "88%",
          minWidth: split ? undefined : Math.min(width, 320),
          maxWidth: split ? undefined : 420,
          backgroundColor: canvas,
          transform: [{ translateX }],
          opacity,
          boxShadow: "-6px 0px 24px rgba(0,0,0,0.10)",
        }}
      >
        <View
          testID="magpie-subagent-toolbar"
          {...pan.panHandlers}
          className="flex-row items-center border-b border-border px-2"
          style={{
            paddingTop: insets.top,
            height: MAGPIE_THREAD_HEADER_HEIGHT + insets.top,
            gap: 2,
          }}
        >
          <SymbolView name="robot" size={16} tintColorClassName="accent-foreground" />
          <Text
            numberOfLines={1}
            className="min-w-0 flex-1"
            style={{ fontSize: 14, fontWeight: "500" }}
          >
            {agents[index]?.title ?? gt`Subagent`}
          </Text>
          {button(
            gt`Previous subagent`,
            "chevron.left",
            () => {
              const id = agents[index - 1]?.childThreadId;
              if (id) select(id);
            },
            index <= 0,
          )}
          {button(
            gt`Next subagent`,
            "chevron.right",
            () => {
              const id = agents[index + 1]?.childThreadId;
              if (id) select(id);
            },
            index < 0 || index >= agents.length - 1,
          )}
          {button(gt`Maximize thread`, "arrow.up.left.and.arrow.down.right", () =>
            closeMotion(props.onMaximize),
          )}
          {button(gt`Agents`, "details", () => setMenu((value) => !value))}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Terminal`}
            accessibilityState={{
              disabled: terminal.threadId !== props.childThreadId || !terminal.enabled,
            }}
            disabled={terminal.threadId !== props.childThreadId || !terminal.enabled}
            onPress={() => terminalControl.current?.toggle()}
            hitSlop={4}
            style={{
              width: 34,
              height: 40,
              alignItems: "center",
              justifyContent: "center",
              opacity: terminal.threadId !== props.childThreadId || !terminal.enabled ? 0.28 : 1,
            }}
          >
            <MagpiePanelIcon kind="terminal" />
          </Pressable>
          {button(gt`Close subagent`, "xmark", close)}
        </View>
        <SubagentTabs
          ids={props.tabIds ?? [props.childThreadId]}
          activeId={props.childThreadId}
          titles={titles}
          width={width}
          onSelect={select}
          onClose={(id) => {
            setMenu(false);
            if (props.onCloseTab) props.onCloseTab(id);
            else close();
          }}
        />
        <View
          testID="magpie-subagent-edge-handle"
          {...pan.panHandlers}
          style={{
            position: "absolute",
            left: -6,
            top: MAGPIE_THREAD_HEADER_HEIGHT + insets.top + TAB_HEIGHT,
            bottom: 0,
            width: 14,
            zIndex: 2,
          }}
        />
        <View
          testID="magpie-subagent-body"
          className="flex-1"
          style={{ flex: 1, minHeight: 0, backgroundColor: canvas }}
        >
          <ThreadInspectorNavigationContext
            value={(target) => {
              if (target.type === "thread" && target.environmentId === props.environmentId) {
                if (target.threadId === props.parentThreadId) close();
                else select(target.threadId);
              }
            }}
          >
            <MagpieExternalKeyboardOverlayContext
              value={terminal.threadId === props.childThreadId && terminal.visible}
            >
              <InspectorContentScope>
                <ThreadPreviewRoute
                  environmentId={props.environmentId}
                  threadId={props.childThreadId}
                >
                  {(route) => props.renderThread(route, onTerminal)}
                </ThreadPreviewRoute>
              </InspectorContentScope>
            </MagpieExternalKeyboardOverlayContext>
          </ThreadInspectorNavigationContext>
        </View>
        {switcher.presented ? (
          <Animated.View
            testID="magpie-subagent-switcher"
            pointerEvents={menu ? "auto" : "none"}
            className="absolute inset-x-2 rounded-xl border border-border p-2"
            style={{
              top: MAGPIE_THREAD_HEADER_HEIGHT + insets.top + TAB_HEIGHT,
              maxHeight: "65%",
              opacity: switcher.opacity,
              transform: [{ translateY: switcher.offset }],
              backgroundColor: canvas,
              boxShadow: "0px 6px 24px rgba(0,0,0,0.18)",
            }}
          >
            <ScrollView>
              {groups.map((group) => (
                <View key={group.id}>
                  <Text className="px-2 py-1 text-xs text-foreground-muted">{group.title}</Text>
                  {group.agents.map((agent) => {
                    const elapsed = deriveSubagentElapsedMs(agent, now);
                    return (
                      <Pressable
                        key={agent.childThreadId}
                        accessibilityRole="button"
                        accessibilityLabel={agent.title}
                        accessibilityState={{
                          selected: agent.childThreadId === props.childThreadId,
                        }}
                        onPress={() => select(agent.childThreadId!)}
                        className="flex-row items-center gap-2 rounded-lg px-2 py-3"
                      >
                        <View
                          className={
                            agent.status === "failed"
                              ? "bg-destructive"
                              : ["running", "waiting", "pending"].includes(agent.status)
                                ? "bg-success"
                                : "bg-foreground-muted"
                          }
                          style={{ width: 6, height: 6, borderRadius: 3 }}
                        />
                        <Text numberOfLines={1} className="min-w-0 flex-1 text-sm">
                          {agent.title}
                        </Text>
                        {elapsed !== null ? (
                          <Text className="text-xs text-foreground-muted">
                            {formatDuration(elapsed, messages)}
                          </Text>
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </ScrollView>
          </Animated.View>
        ) : null}
      </Animated.View>
    </View>
  );
}
