import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Animated } from "react-native";
import { readReduceMotionPreference, subscribeReduceMotion } from "../../lib/appState";

export function animateMagpiePanel(value: Animated.Value, toValue: number, reduceMotion: boolean) {
  return reduceMotion
    ? Animated.timing(value, { toValue, duration: 0, useNativeDriver: true })
    : Animated.spring(value, {
        toValue,
        damping: 28,
        stiffness: 320,
        mass: 0.9,
        overshootClamping: true,
        useNativeDriver: true,
      });
}

export function useMagpiePanelMotion(visible: boolean, distance: number) {
  const [offset] = useState(() => new Animated.Value(distance));
  const reduceMotion = useSyncExternalStore(subscribeReduceMotion, readReduceMotionPreference);
  const animationId = useRef(0);
  const pendingClose = useRef<(() => void) | undefined>(undefined);
  const [presented, setPresented] = useState(visible);
  if (visible && !presented) setPresented(true);
  const run = useCallback(
    (value: number, complete?: () => void) => {
      const id = ++animationId.current;
      animateMagpiePanel(offset, value, reduceMotion ?? true).start(({ finished }) => {
        if (id !== animationId.current) return;
        pendingClose.current = undefined;
        if (finished) complete?.();
      });
    },
    [offset, reduceMotion],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Native completion owns the mounted lifetime; OS accessibility changes finish the current target without losing a pending dismissal.
  useLayoutEffect(() => {
    if (!presented) {
      offset.setValue(distance);
      return;
    }
    if (!visible) run(distance, () => setPresented(false));
    else if (pendingClose.current) run(distance, pendingClose.current);
    else if (reduceMotion !== null) run(0);
    return () => {
      animationId.current += 1;
      offset.stopAnimation();
    };
  }, [visible, presented, distance, offset, run, reduceMotion]);
  const close = useCallback(
    (onClosed: () => void) => {
      if (pendingClose.current) return;
      pendingClose.current = onClosed;
      run(distance, onClosed);
    },
    [distance, run],
  );
  const settle = useCallback(() => run(0), [run]);
  if (reduceMotion !== false) {
    return { offset, opacity: reduceMotion && visible ? 1 : 0, scale: 1, presented, close, settle };
  }
  const inputRange = distance < 0 ? [distance, 0] : [0, Math.max(1, distance)];
  const opacity = offset.interpolate({
    inputRange,
    outputRange: distance < 0 ? [0, 1] : [1, 0],
    extrapolate: "clamp",
  });
  const scale = offset.interpolate({
    inputRange,
    outputRange: distance < 0 ? [0.96, 1] : [1, 0.96],
    extrapolate: "clamp",
  });
  return { offset, opacity, scale, presented, close, settle };
}
