import { useMagpiePanelMotion } from "./magpiePanelMotion";
import { useAtomMount } from "@effect/atom-react";
import {
  AuthTerminalOperateScope,
  AuthTerminalReadScope,
  type EnvironmentId,
  type ThreadId,
  type TerminalWriteInput,
} from "@t3tools/contracts";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  Animated,
  PanResponder,
  Pressable,
  ScrollView,
  View,
  useWindowDimensions,
} from "react-native";
import { useGT, useMessages } from "gt-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Reanimated, { useAnimatedStyle } from "react-native-reanimated";
import { MAGPIE_THREAD_HEADER_HEIGHT } from "../../lib/layoutMetrics";
import * as Clipboard from "expo-clipboard";
import { AsyncResult } from "effect/reactivity";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import type { AppSymbolName } from "../../components/ui/AppSymbol";
import * as Dialog from "../../components/ui/Dialog";
import { useAtomCommand } from "../../state/use-atom-command";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { terminalEnvironment } from "../../state/terminal";
import {
  useAttachedTerminalSession,
  useKnownTerminalSessions,
} from "../../state/use-terminal-session";
import { TerminalSurface } from "../terminal/NativeTerminalSurface";
import { supportsNativeTerminalOutput } from "../terminal/nativeTerminalModule";
import { takePendingTerminalLaunch } from "../terminal/terminalLaunchContext";
import {
  buildTerminalMenuSessions,
  nextOpenTerminalId,
  resolveTerminalSessionLabel,
} from "../terminal/terminalMenu";
import { createTerminalPasteSession } from "../terminal/terminalPaste";
import {
  hostPlatformFromOs,
  resolveModifiedTerminalInput,
  type PendingModifier,
} from "../terminal/terminalInput";
import { getMobileTerminalTheme } from "../terminal/terminalTheme";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useServerConfigs } from "../../state/entities";
import { uuidv4 } from "../../lib/uuid";
import { useMagpieEmbed } from "./MagpieEmbedContext";

const MAX_TERMINALS_PER_GROUP = 4;

type DrawerProps = {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly terminalId: string;
  readonly cwd: string;
  readonly worktreePath: string | null;
  readonly onSelect: (id: string) => void;
  readonly onClose: () => void;
  readonly onRegisterDismiss?: (dismiss: (() => void) | null) => void;
};

