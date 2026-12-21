import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { useGT } from "gt-react-native";
import { useMagpieEmbed } from "../threads/MagpieEmbedContext";
import {
  MagpieVoiceSession,
  magpieVoiceGesture,
  type MagpieVoiceState,
} from "../threads/MagpieVoiceSession";

export type MagpieVoiceHudProps = {
  readonly environmentId?: string | null;
  readonly threadKey: string;
  readonly disabled?: boolean;
  readonly onFocus?: () => void;
  readonly onInsert: (text: string, edit: boolean) => void;
};

export const SILENCE: readonly number[] = Array.from({ length: 13 }, () => 0);

type VoiceViewport = { width: number; height: number; pageX: number; pageY: number };
export type VoiceColumn = { left: number; width: number };

type VoiceInsets = {
  readonly pad?: boolean;
  readonly top?: number;
  readonly left?: number;
  readonly right?: number;
  readonly keyboardHeight?: number;
  readonly fontScale?: number;
};

export function voiceStageGeometry(
  width: number,
  height: number,
  bottom: number,
  tabInset = 0,
  safe: VoiceInsets = {},
) {
  const safeWidth = Math.max(0, width - (safe.left ?? 0) - (safe.right ?? 0));
  const inset = Math.max(0, bottom - 34, tabInset, safe.keyboardHeight ?? 0);
  const available = Math.max(0, height - (safe.top ?? 0) - inset);
  const stageWidth = safe.pad
    ? safeWidth
    : Math.min(safeWidth, 720, Math.max(320, available * 1.5));
  const stageHeight = Math.min(stageWidth * 0.76336, safe.pad ? 300 : 400, available * 0.55);
  const left = (safe.left ?? 0) + (safeWidth - stageWidth) / 2;
  const top = height - inset - stageHeight;
  const editHeight = Math.min(
    102 + 48 * Math.max(0, (safe.fontScale ?? 1) - 1),
    Math.max(0, available - stageHeight * 0.74 - 24),
  );
  const bubbleBottom = Math.min(
    available - editHeight - 12,
    Math.max(stageHeight + 25, Math.min(stageHeight + 80, available * 0.435)),
  );
  const wing = (start: number, end: number) => ({
    left: left + stageWidth * start,
    right: left + stageWidth * end,
    top: top + stageHeight * 0.26,
    bottom: top + stageHeight * 0.61,
  });
  return {
    stageWidth,
    stageHeight,
    inset,
    left,
    top,
    centerOffset: left + stageWidth / 2 - width / 2,
    cancel: wing(0, 0.45),
    edit: wing(0.55, 1),
    bubbleBottom: inset + Math.max(0, bubbleBottom),
    editWidth: safe.pad
      ? safeWidth - Math.min(48, safeWidth * 0.1)
      : Math.min(safeWidth * 0.9, Math.max(420, stageWidth * 0.84)),
    editHeight,
    domeClearance: Math.max(0, bottom - inset),
  };
}

export function voiceBubbleFrame(
  width: number,
  editWidth: number,
  cancel: number,
  edit: number,
  editHeight = 102,
) {
  "worklet";
  const normal = Math.min(width * 0.42, 162);
  const bubbleWidth =
    normal + (Math.min(86, normal) - normal) * cancel + (editWidth - normal) * edit;
  const offset = Math.max(-160, Math.max(53, width * 0.164) - width / 2) * cancel;
  return {
    width: bubbleWidth,
    height: Math.min(78, editHeight) + edit * Math.max(0, editHeight - 78),
    offset,
    tail: Math.min(128, editWidth * 0.32, width * 0.29) * edit,
  };
}

export function useVoiceSessionKey(props: MagpieVoiceHudProps) {
  const { hostId, environmentId, generation } = useMagpieEmbed(props.environmentId);
  return JSON.stringify([hostId, environmentId, generation, props.threadKey, !!props.disabled]);
}

type Gesture = { dx: number; dy: number; x0: number; y0: number; moveX: number; moveY: number };

