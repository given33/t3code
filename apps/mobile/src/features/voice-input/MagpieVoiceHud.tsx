import * as Haptics from "expo-haptics";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withTiming,
  withDelay,
  cancelAnimation,
  useReducedMotion,
} from "react-native-reanimated";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { PanResponder, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, G, LinearGradient, Path, Stop } from "react-native-svg";
import { useGT } from "gt-react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { OverlayPortal } from "../../components/ui/OverlayPortal";
import { useMagpieEmbed } from "../threads/MagpieEmbedContext";
import {
  MagpieVoiceSession,
  magpieVoiceGesture,
  type MagpieVoiceState,
} from "../threads/MagpieVoiceSession";

type MagpieVoiceHudProps = {
  readonly threadKey: string;
  readonly disabled?: boolean;
  readonly onFocus?: () => void;
  readonly onInsert: (text: string, edit: boolean) => void;
};

export function MagpieVoiceHud(props: MagpieVoiceHudProps) {
  const { generation } = useMagpieEmbed();
  return (
    <VoiceHudSession key={`${props.threadKey}:${generation}:${!!props.disabled}`} {...props} />
  );
}

function VoiceHudSession(props: MagpieVoiceHudProps) {
  const { dictationAdapter: adapter } = useMagpieEmbed();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const [state, setState] = useState<MagpieVoiceState>({
    phase: "idle",
    inline: false,
    target: "insert",
    text: "",
    level: 0,
  });
  const [elapsed, setElapsed] = useState(0);
  const [pressed, setPressed] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [levels, setLevels] = useState<number[]>(Array.from({ length: 13 }, () => 0));
  const focus = useEffectEvent(() => props.onFocus?.());
  const insertText = useEffectEvent((text: string, edit: boolean) => {
    props.onInsert(text, edit);
    if (edit) focus();
  });
  const onState = useEffectEvent((next: MagpieVoiceState) => {
    if (next.phase === "starting") {
      setElapsed(0);
      setLevels(Array.from({ length: 13 }, () => 0));
      setToast(null);
      if (next.inline) focus();
      void Haptics.selectionAsync().catch(() => undefined);
    }
    if (next.phase === "recording") {
      setLevels((previous) => [next.level, ...previous.slice(0, 12)]);
    }
    if (next.notice === "permissionReady")
      setToast(gt("Microphone access is ready. Tap again to dictate."));
    if (next.phase === "error")
      setToast(
        next.error?.includes("timed out")
          ? gt("Dictation timed out. Please try again.")
          : gt("Could not start dictation. Check microphone and speech recognition access."),
      );
    setState(next);
  });
  const session = useRef<MagpieVoiceSession | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- own the native dictation subscription and cancel it when this keyed thread session unmounts
  useEffect(() => {
    if (!adapter || props.disabled) return;
    const current = new MagpieVoiceSession(
      adapter,
      (next) => onState(next),
      (text, edit) => insertText(text, edit),
    );
    session.current = current;
    return () => {
      session.current = null;
      current.dispose();
    };
  }, [adapter, props.disabled]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dismiss the native permission/error overlay and release its timer on unmount
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2800);
    return () => clearTimeout(timer);
  }, [toast]);
  const active =
    state.phase === "recording" || state.phase === "starting" || state.phase === "finishing";
  const recording = state.phase === "recording" || state.phase === "starting";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- update the native recording countdown while its interval is active
  useEffect(() => {
    if (!recording) return;
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 500);
    return () => clearInterval(timer);
  }, [recording]);
  const stageHeight = Math.min(window.width * 0.76336, 315);
  const stageTop = window.height - insets.bottom - stageHeight;
  const scale = window.width / 393;
  const target = (left: number, right: number) => ({
    left: left * scale,
    right: right * scale,
    top: stageTop + stageHeight * 0.29,
    bottom: stageTop + stageHeight * 0.65,
  });
  const shouldStart = useEffectEvent(() => !props.disabled);
  const press = useEffectEvent(() => {
    setPressed(true);
    session.current?.press();
  });
  const move = useEffectEvent(
    (event: { dx: number; dy: number; x0: number; y0: number; moveX: number; moveY: number }) =>
      session.current?.move(
        event.dx,
        event.dy,
        magpieVoiceGesture(
          { x: event.x0, y: event.y0 },
          { x: event.moveX, y: event.moveY },
          target(-35, 144),
          target(249, 428),
        ),
      ),
  );
  const release = useEffectEvent(() => {
    setPressed(false);
    session.current?.release();
  });
  const cancelGesture = useEffectEvent(() => {
    setPressed(false);
    void session.current?.cancel();
  });
  const [gesture] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => shouldStart(),
      onPanResponderGrant: () => press(),
      onPanResponderMove: (_, event) => move(event),
      onPanResponderRelease: () => release(),
      onPanResponderTerminate: () => cancelGesture(),
      onPanResponderTerminationRequest: () => false,
    }),
  );
  const cancel = state.target === "cancel";
  const bubbleColor = cancel ? "#FB5151" : "#95EC69";
  const ink = cancel ? "#6B1313" : "#367A23";
  const bubbleWidth = cancel
    ? 84
    : state.target === "edit"
      ? Math.min(window.width * 0.882, 346)
      : 162;
  const bubbleCenter = cancel ? Math.max(window.width * 0.164, 64) : window.width / 2;
  const waves = (
    <View
      accessibilityElementsHidden
      style={{
        height: 26,
        flexDirection: "row",
        gap: 2,
        alignItems: "center",
        justifyContent: "center",
        ...(state.target === "edit"
          ? { position: "absolute", right: 14, bottom: 10, transformOrigin: "right bottom" }
          : {}),
        transform: [{ scale: state.target === "edit" ? 0.46 : 1 }, { scaleX: cancel ? 0.56 : 1 }],
      }}
    >
      {[
        { id: "left", count: 6, offset: 0 },
        { id: "center", count: 13, offset: 6 },
        { id: "right", count: 6, offset: 19 },
      ].map(({ id, count, offset }) => (
        <View key={id} style={{ height: 26, flexDirection: "row", gap: 2, alignItems: "center" }}>
          {Array.from({ length: count }, (_, index) => (
            <View
              key={index}
              style={{
                width: 2,
                height:
                  26 *
                  (0.14 +
                    0.86 *
                      Math.min(
                        1,
                        Math.max(
                          levels[Math.abs(index + offset - 12)] ?? 0,
                          state.level *
                            Math.exp(-((index + offset - 12) ** 2) / 36) *
                            (Math.abs(index + offset - 12) % 2 === 0 ? 1 : 0.78),
                        ) *
                          (1 - (0.55 * Math.abs(index + offset - 12)) / 12),
                      )),
                backgroundColor: ink,
                borderRadius: 1,
              }}
            />
          ))}
        </View>
      ))}
    </View>
  );
  return (
    <>
      <View
        {...gesture.panHandlers}
        accessible
        accessibilityRole="button"
        accessibilityLabel={active ? gt("Stop dictation") : gt("Dictate message")}
        accessibilityState={{ disabled: props.disabled }}
        accessibilityActions={[
          { name: "activate" },
          { name: "escape", label: gt("Cancel dictation") },
        ]}
        onAccessibilityAction={({ nativeEvent }) =>
          !props.disabled &&
          (nativeEvent.actionName === "escape"
            ? void session.current?.cancel()
            : active
              ? void session.current?.stop()
              : session.current?.start(true))
        }
        style={{
          width: 32,
          height: 32,
          alignItems: "center",
          justifyContent: "center",
          opacity: props.disabled ? 0.4 : 1,
          backgroundColor: state.inline && recording ? "#07c160" : "transparent",
          borderRadius: 16,
          transform: [{ scale: pressed ? 0.9 : 1 }],
        }}
      >
        {state.inline && recording ? <InlineSonar /> : null}
        <SymbolView
          name="mic"
          size={18}
          tintColorClassName={state.inline && recording ? undefined : "accent-foreground-muted"}
          tintColor={state.inline && recording ? "white" : undefined}
        />
      </View>
      {toast || (state.inline && state.phase === "finishing") ? (
        <OverlayPortal>
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              inset: 0,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <View
              accessibilityRole="alert"
              style={{
                maxWidth: window.width - 48,
                borderRadius: 999,
                paddingVertical: 12,
                paddingHorizontal: 20,
                backgroundColor: "rgba(46,50,48,0.94)",
              }}
            >
              <Text style={{ color: "white", fontSize: 13, textAlign: "center" }}>
                {toast ?? gt("Converting to text...")}
              </Text>
            </View>
          </View>
        </OverlayPortal>
      ) : null}
      {active && !state.inline ? (
        <OverlayPortal>
          {/* An in-window portal preserves the original mic responder and the keyboard owner. */}
          <View
            pointerEvents="none"
            style={{ position: "absolute", inset: 0, backgroundColor: "rgba(42,42,44,0.88)" }}
          >
            {state.phase !== "finishing" ? (
              <View
                style={{
                  position: "absolute",
                  width: bubbleWidth,
                  minHeight: state.target === "edit" ? 118 : 82,
                  left: bubbleCenter - bubbleWidth / 2,
                  bottom: Math.min(window.width * 0.625, 246) + insets.bottom,
                  borderRadius: 18,
                  backgroundColor: bubbleColor,
                  paddingVertical: state.target === "edit" ? 18 : 14,
                  paddingHorizontal: state.target === "edit" ? 20 : 16,
                  justifyContent: "center",
                  alignItems: state.target === "edit" ? "flex-start" : "center",
                  paddingBottom: state.target === "edit" ? 32 : 14,
                  gap: 4,
                }}
              >
                {state.target === "edit" ? (
                  <Text
                    style={{
                      color: "#111111",
                      fontSize: 16,
                      lineHeight: 24,
                      opacity: state.text ? 1 : 0.55,
                    }}
                  >
                    {state.text || gt("Listening...")}
                  </Text>
                ) : null}
                {waves}
                {elapsed >= 50 ? (
                  <Text
                    style={{
                      color: ink,
                      fontSize: 11.5,
                      fontWeight: "500",
                      fontVariant: ["tabular-nums"],
                    }}
                  >
                    {gt("{seconds} seconds left", { seconds: Math.max(0, 60 - elapsed) })}
                  </Text>
                ) : null}
                <View
                  style={{
                    position: "absolute",
                    bottom: -5,
                    width: 12,
                    height: 12,
                    borderRadius: 2,
                    backgroundColor: bubbleColor,
                    transform: [{ rotate: "45deg" }],
                  }}
                />
              </View>
            ) : null}
            {state.phase === "finishing" ? (
              <View
                accessibilityRole="progressbar"
                style={{
                  position: "absolute",
                  top: window.height / 2 - 22,
                  alignSelf: "center",
                  paddingVertical: 8,
                  paddingHorizontal: 18,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: "rgba(255,255,255,0.14)",
                  backgroundColor: "rgba(46,50,48,0.94)",
                }}
              >
                <Text style={{ color: "white", fontSize: 13 }}>{gt("Converting to text...")}</Text>
              </View>
            ) : (
              <View
                style={{
                  position: "absolute",
                  bottom: 0,
                  left: 0,
                  right: 0,
                  height: stageHeight + insets.bottom,
                }}
              >
                {state.target !== "insert" ? (
                  <Text
                    style={{
                      position: "absolute",
                      top: stageHeight * 0.245,
                      left: cancel ? window.width * 0.06 : undefined,
                      right: state.target === "edit" ? 12 : undefined,
                      fontSize: 13,
                      color: "rgba(235,235,240,0.8)",
                    }}
                  >
                    {cancel ? gt("Release to cancel") : gt("Release to edit text")}
                  </Text>
                ) : null}
                <Svg
                  width="100%"
                  height={stageHeight}
                  viewBox="0 0 393 300"
                  preserveAspectRatio="xMidYMax slice"
                >
                  <Defs>
                    <LinearGradient id="magpie-voice-dome" x1="0" y1="0" x2="0" y2="1">
                      <Stop offset="0%" stopColor="#9E9E9E" />
                      <Stop offset="48%" stopColor="#B3B3B3" />
                      <Stop offset="100%" stopColor="#C5C5C5" />
                    </LinearGradient>
                  </Defs>
                  <G transform={cancel ? "translate(-0, -9.75) scale(1.065)" : undefined}>
                    <Path
                      fill={cancel ? "#E0E0E2" : "rgba(94,94,97,0.88)"}
                      d="M -34.7 125.1 A 682.6 682.6 0 0 1 137.0 87.2 A 37.1 37.1 0 0 1 143.5 161.2 A 608.4 608.4 0 0 0 -9.6 194.9 Z"
                    />
                  </G>
                  <G
                    transform={
                      state.target === "edit" ? "translate(-25.545, -9.75) scale(1.065)" : undefined
                    }
                  >
                    <Path
                      fill={state.target === "edit" ? "#E0E0E2" : "rgba(94,94,97,0.88)"}
                      d="M 256.0 87.2 A 682.6 682.6 0 0 1 427.7 125.1 L 402.6 194.9 A 608.4 608.4 0 0 0 249.5 161.2 A 37.1 37.1 0 0 1 256.0 87.2 Z"
                    />
                  </G>
                  <Path
                    fill={state.target === "insert" ? "url(#magpie-voice-dome)" : "#595959"}
                    d="M -8.0 211.0 A 592.6 592.6 0 0 1 401.0 211.0 L 401 306 L -8 306 Z"
                  />
                  <Path
                    fill="none"
                    stroke="rgba(255,255,255,0.24)"
                    strokeWidth={1}
                    d="M -8.0 211.0 A 592.6 592.6 0 0 1 401.0 211.0"
                  />
                </Svg>
                <Text
                  style={{
                    position: "absolute",
                    top: stageHeight * 0.444 - 10,
                    left: window.width * 0.192 - 24,
                    fontSize: 15.5,
                    fontWeight: cancel ? "600" : "500",
                    color: cancel ? "#141416" : "white",
                    transform: [{ rotate: "-10.8deg" }],
                  }}
                >
                  {gt("Cancel")}
                </Text>
                <Text
                  style={{
                    position: "absolute",
                    top: stageHeight * 0.44 - 10,
                    right: window.width * 0.209 - 24,
                    fontSize: 15.5,
                    fontWeight: "500",
                    color: state.target === "edit" ? "#141416" : "white",
                    transform: [{ rotate: "10.2deg" }],
                  }}
                >
                  {gt("Slide here to edit text")}
                </Text>
                <Text
                  style={{
                    position: "absolute",
                    top: stageHeight * 0.692 - 10,
                    alignSelf: "center",
                    fontSize: 15.5,
                    fontWeight: "600",
                    color: "#141416",
                  }}
                >
                  {state.target === "insert"
                    ? gt("Release to insert")
                    : gt("Voice", { $context: "voice input mode" })}
                </Text>
                <View
                  style={{
                    position: "absolute",
                    bottom: 0,
                    height: insets.bottom,
                    left: 0,
                    right: 0,
                    backgroundColor: state.target === "insert" ? "#C5C5C5" : "#595959",
                  }}
                />
              </View>
            )}
          </View>
        </OverlayPortal>
      ) : null}
    </>
  );
}

