import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated } from "react-native";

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
  const reduceMotion = useRef(true);
  const closing = useRef(false);
  const animationId = useRef(0);
  const target = useRef<{ value: number; complete?: () => void }>({ value: distance });
  const [presented, setPresented] = useState(visible);
  if (visible && !presented) setPresented(true);
  const run = useCallback(
    (value: number, complete?: () => void) => {
      const id = ++animationId.current;
      target.current = { value, ...(complete ? { complete } : {}) };
      animateMagpiePanel(offset, value, reduceMotion.current).start(({ finished }) => {
        if (id !== animationId.current) return;
        closing.current = false;
        if (finished) complete?.();
      });
    },
    [offset],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Native completion owns the mounted lifetime; OS accessibility changes finish the current target without losing a pending dismissal.
  useEffect(() => {
    let active = true;
    let preferenceRevision = 0;
    const complete = () => {
      if (active && !visible) setPresented(false);
    };
    target.current = { value: visible ? 0 : distance, complete };
    const transition = (reduced: boolean) => {
      if (!active) return;
      reduceMotion.current = reduced;
      run(target.current.value, target.current.complete);
    };
    const initialRevision = preferenceRevision;
    void AccessibilityInfo.isReduceMotionEnabled().then(
      (reduced) => {
        if (preferenceRevision === initialRevision) transition(reduced);
      },
      () => {
        if (preferenceRevision === initialRevision) transition(true);
      },
    );
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", (reduced) => {
      preferenceRevision += 1;
      transition(reduced);
    });
    return () => {
      active = false;
      animationId.current += 1;
      closing.current = false;
      subscription.remove();
      offset.stopAnimation();
    };
  }, [visible, distance, offset, run]);
  const close = useCallback(
    (onClosed: () => void) => {
      if (closing.current) return;
      closing.current = true;
      run(distance, onClosed);
    },
    [distance, run],
  );
  const settle = useCallback(() => run(0), [run]);
  return { offset, presented, close, settle };
}
