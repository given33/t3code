import * as Haptics from "expo-haptics";
import { useGT, useLocale } from "gt-react-native";
import { memo, useEffect, useLayoutEffect, useRef, useState, type ComponentRef } from "react";
import {
  AppState,
  Keyboard,
  PanResponder,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import Animated, {
  cancelAnimation,
  Easing,
  interpolateColor,
  runOnJS,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  useDerivedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { OverlayPortal } from "../../components/ui/OverlayPortal";
import {
  MAGPIE_VOICE_TIMING as timing,
  type MagpieVoiceState,
  type VoiceTarget,
} from "../threads/MagpieVoiceSession";
import { useDeviceType, useNativeLayoutMetrics } from "../../native/native-layout-metrics";
import { useComposerPopoverHost } from "../threads/ComposerPopoverHost";
import { getMagpieOmniBridge } from "../../native/magpieBridge";
import {
  SILENCE,
  useVoiceHud,
  useVoiceSessionKey,
  voiceBubbleFrame,
  type MagpieVoiceHudProps,
  type VoiceColumn,
} from "./MagpieVoiceHud.logic";

const ease = Easing.out(Easing.cubic);
const domePath = "M -8 211 A 592.6 592.6 0 0 1 401 211 L 401 310 L -8 310 Z";
const wingPath = "M -35 123 A 680 680 0 0 1 141 91 A 33 33 0 0 1 147 157 A 614 614 0 0 0 -13 189 Z";
type Motion = SharedValue<number>;
type Hud = ReturnType<typeof useVoiceHud>;

const WaveformBar = memo(function WaveformBar({
  levels,
  pulse,
  index,
  reduced,
}: {
  readonly levels: SharedValue<readonly number[]>;
  readonly pulse: Motion;
  readonly index: number;
  readonly reduced: boolean;
}) {
  const distance = Math.abs(index - 12);
  const response = Math.exp(-(distance ** 2) / 36) * (distance % 2 ? 0.78 : 1);
  const amplitude = useDerivedValue(() => {
    const samples = levels.value;
    const level =
      Math.max(samples[distance] ?? 0, (samples[0] ?? 0) * response) * (1 - (0.55 * distance) / 12);
    return reduced ? level : withTiming(level, { duration: 90, easing: ease });
  });
  const style = useAnimatedStyle(() => {
    const ripple = reduced ? 0 : (1 + Math.sin(pulse.value - distance * 0.82)) * 0.045;
    const base = 0.13 + ripple * (0.45 + response);
    return {
      transform: [{ scaleY: base + amplitude.value * (1 - base) }],
    };
  });
  return <Animated.View style={[styles.bar, style]} />;
});

function Wing({
  side,
  opening,
  exit,
  selected,
  geometry,
  locked,
  complete,
}: {
  readonly side: "cancel" | "edit";
  readonly opening: Motion;
  readonly exit: Motion;
  readonly selected: Motion;
  readonly geometry: Hud["geometry"];
  readonly locked: boolean;
  readonly complete: (target: VoiceTarget) => void;
}) {
  const gt = useGT();
  const left = side === "cancel";
  const bounds = geometry[side];
  const style = useAnimatedStyle(() => ({
    opacity: opening.value * (1 - exit.value),
    transform: [
      { translateY: (1 - opening.value) * 82 + exit.value * 196 },
      { scale: 0.9 + 0.1 * opening.value + 0.115 * selected.value },
    ],
  }));
  const highlight = useAnimatedStyle(() => ({ opacity: selected.value }));
  const hint = useAnimatedStyle(() => ({
    opacity: selected.value,
    transform: [{ translateY: (1 - selected.value) * 9 }],
  }));
  const label = useAnimatedStyle(() => ({
    color: interpolateColor(selected.value, [0, 1], ["#FFFFFF", "#141416"]),
  }));
  const title = left ? gt`Cancel` : locked ? gt`Convert to text` : gt`Slide here to edit text`;
  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        StyleSheet.absoluteFill,
        { transformOrigin: left ? "left center" : "right center" },
        style,
      ]}
    >
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, !left && styles.mirror]}>
        <Svg
          width="100%"
          height={geometry.stageHeight}
          viewBox="0 0 393 300"
          preserveAspectRatio="none"
        >
          <Path d={wingPath} fill="#515154" />
        </Svg>
        <Animated.View style={[StyleSheet.absoluteFill, highlight]}>
          <Svg
            width="100%"
            height={geometry.stageHeight}
            viewBox="0 0 393 300"
            preserveAspectRatio="none"
          >
            <Path d={wingPath} fill="#F0F0F2" />
          </Svg>
        </Animated.View>
      </View>
      <Pressable
        disabled={!locked}
        accessible={locked}
        accessibilityRole="button"
        accessibilityLabel={title}
        onPress={() => complete(side)}
        style={[
          styles.wingButton,
          {
            left: bounds.left - geometry.left,
            top: bounds.top - geometry.top,
            width: bounds.right - bounds.left,
            height: bounds.bottom - bounds.top,
          },
        ]}
      >
        {!locked && (
          <Animated.View style={[styles.hint, hint]}>
            <Text numberOfLines={1} adjustsFontSizeToFit style={styles.hintText}>
              {left ? gt`Release to cancel` : gt`Release to edit text`}
            </Text>
          </Animated.View>
        )}
        <Animated.Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[styles.label, label, { transform: [{ rotate: left ? "-10deg" : "10deg" }] }]}
        >
          {title}
        </Animated.Text>
      </Pressable>
    </Animated.View>
  );
}