function InlineSonar() {
  const reduced = useReducedMotion();
  const first = useSharedValue(0);
  const second = useSharedValue(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animate sonar only while inline recording is mounted and stop both native animations on unmount
  useEffect(() => {
    if (!reduced) {
      first.value = withRepeat(withTiming(1, { duration: 1400 }), -1, false);
      second.value = withDelay(700, withRepeat(withTiming(1, { duration: 1400 }), -1, false));
    }
    return () => {
      cancelAnimation(first);
      cancelAnimation(second);
    };
  }, [first, second, reduced]);
  const firstStyle = useAnimatedStyle(() => ({
    opacity: (1 - first.value) * 0.5,
    transform: [{ scale: 1 + first.value * 0.9 }],
  }));
  const secondStyle = useAnimatedStyle(() => ({
    opacity: (1 - second.value) * 0.5,
    transform: [{ scale: 1 + second.value * 0.9 }],
  }));
  return (
    <View pointerEvents="none" style={{ position: "absolute", inset: 0 }}>
      <Animated.View
        style={[
          {
            position: "absolute",
            inset: 0,
            borderRadius: 16,
            borderWidth: 1.5,
            borderColor: "#07c160",
          },
          firstStyle,
        ]}
      />
      <Animated.View
        style={[
          {
            position: "absolute",
            inset: 0,
            borderRadius: 16,
            borderWidth: 1.5,
            borderColor: "#07c160",
          },
          secondStyle,
        ]}
      />
    </View>
  );
}