export function MagpieTerminalDrawer(props: DrawerProps) {
  const gt = useGT();
  const messages = useMessages();
  const embed = useMagpieEmbed(props.environmentId);
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const motion = useMagpiePanelMotion(true, window.height * 0.75);
  const { close: closeMotion } = motion;
  const { onRegisterDismiss, onClose } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Header and subagent terminal toggles share this mounted drawer's animated dismissal.
  useEffect(() => {
    onRegisterDismiss?.(() => closeMotion(onClose));
    return () => onRegisterDismiss?.(null);
  }, [onRegisterDismiss, closeMotion, onClose]);
  const preferences = useAppearancePreferences();
  const theme = getMobileTerminalTheme(preferences.themeId, preferences.themeAppearance);
  const [height, setHeight] = useState(window.height * 0.44);
  const [expanded, setExpanded] = useState(false);
  const keyboard = useReanimatedKeyboardAnimation();
  const tabInset = Math.max(insets.bottom, embed.bottomTabInset);
  const availableHeight = window.height - insets.top - MAGPIE_THREAD_HEADER_HEIGHT;
  const drawerHeight = expanded ? window.height * 0.75 : Math.min(height, window.height * 0.75);
  const drawerStyle = useAnimatedStyle(() => {
    const bottom = Math.max(0, -keyboard.height.value);
    return {
      position: "absolute",
      left: 0,
      right: 0,
      bottom,
      height: Math.max(0, Math.min(drawerHeight, availableHeight - bottom)),
      paddingBottom: Math.max(0, tabInset * (1 - keyboard.progress.value)),
      backgroundColor: theme.background,
    };
  });
  const [split, setSplit] = useState<"horizontal" | "vertical">("horizontal");
  const [panes, setPanes] = useState([props.terminalId]);
  const [selected, setSelected] = useState(props.terminalId);
  if (selected !== props.terminalId) {
    setSelected(props.terminalId);
    if (!panes.includes(props.terminalId)) setPanes([props.terminalId]);
  }
  const [closed, setClosed] = useState<readonly string[]>([]);
  const dragHeight = useRef(height);
  const beginResize = useEffectEvent(() => {
    dragHeight.current = height;
  });
  const resize = useEffectEvent((dy: number) =>
    setHeight(Math.max(180, Math.min(window.height * 0.75, dragHeight.current - dy))),
  );
  const [gesture] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => beginResize(),
      onPanResponderMove: (_, state) => resize(state.dy),
    }),
  );
  const canOperateScope = useEnvironmentScope(props.environmentId, AuthTerminalOperateScope);
  const canReadScope = useEnvironmentScope(props.environmentId, AuthTerminalReadScope);
  const canOperate =
    canOperateScope &&
    embed.permissions?.terminal !== false &&
    embed.permissions?.actions !== false &&
    embed.permissions?.readOnly !== true;
  const canRead = canReadScope && embed.permissions?.terminal !== false;
  const known = useKnownTerminalSessions(props);
  const close = useAtomCommand(terminalEnvironment.close);
  const activeId = panes.includes(props.terminalId) ? props.terminalId : panes[0];
  const listedSessions = buildTerminalMenuSessions(
    {
      knownSessions: known.sessions ?? [],
      workspaceRoot: props.cwd,
      currentSession: activeId
        ? {
            terminalId: activeId,
            cwd: props.cwd,
            status: "starting",
            hasRunningSubprocess: false,
            displayLabel: resolveTerminalSessionLabel(activeId, null, messages),
            updatedAt: null,
          }
        : null,
    },
    messages,
  );
  const sessions = [
    ...listedSessions,
    ...panes
      .filter((id) => !listedSessions.some((session) => session.terminalId === id))
      .map((id) => ({
        terminalId: id,
        displayLabel: resolveTerminalSessionLabel(id, null, messages),
      })),
  ]
    .filter((session) => !closed.includes(session.terminalId))
    .map((session, index) => ({
      ...session,
      displayLabel:
        session.displayLabel === session.terminalId
          ? gt`Terminal ${{ number: index + 1 }}`
          : session.displayLabel,
    }));
  const select = (id: string) => {
    setPanes((current) => (current.includes(id) ? current : [id]));
    props.onSelect(id);
  };
  const create = (direction?: "horizontal" | "vertical") => {
    if (!canOperate || !readEnvironmentScope(props.environmentId, AuthTerminalOperateScope)) return;
    if (direction && panes.length >= MAX_TERMINALS_PER_GROUP) return;
    const id = nextOpenTerminalId({
      listedTerminalIds: [...sessions.map((session) => session.terminalId), ...panes],
      activeRouteTerminalId: activeId,
      uniqueSuffix: uuidv4(),
    });
    setClosed((current) => current.filter((closedId) => closedId !== id));
    if (direction) setSplit(direction);
    setPanes((current) => (direction ? [...current, id] : [id]));
    props.onSelect(id);
  };
  const closeActive = () => {
    if (!activeId || !canOperate) return;
    const label =
      sessions.find((session) => session.terminalId === activeId)?.displayLabel ?? gt`Terminal`;
    Dialog.confirm({
      title: gt`Close terminal "${{ label }}"?`,
      message: gt`This stops the running process and clears its history.`,
      confirmText: gt`Confirm`,
      destructive: true,
      onConfirm: async () => {
        if (!readEnvironmentScope(props.environmentId, AuthTerminalOperateScope)) return;
        const result = await close({
          environmentId: props.environmentId,
          input: { threadId: props.threadId, terminalId: activeId, deleteHistory: true },
        });
        if (!AsyncResult.isSuccess(result)) {
          Dialog.alert(gt`Couldn't close terminal`, gt`Check the connection and try again.`);
          return;
        }
        setClosed((current) => [...current, activeId]);
        const remaining = panes.filter((id) => id !== activeId);
        const next =
          remaining[0] ?? sessions.find((session) => session.terminalId !== activeId)?.terminalId;
        setPanes(remaining.length ? remaining : next ? [next] : []);
        if (next) props.onSelect(next);
      },
    });
  };
  const action = (icon: AppSymbolName, label: string, onPress: () => void, disabled = false) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={{ padding: 9, opacity: disabled ? 0.4 : 1 }}
    >
      <SymbolView name={icon} size={16} tintColorClassName="accent-foreground" />
    </Pressable>
  );
  return (
    <Reanimated.View style={drawerStyle} testID="magpie-terminal-drawer">
      <Animated.View
        className="border-t border-border"
        style={{
          transform: [{ translateY: motion.offset }],
          opacity: motion.opacity,
          flex: 1,
          backgroundColor: theme.background,
          overflow: "hidden",
        }}
      >
        <View
          {...gesture.panHandlers}
          accessibilityLabel={gt`Resize terminal drawer`}
          style={{ height: 15, alignItems: "center", justifyContent: "center" }}
        >
          <View className="bg-border" style={{ width: 32, height: 3, borderRadius: 2 }} />
        </View>
        <View className="flex-row items-center justify-between px-2 pb-1">
          <Text className="text-xs text-foreground-muted">{gt`Terminal`}</Text>
          <View className="flex-row items-center gap-1">
            <View className="flex-row rounded-lg border border-border">
              {action(
                { ios: "rectangle.split.1x2", android: "terminal" },
                gt`Split terminal horizontally`,
                () => create("horizontal"),
                !canOperate || panes.length >= MAX_TERMINALS_PER_GROUP,
              )}
              {action(
                "square.split.2x1",
                gt`Split terminal vertically`,
                () => create("vertical"),
                !canOperate || panes.length >= MAX_TERMINALS_PER_GROUP,
              )}
              {action("plus", gt`Open new terminal`, () => create(), !canOperate)}
              {action("trash", gt`Close terminal`, closeActive, !canOperate || !activeId)}
            </View>
            {action(
              expanded
                ? "arrow.down.right.and.arrow.up.left"
                : "arrow.up.left.and.arrow.down.right",
              gt`Toggle terminal fullscreen`,
              () => setExpanded(!expanded),
            )}
            {action("chevron.down", gt`Close terminal drawer`, () => motion.close(props.onClose))}
          </View>
        </View>
        {sessions.length > 1 ? (
          <ScrollView
            horizontal
            className="max-h-9"
            contentContainerStyle={{ gap: 12, paddingHorizontal: 12 }}
          >
            {sessions.map((session) => (
              <Pressable
                key={session.terminalId}
                onPress={() => select(session.terminalId)}
                className="py-2"
              >
                <Text
                  className={
                    session.terminalId === activeId
                      ? "text-xs text-foreground"
                      : "text-xs text-foreground-muted"
                  }
                >
                  {session.displayLabel}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}
        {known.error !== null ? (
          <Text accessibilityRole="alert" className="px-3 text-xs text-danger">
            {gt`Could not load terminals`}
          </Text>
        ) : null}
        {panes.length === 0 ? (
          <View className="flex-1 items-center justify-center gap-3">
            <Text className="text-sm text-foreground-muted">
              {gt`No terminal sessions for this thread yet.`}
            </Text>
            <Pressable disabled={!canOperate} onPress={() => create()}>
              <Text>{gt`New Terminal`}</Text>
            </Pressable>
          </View>
        ) : canRead || canOperate ? (
          <View style={{ flex: 1, flexDirection: split === "horizontal" ? "column" : "row" }}>
            {panes.map((id) => {
              const summary = known.sessions?.find((session) => session.target.terminalId === id)
                ?.state.summary;
              return (
                <View
                  key={id}
                  className="border-border"
                  style={{
                    flex: 1,
                    minWidth: 0,
                    minHeight: 0,
                    borderWidth: panes.length > 1 ? 0.5 : 0,
                  }}
                  onTouchStart={() => props.onSelect(id)}
                >
                  <AttachedTerminal
                    key={`${id}:${canOperate}`}
                    {...props}
                    terminalId={id}
                    canOperate={canOperate}
                    cwd={summary?.cwd ?? props.cwd}
                    worktreePath={summary ? summary.worktreePath : props.worktreePath}
                  />
                </View>
              );
            })}
          </View>
        ) : (
          <Text>{gt`Terminal access is not available`}</Text>
        )}
      </Animated.View>
    </Reanimated.View>
  );
}

function AttachedTerminal(props: DrawerProps & { readonly canOperate: boolean }) {
  const gt = useGT();
  const preferences = useAppearancePreferences();
  const theme = getMobileTerminalTheme(preferences.themeId, preferences.themeAppearance);
  const fontSize = preferences.appearance.terminalFontSize;
  const configs = useServerConfigs();
  const hostPlatform =
    hostPlatformFromOs(configs.get(props.environmentId)?.environment.platform.os ?? null) ??
    "unknown";
  const write = useAtomCommand(terminalEnvironment.write);
  const clear = useAtomCommand(terminalEnvironment.clear);
  const [modifier, setModifier] = useState<PendingModifier | null>(null);
  const [paste] = useState(createTerminalPasteSession);
  const [launch] = useState(() => takePendingTerminalLaunch(props));
  const [driver] = useState(() =>
    terminalEnvironment.createSession({
      target: {
        environmentId: props.environmentId,
        threadId: props.threadId,
        terminalId: props.terminalId,
      },
      gridSize: { cols: 80, rows: 24 },
      initialInput: launch?.initialInput,
      canOperate: () =>
        props.canOperate && readEnvironmentScope(props.environmentId, AuthTerminalOperateScope),
      onExit: () => {},
      onLiveChange: (live) => paste.reset(live),
    }),
  );
  const input = {
    threadId: props.threadId,
    terminalId: props.terminalId,
    cwd: launch?.cwd ?? props.cwd,
    worktreePath: launch === null ? props.worktreePath : launch.worktreePath,
    cols: 80,
    rows: 24,
    ...(launch?.env ? { env: launch.env } : {}),
    stopOnSettle: launch?.stopOnSettle ?? false,
  };
  const terminal = useAttachedTerminalSession({
    environmentId: props.environmentId,
    terminal: props.canOperate ? input : { threadId: props.threadId, terminalId: props.terminalId },
    materializeBuffer: !supportsNativeTerminalOutput(),
  });
  useAtomMount(
    driver.driver(props.canOperate ? { kind: "attached", input } : { kind: "observing" }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- invalidate queued clipboard writes when this native terminal surface unmounts
  useEffect(() => () => paste.reset(false), [paste]);
  const writeInput = async (data: string, plainWrite?: TerminalWriteInput["plainWrite"]) => {
    if (!props.canOperate || !readEnvironmentScope(props.environmentId, AuthTerminalOperateScope))
      return false;
    const result = await write({
      environmentId: props.environmentId,
      input: {
        threadId: props.threadId,
        terminalId: props.terminalId,
        data,
        ...(plainWrite ? { plainWrite } : {}),
      },
    });
    return AsyncResult.isSuccess(result);
  };
  const pasteText = () =>
    paste.paste({
      readText: Clipboard.getStringAsync,
      write: writeInput,
      onReadError: () =>
        Dialog.alert(gt`Could not read clipboard`, gt`Check clipboard access and try again.`),
    });
  const send = (data: string) => {
    const resolved =
      modifier === null
        ? { kind: "write" as const, data }
        : resolveModifiedTerminalInput({ data, modifier, hostPlatform });
    setModifier(null);
    if (resolved.kind === "paste") void pasteText();
    else void paste.write(resolved.data, writeInput);
  };
  return (
    <View style={{ flex: 1 }}>
      {terminal.error !== null ? (
        <Text accessibilityRole="alert">{gt`Terminal connection failed`}</Text>
      ) : null}
      <TerminalSurface
        terminalKey={`${props.environmentId}:${props.threadId}:${props.terminalId}`}
        buffer={terminal.version === 0 ? null : terminal.buffer}
        output={terminal.version === 0 ? null : terminal.output}
        grid={terminal.grid}
        isRunning={terminal.status === "running" || terminal.status === "starting"}
        readOnly={!props.canOperate}
        onInput={send}
        onResize={driver.reportGridSize}
        fontSize={fontSize}
        theme={theme}
        style={{ flex: 1 }}
      />
      {props.canOperate ? (
        <ScrollView
          horizontal
          className="max-h-10"
          keyboardShouldPersistTaps="always"
          contentContainerStyle={{ alignItems: "center", gap: 16, paddingHorizontal: 12 }}
        >
          {[
            ["\u2191", "\u001b[A"],
            ["\u2193", "\u001b[B"],
            ["\u2190", "\u001b[D"],
            ["\u2192", "\u001b[C"],
            ["esc", "\u001b"],
            ["tab", "\t"],
          ].map(([label, data]) => (
            <Pressable key={label} onPress={() => send(data!)}>
              <Text className="text-xs">{label}</Text>
            </Pressable>
          ))}
          {(["ctrl", "meta"] as const).map((value) => (
            <Pressable
              key={value}
              accessibilityState={{ selected: modifier === value }}
              onPress={() => setModifier(modifier === value ? null : value)}
            >
              <Text className="text-xs">
                {value === "meta" ? (hostPlatform === "mac" ? "cmd" : "alt") : "ctrl"}
              </Text>
            </Pressable>
          ))}
          <Pressable
            onPress={() => {
              if (readEnvironmentScope(props.environmentId, AuthTerminalOperateScope))
                void clear({
                  environmentId: props.environmentId,
                  input: { threadId: props.threadId, terminalId: props.terminalId },
                });
            }}
          >
            <Text className="text-xs">{gt`Clear`}</Text>
          </Pressable>
          <Pressable onPress={() => void pasteText()}>
            <Text className="text-xs">{gt`Paste`}</Text>
          </Pressable>
          <Pressable onPress={() => preferences.setTerminalFontSize(Math.max(8, fontSize - 1))}>
            <Text className="text-xs">A-</Text>
          </Pressable>
          <Pressable onPress={() => preferences.setTerminalFontSize(Math.min(32, fontSize + 1))}>
            <Text className="text-xs">A+</Text>
          </Pressable>
        </ScrollView>
      ) : null}
    </View>
  );
}
