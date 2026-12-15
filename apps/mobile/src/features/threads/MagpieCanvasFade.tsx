import { useId } from "react";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

export function MagpieCanvasFade({ canvas, header = false }: { canvas: string; header?: boolean }) {
  const id = `canvas${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <Svg width="100%" height="100%" pointerEvents="none">
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="0" y2="100%">
          <Stop offset="0" stopColor={canvas} stopOpacity={header ? 1 : 0} />
          <Stop
            offset={header ? "50%" : "55%"}
            stopColor={canvas}
            stopOpacity={header ? 0.35 : 0.14}
          />
          <Stop offset="100%" stopColor={canvas} stopOpacity={0} />
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  );
}