function VoiceStage({
  hud,
  stage,
  levels,
  reduced,
}: {
  readonly hud: Hud;
  readonly stage: MagpieVoiceState;
  readonly levels: SharedValue<readonly number[]>;
  readonly reduced: boolean;
}) {
  const gt = useGT();
  const { geometry, recording, session } = hud;
  const locale = useLocale();
  const { stageWidth, stageHeight, editWidth, editHeight, bubbleBottom, centerOffset } = geometry;
  const container = useRef<ComponentRef<typeof View>>(null);
  const opening = useSharedValue(reduced ? 1 : 0);
  const exit = useSharedValue(0);
  const cancel = useSharedValue(0);
  const edit = useSharedValue(0);
  const ready = useSharedValue(0);
  const spin = useSharedValue(0);
  const pulse = useSharedValue(0);
  const blink = useSharedValue(1);
  const locked = stage.inline && recording;
  const complete = (target: VoiceTarget) => session.current?.complete(target);
  const finishExit = hud.exited;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drive Reanimated UI-thread entrance and exit values for this recording lifecycle
  useEffect(() => {
    if (recording) {
      exit.set(0);
      opening.set(
        reduced ? 1 : withTiming(1, { duration: timing.enter, easing: Easing.out(Easing.quad) }),
      );
    } else if (reduced) finishExit();
    else
      exit.set(
        withTiming(1, { duration: timing.exit, easing: Easing.inOut(Easing.quad) }, (finished) => {
          if (finished) runOnJS(finishExit)();
        }),
      );
    return () => {
      cancelAnimation(opening);
      cancelAnimation(exit);
    };
  }, [exit, opening, recording, reduced, finishExit]);
  const target = stage.target;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animate the UI-thread wing and cursor values when the gesture target changes
  useEffect(() => {
    const animate = (value: number) =>
      reduced
        ? value
        : withTiming(value, { duration: timing.morph, easing: Easing.inOut(Easing.quad) });
    cancel.set(animate(target === "cancel" ? 1 : 0));
    edit.set(animate(target === "edit" ? 1 : 0));
    if (target === "edit" && !reduced)
      blink.set(withRepeat(withTiming(0.12, { duration: 510 }), 120, true));
    else blink.set(1);
    return () => cancelAnimation(blink);
  }, [blink, cancel, edit, reduced, target]);
  const audioReady = stage.phase === "recording" || stage.phase === "finishing";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- switch Reanimated UI-thread values from startup spinner to live waveform on native audio readiness
  useEffect(() => {
    ready.set(Number(audioReady));
    if (audioReady && !reduced) {
      pulse.set(withRepeat(withTiming(2 * Math.PI, { duration: 1100, easing: Easing.linear }), 56));
    } else if (!reduced) {
      spin.set(withRepeat(withTiming(360, { duration: 700, easing: Easing.linear }), 5));
    }
    return () => {
      cancelAnimation(spin);
      cancelAnimation(pulse);
    };
  }, [audioReady, pulse, ready, reduced, spin]);
  const mask = useAnimatedStyle(() => ({ opacity: opening.value * (1 - exit.value) }));
  const dome = useAnimatedStyle(() => ({
    opacity: opening.value * (1 - exit.value),
    transform: [
      {
        translateY: (1 - opening.value) * 68 + exit.value * 132 + (cancel.value + edit.value) * 10,
      },
    ],
  }));
  const dim = useAnimatedStyle(() => ({ opacity: cancel.value + edit.value }));
  const bubble = useAnimatedStyle(() => {
    const frame = voiceBubbleFrame(stageWidth, editWidth, cancel.value, edit.value, editHeight);
    const progress = opening.value;
    const leaving = exit.value;
    return {
      width: frame.width,
      height: frame.height,
      opacity: Math.min(1, progress * 1.25) * (1 - leaving ** 3),
      backgroundColor: interpolateColor(cancel.value, [0, 1], ["#95EC69", "#FA5151"], "RGB", {
        gamma: 1,
      }),
      transform: [
        {
          translateX:
            centerOffset + frame.offset + (1 - cancel.value) * leaving * stageWidth * 0.22,
        },
        { translateY: (1 - progress) * 102 + leaving * (bubbleBottom - 42) * (1 - cancel.value) },
        {
          scale:
            0.84 +
            0.16 * progress +
            0.06 * Math.sin(progress * Math.PI) -
            leaving * (0.49 + 0.24 * cancel.value),
        },
      ],
    };
  });
  const tail = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(cancel.value, [0, 1], ["#95EC69", "#FA5151"], "RGB", {
      gamma: 1,
    }),
    opacity: Math.max(0, 1 - exit.value * 5),
    transform: [
      { translateX: voiceBubbleFrame(stageWidth, editWidth, cancel.value, edit.value).tail },
      { rotate: "45deg" },
    ],
  }));
  const wave = useAnimatedStyle(() => ({
    opacity: ready.value * Math.max(0, 1 - exit.value * 5),
    transform: [
      { translateX: edit.value * (editWidth / 2 - 39) },
      { translateY: edit.value * (editHeight / 2 - 24) },
      { scale: 1 - 0.56 * edit.value - 0.55 * cancel.value },
    ],
  }));
  const spinner = useAnimatedStyle(() => ({
    opacity: 1 - ready.value,
    transform: [{ rotate: `${spin.value}deg` }],
  }));
  const transcript = useAnimatedStyle(() => ({
    opacity: Math.max(0, edit.value * 2 - 1) * (1 - exit.value),
  }));
  const cursor = useAnimatedStyle(() => ({ opacity: blink.value }));
  const domeLabel =
    target !== "insert"
      ? gt({ context: "voice input mode" })`Voice`
      : locale.startsWith("zh")
        ? locked
          ? "轻点转文字"
          : "松开转文字"
        : gt`Convert to text`;
  return (
    <View
      ref={container}
      onLayout={() =>
        container.current?.measure((_left, _top, width, height, pageX, pageY) => {
          if (width > 0 && height > 0) hud.setViewport({ width, height, pageX, pageY });
        })
      }
      pointerEvents={locked ? "auto" : "none"}
      accessibilityViewIsModal={locked}
      onAccessibilityEscape={() => complete("cancel")}
      style={[styles.stage, hud.column]}
    >
      <Animated.View style={[styles.mask, mask]} />
      <Animated.View style={[styles.bubble, { bottom: bubbleBottom }, bubble]}>
        <Animated.View style={[styles.tail, tail]} />
        <Animated.View style={[styles.spinner, spinner]} />
        <Animated.View
          style={[styles.transcript, { width: Math.max(0, editWidth - 36) }, transcript]}
        >
          <Text
            numberOfLines={editHeight < 102 ? 1 : 2}
            adjustsFontSizeToFit
            ellipsizeMode="head"
            style={styles.text}
          >
            {target === "edit" ? stage.text : null}
            <Animated.Text style={[styles.cursor, cursor]}>{"▏"}</Animated.Text>
          </Text>
        </Animated.View>
        <Animated.View accessibilityElementsHidden style={[styles.wave, wave]}>
          {Array.from({ length: 25 }, (_, index) => (
            <WaveformBar
              key={index}
              levels={levels}
              pulse={pulse}
              index={index}
              reduced={reduced}
            />
          ))}
        </Animated.View>
        {hud.remaining && (
          <Text numberOfLines={1} adjustsFontSizeToFit style={styles.countdown}>
            {hud.remaining}
          </Text>
        )}
      </Animated.View>
      <View
        style={{
          position: "absolute",
          top: geometry.top,
          left: geometry.left,
          width: stageWidth,
          height: stageHeight,
        }}
        pointerEvents="box-none"
      >
        <Wing
          side="cancel"
          opening={opening}
          exit={exit}
          selected={cancel}
          geometry={geometry}
          locked={locked}
          complete={complete}
        />
        <Wing
          side="edit"
          opening={opening}
          exit={exit}
          selected={edit}
          geometry={geometry}
          locked={locked}
          complete={complete}
        />
        <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, dome]}>
          <Svg
            pointerEvents="none"
            width="100%"
            height={stageHeight}
            viewBox="0 0 393 300"
            preserveAspectRatio="none"
          >
            <Defs>
              <LinearGradient id="voiceDome" x1="0" x2="0" y1="0" y2="1">
                <Stop offset="0%" stopColor="#9E9EA1" />
                <Stop offset="100%" stopColor="#D3D3D5" />
              </LinearGradient>
            </Defs>
            <Path
              d={domePath}
              fill="url(#voiceDome)"
              stroke="rgba(255,255,255,0.22)"
              strokeWidth={2}
            />
          </Svg>
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, dim]}>
            <Svg width="100%" height={stageHeight} viewBox="0 0 393 300" preserveAspectRatio="none">
              <Path d={domePath} fill="#4A4A4C" />
            </Svg>
          </Animated.View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={domeLabel}
            accessible={locked}
            disabled={!locked}
            onPress={() => complete("insert")}
            style={[
              styles.domeButton,
              { bottom: geometry.domeClearance, paddingTop: Math.min(19, stageHeight * 0.064) },
            ]}
          >
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[styles.label, { color: target === "insert" ? "#141416" : "white" }]}
            >
              {domeLabel}
            </Text>
          </Pressable>
        </Animated.View>
      </View>
    </View>
  );
}

