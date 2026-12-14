import { useEffect, useState } from "react";

export function useWarmSurface(active: boolean, visible: boolean, retain = true) {
  const [warm, setWarm] = useState(false);
  if (warm && !retain) setWarm(false);
  if (retain && visible && !warm) setWarm(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Schedule native surface creation after the first frame and cancel when the route loses focus.
  useEffect(() => {
    if (!retain || warm || !active) return;
    let idle: number | undefined;
    const frame = requestAnimationFrame(() => {
      idle = requestIdleCallback(() => setWarm(true), { timeout: 500 });
    });
    return () => {
      cancelAnimationFrame(frame);
      if (idle !== undefined) cancelIdleCallback(idle);
    };
  }, [active, retain, warm]);
  return warm;
}
