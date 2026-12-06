import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  PanResponder,
  Platform,
  Pressable,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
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
  const [editDraft, setEditDraft] = useState<string | null>(null);
  const [state, setState] = useState<MagpieVoiceState>({
    phase: "idle",
    inline: false,
    target: "insert",
    text: "",
    level: 0,
  });
  const [elapsed, setElapsed] = useState(0);
  const insertText = useEffectEvent((text: string, edit: boolean) => {
    if (edit) setEditDraft(text);
    else props.onInsert(text, false);
  });
  const session = useRef<MagpieVoiceSession | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- own the native dictation subscription and cancel it when this keyed thread session unmounts
  useEffect(() => {
    if (!adapter || props.disabled) return;
    const current = new MagpieVoiceSession(
      adapter,
      (next) => {
        if (next.phase === "starting") setElapsed(0);
        setState(next);
      },
      (text, edit) => insertText(text, edit),
    );
    session.current = current;
    return () => {
      session.current = null;
      current.dispose();
    };
  }, [adapter, props.disabled]);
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
  const press = useEffectEvent(() => session.current?.press());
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
  const release = useEffectEvent(() => session.current?.release());
  const cancelGesture = useEffectEvent(() => void session.current?.cancel());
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
  const bubbleWidth = cancel ? 84 : 162;
  const bubbleCenter = cancel
    ? Math.max(window.width * 0.164, 64)
    : state.target === "edit"
      ? window.width * 0.79
      : window.width / 2;
  const waves = (
    <View
      accessibilityElementsHidden
      style={{
        height: 26,
        flexDirection: "row",
        gap: 2,
        alignItems: "center",
        justifyContent: "center",
        transform: [{ scaleX: cancel ? 0.56 : 1 }],
      }}
    >
      {[
        { id: "left", count: 6, offset: 0 },
        { id: "center", count: 13, offset: 6 },
        { id: "right", count: 6, offset: 12 },
      ].map(({ id, count, offset }) => (
        <View key={id} style={{ height: 26, flexDirection: "row", gap: 2, alignItems: "center" }}>
          {Array.from({ length: count }, (_, index) => (
            <View
              key={index}
              style={{
                width: 2,
                height:
                  4 +
                  Math.round(
                    22 * state.level * (0.35 + 0.65 * Math.abs(Math.sin((index + offset) * 1.7))),
                  ),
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
        }}
      >
        <SymbolView
          name={active ? "stop.fill" : "mic"}
          size={18}
          tintColorClassName="accent-foreground-muted"
        />
      </View>
      {editDraft !== null ? (
        <OverlayPortal>
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            style={{
              position: "absolute",
              inset: 0,
              justifyContent: "center",
              padding: 24,
              backgroundColor: "rgba(42,42,44,0.88)",
            }}
          >
            <View
              accessibilityViewIsModal
              className="border-border bg-card"
              style={{
                borderRadius: 18,
                padding: 16,
                gap: 12,
                borderWidth: 1,
              }}
            >
              <Text
                className="text-foreground"
                style={{
                  fontSize: 14,
                  lineHeight: 20,
                  fontWeight: "600",
                }}
              >
                {gt("Edit dictation")}
              </Text>
              <TextInput
                className="text-foreground"
                autoFocus
                multiline
                accessibilityLabel={gt("Dictated text")}
                value={editDraft}
                onChangeText={setEditDraft}
                style={{
                  minHeight: 100,
                  maxHeight: 220,
                  fontSize: 16,
                  lineHeight: 26,
                }}
              />
              <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 20 }}>
                <Pressable accessibilityRole="button" onPress={() => setEditDraft(null)}>
                  <Text>{gt("Cancel")}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={!editDraft.trim()}
                  onPress={() => {
                    const text = editDraft;
                    setEditDraft(null);
                    if (text.trim()) props.onInsert(text, true);
                  }}
                >
                  <Text>{gt("Insert")}</Text>
                </Pressable>
              </View>
            </View>
          </KeyboardAvoidingView>
        </OverlayPortal>
      ) : null}
      {state.inline && active ? (
        <OverlayPortal>
          <View
            pointerEvents="box-none"
            style={{ position: "absolute", left: 12, right: 12, bottom: insets.bottom + 96 }}
          >
            <Pressable
              accessibilityLabel={gt("Finish dictation")}
              onPress={() => void session.current?.stop()}
              style={{ padding: 10, borderRadius: 18, backgroundColor: "#95EC69" }}
            >
              <Text style={{ color: "#367A23", fontSize: 12 }}>
                {state.phase === "finishing"
                  ? gt("Finishing...")
                  : state.text || gt("Listening...")}
              </Text>
            </Pressable>
            <Pressable
              accessibilityLabel={gt("Cancel dictation")}
              onPress={() => void session.current?.cancel()}
            >
              <Text>{gt("Cancel")}</Text>
            </Pressable>
          </View>
        </OverlayPortal>
      ) : null}
      {state.phase === "error" ? (
        <Text accessibilityRole="alert" style={{ position: "absolute", bottom: 88, fontSize: 12 }}>
          {state.error}
        </Text>
      ) : null}
      {active && !state.inline ? (
        <OverlayPortal>
          {/* An in-window portal preserves the original mic responder and the keyboard owner. */}
          <View
            pointerEvents="none"
            style={{ position: "absolute", inset: 0, backgroundColor: "rgba(42,42,44,0.88)" }}
          >
            <View
              style={{
                position: "absolute",
                width: bubbleWidth,
                minHeight: 82,
                left: bubbleCenter - bubbleWidth / 2,
                bottom: Math.min(window.width * 0.625, 246) + insets.bottom,
                borderRadius: 18,
                backgroundColor: bubbleColor,
                paddingVertical: 14,
                paddingHorizontal: 16,
                justifyContent: "center",
                alignItems: "center",
                gap: 4,
              }}
            >
              {waves}
              <Text
                style={{
                  color: ink,
                  fontSize: 11.5,
                  fontWeight: "500",
                  fontVariant: ["tabular-nums"],
                }}
              >
                {Math.max(0, 60 - elapsed)}s
              </Text>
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
            {state.phase === "finishing" ? (
              <View
                accessibilityRole="progressbar"
                style={{
                  position: "absolute",
                  bottom: insets.bottom + 72,
                  alignSelf: "center",
                  paddingVertical: 8,
                  paddingHorizontal: 18,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: "rgba(255,255,255,0.14)",
                  backgroundColor: "rgba(46,50,48,0.94)",
                }}
              >
                <Text style={{ color: "white", fontSize: 13 }}>{gt("Finishing...")}</Text>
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
                  <G>
                    <Path
                      fill={cancel ? "#E0E0E2" : "rgba(94,94,97,0.88)"}
                      d="M -34.7 125.1 A 682.6 682.6 0 0 1 137.0 87.2 A 37.1 37.1 0 0 1 143.5 161.2 A 608.4 608.4 0 0 0 -9.6 194.9 Z"
                    />
                  </G>
                  <G>
                    <Path
                      fill={state.target === "edit" ? "#E0E0E2" : "rgba(94,94,97,0.88)"}
                      d="M 256.0 87.2 A 682.6 682.6 0 0 1 427.7 125.1 L 402.6 194.9 A 608.4 608.4 0 0 0 249.5 161.2 A 37.1 37.1 0 0 1 256.0 87.2 Z"
                    />
                  </G>
                  <Path
                    fill="url(#magpie-voice-dome)"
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
                  {gt("Edit")}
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
                  {gt("Release to insert")}
                </Text>
                <View
                  style={{
                    position: "absolute",
                    bottom: 0,
                    height: insets.bottom,
                    left: 0,
                    right: 0,
                    backgroundColor: "#C5C5C5",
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