export function MagpieVoiceHud(props: MagpieVoiceHudProps) {
  return <VoiceHudSession key={useVoiceSessionKey(props)} {...props} />;
}

function VoiceHudSession(props: MagpieVoiceHudProps) {
  const window = useWindowDimensions();
  const metrics = useNativeLayoutMetrics();
  const pad = useDeviceType() === "pad";
  const host = useComposerPopoverHost();
  const pane = pad ? host : null;
  const [column, setColumn] = useState<VoiceColumn | null>(null);
  const insets = useSafeAreaInsets();
  const safe = metrics?.safeArea ?? insets;
  const keyboardHeight = useKeyboardState((keyboard) => keyboard.height);
  const gt = useGT();
  const reduced = useReducedMotion();
  const micScale = useSharedValue(1);
  const micStyle = useAnimatedStyle(() => ({ transform: [{ scale: micScale.value }] }));
  const levels = useSharedValue(SILENCE);
  const [bridge] = useState(getMagpieOmniBridge);
  const hud = useVoiceHud(props, {
    pad,
    column,
    width: metrics?.width ?? window.width,
    height: metrics?.height ?? window.height,
    ...safe,
    fontScale: window.fontScale,
    keyboardHeight,
    hidesTabBar: typeof bridge?.setVoiceOverlayVisible === "function",
    reduced,
    sample: (samples) => levels.set(samples),
    dismissKeyboard: Keyboard.dismiss,
    select: () => void Haptics.selectionAsync().catch(() => undefined),
    scale: (value) => micScale.set(withTiming(value, { duration: 85 })),
  });
  const { stageVisible, session } = hud;
  const overlayVisible = stageVisible || !!hud.toast || hud.state.phase === "finishing";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measure the conversation column in the RN portal's coordinates without following the keyboard's vertical transform
  useLayoutEffect(() => {
    if (!pane || !overlayVisible) return;
    let cancelled = false;
    pane.hostRef.current?.measure((_x, _y, width, _height, left) => {
      if (cancelled || width <= 0) return;
      setColumn((current) =>
        current?.left === left && current.width === width ? current : { left, width },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [pane, overlayVisible]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize native tab visibility and release dictation when the app loses foreground focus
  useEffect(() => {
    if (!stageVisible) return;
    const restore = () => void bridge?.setVoiceOverlayVisible?.(false).catch(() => undefined);
    const leave = () => {
      restore();
      void session.current?.cancel();
    };
    if (AppState.currentState && AppState.currentState !== "active") {
      leave();
      return;
    }
    void bridge?.setVoiceOverlayVisible?.(true).catch(leave);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") leave();
    });
    return () => {
      subscription.remove();
      restore();
    };
  }, [bridge, session, stageVisible]);
  const [gesture] = useState(() => PanResponder.create(hud.handlers));
  return (
    <>
      <Animated.View
        {...gesture.panHandlers}
        accessible
        accessibilityRole="button"
        accessibilityLabel={hud.active ? gt`Stop dictation` : gt`Dictate message`}
        accessibilityState={{ disabled: props.disabled }}
        accessibilityActions={[
          { name: "activate" },
          { name: "escape", label: gt`Cancel dictation` },
        ]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (props.disabled) return;
          if (nativeEvent.actionName === "escape") void hud.session.current?.cancel();
          else if (hud.active) hud.session.current?.complete("insert");
          else hud.session.current?.start(true);
        }}
        style={[styles.mic, { opacity: props.disabled ? 0.4 : 1 }, micStyle]}
      >
        <SymbolView name="mic" size={18} tintColorClassName="accent-foreground-muted" />
      </Animated.View>
      {hud.stage && (
        <OverlayPortal>
          <VoiceStage hud={hud} stage={hud.stage} levels={levels} reduced={reduced} />
        </OverlayPortal>
      )}
      {hud.toast || (hud.state.phase === "finishing" && !hud.stage) ? (
        <OverlayPortal>
          <View
            pointerEvents="none"
            style={[
              styles.stage,
              { ...safe, bottom: Math.max(safe.bottom, keyboardHeight), justifyContent: "center" },
              column,
            ]}
          >
            <Text accessibilityRole="alert" style={styles.toast}>
              {hud.toast ?? gt`Converting to text...`}
            </Text>
          </View>
        </OverlayPortal>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  mic: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  stage: { position: "absolute", inset: 0, alignItems: "center", overflow: "hidden" },
  mask: { position: "absolute", inset: 0, backgroundColor: "rgba(0,0,0,0.78)" },
  bubble: {
    position: "absolute",
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  tail: { position: "absolute", width: 13, height: 13, borderRadius: 2, bottom: -5 },
  wave: { position: "absolute", flexDirection: "row", gap: 1.35, alignItems: "center" },
  bar: { width: 1.8, height: 32, borderRadius: 1, backgroundColor: "#2B5B1E" },
  spinner: {
    position: "absolute",
    height: 25,
    width: 25,
    borderRadius: 13,
    borderWidth: 1.6,
    borderColor: "rgba(43,91,30,0.2)",
    borderTopColor: "#2B5B1E",
    borderLeftColor: "#2B5B1E",
  },
  transcript: { position: "absolute", top: 15, bottom: 36, left: 18 },
  text: { fontSize: 17, lineHeight: 24, color: "#141416" },
  cursor: { color: "#07C160" },
  countdown: {
    position: "absolute",
    bottom: 5,
    maxWidth: "90%",
    fontSize: 12,
    fontVariant: ["tabular-nums"],
    color: "#173412",
  },
  mirror: { transform: [{ scaleX: -1 }] },
  wingButton: {
    position: "absolute",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 9,
  },
  hint: { position: "absolute", bottom: "95%", maxWidth: "95%" },
  hintText: { fontSize: 13, color: "rgba(240,240,242,0.75)" },
  label: { fontSize: 15.5, fontWeight: "600", textAlign: "center" },
  domeButton: {
    position: "absolute",
    top: "64%",
    width: "100%",
    alignItems: "center",
  },
  toast: {
    color: "white",
    fontSize: 13,
    width: "86%",
    maxWidth: 480,
    borderRadius: 24,
    overflow: "hidden",
    backgroundColor: "rgba(46,50,48,0.94)",
    paddingVertical: 12,
    paddingHorizontal: 20,
    textAlign: "center",
  },
});
