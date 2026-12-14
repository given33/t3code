import * as Haptics from "expo-haptics";
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  type SharedValue,
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withTiming,
  withDelay,
  withSpring,
  cancelAnimation,
  useReducedMotion,
} from "react-native-reanimated";
import { memo, useEffect, useState } from "react";
import { PanResponder, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";
import { useGT } from "gt-react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { OverlayPortal } from "../../components/ui/OverlayPortal";
import {
  SILENCE,
  useVoiceHud,
  useVoiceSessionKey,
  type MagpieVoiceHudProps,
} from "./MagpieVoiceHud.logic";
const LEVEL_TIMING = { duration: 100, easing: Easing.out(Easing.quad) };
const SPRING = { damping: 21, stiffness: 310, mass: 0.8 };
const ENTER = FadeInDown.springify().damping(20).stiffness(270);
const EXIT = FadeOut.duration(140);
const MASK_ENTER = FadeIn.duration(160);

const WaveformBar = memo(function WaveformBar({
  levels,
  index,
  ink,
  reduced,
}: {
  readonly levels: SharedValue<readonly number[]>;
  readonly index: number;
  readonly ink: string;
  readonly reduced: boolean;
}) {
  const distance = Math.abs(index - 12);
  const envelope = 1 - (0.55 * distance) / 12;
  const response = Math.exp(-(distance ** 2) / 36) * (distance % 2 ? 0.78 : 1);
  const style = useAnimatedStyle(() => {
    const samples = levels.value;
    const level = Math.max(samples[distance] ?? 0, (samples[0] ?? 0) * response) * envelope;
    const scale = 0.14 + level * 0.86;
    const opacity = 0.32 + level * 0.68;
    return {
      opacity: reduced ? opacity : withTiming(opacity, LEVEL_TIMING),
      transform: [{ scaleY: reduced ? scale : withTiming(scale, LEVEL_TIMING) }],
    };
  });
  return (
    <Animated.View
      style={[{ width: 2, height: 26, borderRadius: 1, backgroundColor: ink }, style]}
    />
  );
});

function ConversionPulse({ animated }: { readonly animated: boolean }) {
  const pulse = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ opacity: pulse.value }));
  const gt = useGT();
  const startPulse = () => {
    if (animated) pulse.set(withRepeat(withTiming(0.55, { duration: 650 }), 8, true));
    return () => cancelAnimation(pulse);
  };
  return (
    <Animated.View ref={startPulse} style={style}>
      <Text style={{ color: "white", fontSize: 13 }}>{gt`Converting to text...`}</Text>
    </Animated.View>
  );
}

export function MagpieVoiceHud(props: MagpieVoiceHudProps) {
  return <VoiceHudSession key={useVoiceSessionKey(props)} {...props} />;
}

