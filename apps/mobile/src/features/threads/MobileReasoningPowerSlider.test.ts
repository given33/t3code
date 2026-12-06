import { describe, expect, it, vi } from "vite-plus/test";
vi.mock("expo-haptics", () => ({}));
vi.mock("react-native", () => ({ Animated: {}, Easing: {}, View: () => null }));
vi.mock("react-native-gesture-handler", () => ({ Gesture: {}, GestureDetector: () => null }));
vi.mock("react-native-reanimated", () => ({ useReducedMotion: () => true }));
vi.mock("react-native-svg", () => ({
  default: () => null,
  Circle: () => null,
  Defs: () => null,
  G: () => null,
  LinearGradient: () => null,
  Rect: () => null,
  Stop: () => null,
}));
vi.mock("../../components/ui/AppText", () => ({ AppText: () => null }));
vi.mock("../../lib/appState", () => ({ useReduceMotionEnabled: () => true }));
import {
  TRACK_HEIGHT,
  THUMB_SIZE,
  resolvePowerVisuals,
  gradientStops,
  durationForDensity,
} from "./MobileReasoningPowerSlider";
describe("Web reasoning slider parity", () => {
  it("uses 24pt track, 18pt thumb and all seven DSH option positions", () => {
    expect([TRACK_HEIGHT, THUMB_SIZE]).toEqual([24, 18]);
    const ids = ["_t3/empty", "off", "low", "medium", "high", "xhigh", "max"];
    expect(
      ids.map(
        (selectedId, selectedIndex) =>
          resolvePowerVisuals({ selectedId, selectedIndex, count: ids.length }).ratio,
      ),
    ).toEqual([0.24, 0.12, 0.49, 0.62, 0.75, 0.87, 1]);
    expect(resolvePowerVisuals({ selectedId: "none", selectedIndex: 0, count: 2 }).ratio).toBe(
      0.12,
    );
    expect(resolvePowerVisuals({ selectedId: "low", selectedIndex: 0, count: 1 }).ratio).toBe(1);
  });
  it("uses the Web neutral/cobalt/prism gradients in both appearances", () => {
    expect(gradientStops("neutral", false).map((stop) => stop.color)).toEqual([
      "#27272a",
      "#3f3f46",
    ]);
    expect(gradientStops("neutral", true).map((stop) => stop.color)).toEqual([
      "#3f3f46",
      "#52525b",
    ]);
    expect(gradientStops("cobalt", false)).toEqual([
      { offset: "0%", color: "#2563eb" },
      { offset: "52%", color: "#3b82f6" },
      { offset: "100%", color: "#60a5fa" },
    ]);
    expect(gradientStops("cobalt", true)[0]?.color).toBe("#1d4ed8");
    expect(gradientStops("prism", false).map((stop) => stop.color)).toEqual([
      "#0284c7",
      "#4f46e5",
      "#9333ea",
      "#e11d48",
    ]);
    expect(gradientStops("prism", true).map((stop) => stop.color)).toEqual([
      "#0ea5e9",
      "#6366f1",
      "#a855f7",
      "#f43f5e",
    ]);
  });
  it("uses the four starfield cycle periods and semantic high/max tiers", () => {
    expect((["low", "med", "high", "max"] as const).map(durationForDensity)).toEqual([
      6400, 4400, 2700, 1750,
    ]);
    expect(resolvePowerVisuals({ selectedId: "xhigh", selectedIndex: 5, count: 7 }).tier).toBe(
      "cobalt",
    );
    expect(resolvePowerVisuals({ selectedId: "max", selectedIndex: 6, count: 7 }).tier).toBe(
      "prism",
    );
  });
});