export function useVoiceHud(
  props: MagpieVoiceHudProps,
  input: VoiceInsets & {
    readonly width: number;
    readonly height: number;
    readonly column?: VoiceColumn | null;
    readonly bottom: number;
    readonly hidesTabBar?: boolean;
    readonly reduced: boolean;
    readonly sample: (levels: readonly number[]) => void;
    readonly select: () => void;
    readonly scale: (value: number) => void;
    readonly dismissKeyboard?: () => void;
  },
) {
  const { dictationAdapter: adapter, bottomTabInset } = useMagpieEmbed(props.environmentId);
  const gt = useGT();
  const [state, setState] = useState<MagpieVoiceState>({
    phase: "idle",
    inline: false,
    target: "insert",
    text: "",
    level: 0,
  });
  const [elapsed, setElapsed] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const samples = useRef(SILENCE);
  const previousState = useRef(state);
  const [stage, setStage] = useState<MagpieVoiceState | null>(null);
  const [viewport, setViewport] = useState<VoiceViewport | null>(null);
  const insertText = useEffectEvent((text: string, edit: boolean) => {
    props.onInsert(text, edit);
    if (edit) props.onFocus?.();
  });
  const onState = useEffectEvent((next: MagpieVoiceState) => {
    const previous = previousState.current;
    previousState.current = next;
    if (next.phase === "starting" && previous.phase !== "starting") {
      if (!stage) setViewport(null);
      setElapsed(0);
      samples.current = SILENCE;
      input.sample(SILENCE);
      setToast(null);
      input.dismissKeyboard?.();
      input.select();
    }
    if (next.phase === "recording" || next.phase === "starting") {
      if (next.target !== previous.target) input.select();
      if (
        next.level !== previous.level ||
        (next.text === previous.text &&
          next.target === previous.target &&
          samples.current.some((sample) => sample !== next.level))
      ) {
        samples.current = [
          Number.isFinite(next.level) ? next.level : 0,
          ...samples.current.slice(0, 12),
        ];
        input.sample(samples.current);
      }
    }
    if (
      previous.phase === next.phase &&
      previous.inline === next.inline &&
      previous.target === next.target &&
      previous.error === next.error &&
      previous.notice === next.notice &&
      (next.target !== "edit" || previous.text === next.text)
    )
      return;
    if (next.notice === "permissionReady")
      setToast(gt`Microphone access is ready. Tap again to dictate.`);
    if (next.phase === "error")
      setToast(
        next.error?.includes("timed out")
          ? gt`Dictation timed out. Please try again.`
          : gt`Could not start dictation. Check microphone and speech recognition access.`,
      );
    if (next.phase === "starting" || next.phase === "recording") setStage(next);
    else if (input.reduced) setStage(null);
    else if (next.phase === "finishing") setStage(next);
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
  const recording = state.phase === "recording" || state.phase === "starting";
  const active = recording || state.phase === "finishing";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- update the native recording countdown while its interval is active
  useEffect(() => {
    if (!recording) return;
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const seconds = Math.floor((Date.now() - started) / 1000);
      setElapsed(seconds);
      if (seconds < 60) timer = setTimeout(tick, 1000);
    };
    timer = setTimeout(tick, 50_000);
    return () => clearTimeout(timer);
  }, [recording]);
  const geometry = voiceStageGeometry(
    input.column?.width ?? viewport?.width ?? input.width,
    viewport?.height ?? input.height,
    input.bottom,
    input.hidesTabBar ? 0 : bottomTabInset,
    input,
  );
  const pageX = input.column?.left ?? viewport?.pageX ?? 0;
  const pageY = viewport?.pageY ?? 0;
  const shouldStart = useEffectEvent(() => !props.disabled);
  const press = useEffectEvent(() => {
    if (!input.reduced) input.scale(0.89);
    session.current?.press();
  });
  const move = useEffectEvent((event: Gesture) =>
    session.current?.move(
      event.dx,
      event.dy,
      magpieVoiceGesture(
        { x: event.x0 - pageX, y: event.y0 - pageY },
        { x: event.moveX - pageX, y: event.moveY - pageY },
        geometry.cancel,
        geometry.edit,
      ),
    ),
  );
  const release = useEffectEvent((cancel: boolean) => {
    if (!input.reduced) input.scale(1);
    if (cancel) void session.current?.cancel();
    else session.current?.release();
  });
  const [handlers] = useState(() => ({
    onStartShouldSetPanResponder: () => shouldStart(),
    onPanResponderGrant: () => press(),
    onPanResponderMove: (_event: unknown, event: Gesture) => move(event),
    onPanResponderRelease: () => release(false),
    onPanResponderTerminate: () => release(true),
    onPanResponderTerminationRequest: () => false,
  }));
  const stageVisible = stage !== null;
  const closingStage = recording ? null : stage;
  const exited = useCallback(
    () => setStage((current) => (current === closingStage ? null : current)),
    [closingStage],
  );
  return {
    stage,
    column: input.column,
    geometry,
    setViewport,
    exited,
    state,
    session,
    active,
    recording,
    toast,
    handlers,
    stageVisible,
    locked: state.inline && recording,
    converting: state.phase === "finishing" && !input.reduced,
    remaining:
      stageVisible && elapsed >= 50
        ? gt`${{ seconds: Math.max(0, 60 - elapsed) }} seconds left`
        : null,
    instruction:
      stageVisible && state.target !== "insert"
        ? state.target === "cancel"
          ? gt`Release to cancel`
          : gt`Release to edit text`
        : null,
    cancelLabel: stageVisible ? gt`Cancel` : null,
    editText: stage?.target === "edit" ? stage.text : null,
  };
}