function VoiceHudSession(props: MagpieVoiceHudProps) {
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const reduced = useReducedMotion();
  const micScale = useSharedValue(1);
  const micStyle = useAnimatedStyle(() => ({ transform: [{ scale: micScale.value }] }));
  const levels = useSharedValue(SILENCE);
  const hud = useVoiceHud(props, {
    width: window.width,
    height: window.height,
    bottom: insets.bottom,
    reduced,
    sample: (samples) => levels.set(samples),
    select: () => void Haptics.selectionAsync().catch(() => undefined),
    scale: (value) => micScale.set(withSpring(value, SPRING)),
  });
  const { state, toast, session, active, recording, stageHeight } = hud;
  const [gesture] = useState(() => PanResponder.create(hud.handlers));
  const cancel = state.target === "cancel";
  const bubbleColor = cancel ? "#FB5151" : "#95EC69";
  const ink = cancel ? "#6B1313" : "#367A23";
  const bubbleWidth = cancel
    ? 84
    : state.target === "edit"
      ? Math.min(window.width * 0.882, 346)
      : 162;
  const bubbleCenter = cancel ? Math.max(window.width * 0.164, 64) : window.width / 2;
  const edit = state.target === "edit";
  const bubbleStyle = useAnimatedStyle(() => ({
    width: reduced ? bubbleWidth : withSpring(bubbleWidth, SPRING),
    left: reduced
      ? bubbleCenter - bubbleWidth / 2
      : withSpring(bubbleCenter - bubbleWidth / 2, SPRING),
    minHeight: reduced ? (edit ? 118 : 82) : withTiming(edit ? 118 : 82, { duration: 175 }),
  }));
  const tintStyle = useAnimatedStyle(() => ({
    backgroundColor: reduced ? bubbleColor : withTiming(bubbleColor, { duration: 155 }),
  }));
  const waveStyle = useAnimatedStyle(() => ({
    transform: [
      { scale: reduced ? (edit ? 0.46 : 1) : withSpring(edit ? 0.46 : 1, SPRING) },
      { scaleX: reduced ? (cancel ? 0.56 : 1) : withSpring(cancel ? 0.56 : 1, SPRING) },
    ],
  }));
  const leftWing = useTargetScale(cancel, reduced);
  const rightWing = useTargetScale(edit, reduced);
  const dome = useTargetScale(!edit && !cancel, reduced, 1.025);
  const motion = reduced ? {} : { entering: ENTER, exiting: EXIT };
  const waves = (
    <Animated.View
      accessibilityElementsHidden
      style={[
        {
          height: 26,
          flexDirection: "row",
          gap: 2,
          alignItems: "center",
          justifyContent: "center",
          ...(state.target === "edit"
            ? { position: "absolute", right: 14, bottom: 10, transformOrigin: "right bottom" }
            : {}),
        },
        waveStyle,
      ]}
    >
      {Array.from({ length: 25 }, (_, index) => (
        <WaveformBar key={index} index={index} levels={levels} ink={ink} reduced={reduced} />
      ))}
    </Animated.View>
  );
  return (
    <>
      <Animated.View
        {...gesture.panHandlers}
        accessible
        accessibilityRole="button"
        accessibilityLabel={active ? gt`Stop dictation` : gt`Dictate message`}
        accessibilityState={{ disabled: props.disabled }}
        accessibilityActions={[
          { name: "activate" },
          { name: "escape", label: gt`Cancel dictation` },
        ]}
        onAccessibilityAction={({ nativeEvent }) =>
          !props.disabled &&
          (nativeEvent.actionName === "escape"
            ? void session.current?.cancel()
            : active
              ? void session.current?.stop()
              : session.current?.start(true))
        }
        style={[
          {
            width: 32,
            height: 32,
            alignItems: "center",
            justifyContent: "center",
            opacity: props.disabled ? 0.4 : 1,
            backgroundColor: state.inline && recording ? "#07c160" : "transparent",
            borderRadius: 16,
          },
          micStyle,
        ]}
      >
        {hud.sonar ? <InlineSonar /> : null}
        <SymbolView
          name="mic"
          size={18}
          tintColorClassName={state.inline && recording ? undefined : "accent-foreground-muted"}
          tintColor={state.inline && recording ? "white" : undefined}
        />
      </Animated.View>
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
            <Animated.View
              {...motion}
              accessibilityRole="alert"
              style={{
                maxWidth: window.width - 48,
                borderRadius: 999,
                paddingVertical: 12,
                paddingHorizontal: 20,
                backgroundColor: "rgba(46,50,48,0.94)",
              }}
            >
              {toast ? (
                <Text style={{ color: "white", fontSize: 13, textAlign: "center" }}>{toast}</Text>
              ) : (
                <ConversionPulse animated={hud.converting} />
              )}
            </Animated.View>
          </View>
        </OverlayPortal>
      ) : null}
      {hud.stageVisible ? (
        <OverlayPortal>
          {/* An in-window portal preserves the original mic responder and the keyboard owner. */}
          <Animated.View
            entering={reduced ? undefined : MASK_ENTER}
            exiting={reduced ? undefined : EXIT}
            pointerEvents="none"
            style={{ position: "absolute", inset: 0, backgroundColor: "rgba(42,42,44,0.88)" }}
          >
            {state.phase !== "finishing" ? (
              <Animated.View
                {...motion}
                style={[
                  {
                    position: "absolute",
                    bottom: Math.min(window.width * 0.625, 246) + insets.bottom,
                    borderRadius: 18,
                    paddingVertical: state.target === "edit" ? 18 : 14,
                    paddingHorizontal: state.target === "edit" ? 20 : 16,
                    justifyContent: "center",
                    alignItems: state.target === "edit" ? "flex-start" : "center",
                    paddingBottom: state.target === "edit" ? 32 : 14,
                    gap: 4,
                  },
                  bubbleStyle,
                  tintStyle,
                ]}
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
                    {hud.editText}
                  </Text>
                ) : null}
                {waves}
                {hud.remaining ? (
                  <Text
                    style={{
                      color: ink,
                      fontSize: 11.5,
                      fontWeight: "500",
                      fontVariant: ["tabular-nums"],
                    }}
                  >
                    {hud.remaining}
                  </Text>
                ) : null}
                <Animated.View
                  style={[
                    {
                      position: "absolute",
                      bottom: -5,
                      width: 12,
                      height: 12,
                      borderRadius: 2,
                      transform: [{ rotate: "45deg" }],
                    },
                    tintStyle,
                  ]}
                />
              </Animated.View>
            ) : null}
            {state.phase === "finishing" ? (
              <Animated.View
                {...motion}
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
                <ConversionPulse animated={hud.converting} />
              </Animated.View>
            ) : (
              <Animated.View
                {...motion}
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
                    {hud.instruction}
                  </Text>
                ) : null}
                <Animated.View
                  style={[
                    { position: "absolute", inset: 0, transformOrigin: "left center" },
                    leftWing,
                  ]}
                >
                  <Svg
                    width="100%"
                    height={stageHeight}
                    viewBox="0 0 393 300"
                    preserveAspectRatio="xMidYMax slice"
                  >
                    <Path
                      fill={cancel ? "#E0E0E2" : "rgba(94,94,97,0.88)"}
                      d="M -34.7 125.1 A 682.6 682.6 0 0 1 137.0 87.2 A 37.1 37.1 0 0 1 143.5 161.2 A 608.4 608.4 0 0 0 -9.6 194.9 Z"
                    />
                  </Svg>
                </Animated.View>
                <Animated.View
                  style={[
                    { position: "absolute", inset: 0, transformOrigin: "right center" },
                    rightWing,
                  ]}
                >
                  <Svg
                    width="100%"
                    height={stageHeight}
                    viewBox="0 0 393 300"
                    preserveAspectRatio="xMidYMax slice"
                  >
                    <Path
                      fill={edit ? "#E0E0E2" : "rgba(94,94,97,0.88)"}
                      d="M 256.0 87.2 A 682.6 682.6 0 0 1 427.7 125.1 L 402.6 194.9 A 608.4 608.4 0 0 0 249.5 161.2 A 37.1 37.1 0 0 1 256.0 87.2 Z"
                    />
                  </Svg>
                </Animated.View>
                <Animated.View style={[{ transformOrigin: "center bottom" }, dome]}>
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
                </Animated.View>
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
                  {hud.cancelLabel}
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
                  {gt`Slide here to edit text`}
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
                    ? gt`Release to insert`
                    : gt({ context: "voice input mode" })`Voice`}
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
              </Animated.View>
            )}
          </Animated.View>
        </OverlayPortal>
      ) : null}
    </>
  );
}

function useTargetScale(active: boolean, reduced: boolean, size = 1.065) {
  const scale = active ? size : 1;
  return useAnimatedStyle(() => ({
    transform: [{ scale: reduced ? scale : withSpring(scale, SPRING) }],
  }));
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
