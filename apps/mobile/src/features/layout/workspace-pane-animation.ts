import { Easing, ReduceMotion } from "react-native-reanimated";

/** Panes can open and close together; matching duration and easing prevents the center pane from wobbling. */
export const WORKSPACE_PANE_TIMING = {
  duration: 240,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
} as const;
