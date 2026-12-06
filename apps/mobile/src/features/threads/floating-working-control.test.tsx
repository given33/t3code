import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
const nativeGlass = vi.hoisted(() => ({ supported: false }));
vi.mock("react-native", () => ({
  View: ({ children, className }: { children?: ReactNode; className?: string }) => (
    <div className={className}>{children}</div>
  ),
  Pressable: ({
    children,
    onPress,
    disabled,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    disabled?: boolean;
    accessibilityLabel?: string;
  }) => (
    <button aria-label={accessibilityLabel} disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
  useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
vi.mock("react-native-reanimated", () => {
  const transition = {
    duration: () => transition,
    delay: () => transition,
    reduceMotion: () => transition,
  };
  return {
    default: {
      View: ({ children, className }: { children?: ReactNode; className?: string }) => (
        <div className={className}>{children}</div>
      ),
      createAnimatedComponent: (value: unknown) => value,
    },
    Easing: { out: (value: unknown) => value, cubic: () => 0 },
    FadeIn: transition,
    FadeOut: transition,
    ReduceMotion: { System: "system" },
    useReducedMotion: () => true,
    useAnimatedStyle: (read: () => object) => read(),
    useSharedValue: (value: unknown) => ({ value, set() {} }),
    withTiming: (value: unknown) => value,
  };
});
vi.mock("expo-glass-effect", () => ({
  GlassContainer: ({ children }: { children?: ReactNode }) => children,
  GlassView: ({ children, className }: { children?: ReactNode; className?: string }) => (
    <div className={className}>{children}</div>
  ),
}));
vi.mock("uniwind", () => ({ withUniwind: (value: unknown) => value }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/ControlPill", () => ({
  ControlPill: ({
    accessibilityLabel,
    onPress,
    disabled,
  }: {
    accessibilityLabel: string;
    onPress: () => void;
    disabled?: boolean;
  }) => <button disabled={disabled} aria-label={accessibilityLabel} onClick={onPress} />,
}));
vi.mock("../../native/native-glass", () => ({
  get NATIVE_LIQUID_GLASS_SUPPORTED() {
    return nativeGlass.supported;
  },
}));
vi.mock("../browser/browser-preview-button", () => ({
  BrowserPreviewButton: ({ onPress }: { onPress: () => void }) => (
    <button onClick={onPress}>Browser preview</button>
  ),
}));
vi.mock("../devices/device-preview-button", () => ({
  DevicePreviewButton: ({ onPress }: { onPress: () => void }) => (
    <button onClick={onPress}>Device preview</button>
  ),
}));
vi.mock("./thread-work-log", () => ({
  ShimmeringWorkContent: ({ label }: { label: string }) => <span>{label}</span>,
}));
import { FloatingWorkingControl } from "./floating-working-control";
import { MagpieEmbedProvider } from "./MagpieEmbedContext";
let root: Root, element: HTMLDivElement;
const agents = { label: "1/1", accessibilityLabel: "1 of 1" };
const open = vi.fn(),
  scroll = vi.fn(),
  queue = vi.fn();
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  nativeGlass.supported = false;
  element = document.createElement("div");
  document.body.append(element);
  root = createRoot(element);
});
afterEach(async () => {
  await act(async () => root.unmount());
  element.remove();
});
const defaultProps = {
  colorScheme: "light",
  status: null,
  devicePreview: null,
  browserPreview: null,
  showScrollToEnd: false,
  onScrollToEnd: scroll,
  agents: null,
  onOpenAgents: open,
  queuedCount: 0,
  onOpenQueue: queue,
} satisfies Parameters<typeof FloatingWorkingControl>[0];

it.each([false, true])(
  "shares the original capsule with agents, queue and previews in embedded mode (glass=%s)",
  async (glass) => {
    nativeGlass.supported = glass;
    const browser = vi.fn();
    const device = vi.fn();
    await act(async () =>
      root.render(
        <MagpieEmbedProvider value={{ embeddedMode: "magpie-omni", bottomTabInset: 34 }}>
          <FloatingWorkingControl
            {...defaultProps}
            devicePreview={{ count: 1, onPress: device }}
            browserPreview={{ count: 2, onPress: browser }}
            showScrollToEnd
            agents={agents}
            queuedCount={2}
          />
        </MagpieEmbedProvider>,
      ),
    );
    const buttons = [...element.querySelectorAll("button")];
    const agentsButton = buttons.find((button) =>
      button.getAttribute("aria-label")?.startsWith("Open agents"),
    )!;
    const queueButton = buttons.find((button) =>
      button.getAttribute("aria-label")?.startsWith("Open queue"),
    )!;
    const browserButton = buttons.find((button) => button.textContent === "Browser preview")!;
    const deviceButton = buttons.find((button) => button.textContent === "Device preview")!;
    const capsule = agentsButton.closest(".rounded-full");
    expect(capsule).not.toBeNull();
    expect(capsule!.contains(queueButton)).toBe(true);
    expect(capsule!.contains(browserButton)).toBe(true);
    expect(capsule!.contains(deviceButton)).toBe(true);
    expect(agentsButton.textContent).toBe("1/1");
    await act(async () => {
      agentsButton.click();
      queueButton.click();
      browserButton.click();
      deviceButton.click();
      buttons.find((button) => button.getAttribute("aria-label") === "Scroll to end")!.click();
    });
    expect(open).toHaveBeenCalledOnce();
    expect(queue).toHaveBeenCalledOnce();
    expect(browser).toHaveBeenCalledOnce();
    expect(device).toHaveBeenCalledOnce();
    expect(scroll).toHaveBeenCalledOnce();
  },
);

it("keeps agents available alone while the hidden scroll action stays disabled", async () => {
  await act(async () => root.render(<FloatingWorkingControl {...defaultProps} agents={agents} />));
  const buttons = [...element.querySelectorAll("button")];
  const agentsButton = buttons.find((button) =>
    button.getAttribute("aria-label")?.startsWith("Open agents"),
  )!;
  const scrollButton = buttons.find(
    (button) => button.getAttribute("aria-label") === "Scroll to end",
  )!;
  expect(agentsButton.textContent).toBe("1/1");
  expect(scrollButton.disabled).toBe(true);
  await act(async () => {
    agentsButton.click();
    scrollButton.click();
  });
  expect(open).toHaveBeenCalledOnce();
  expect(scroll).not.toHaveBeenCalled();
});

it("renders nothing without status, agents, queue, previews or scroll", async () => {
  await act(async () => root.render(<FloatingWorkingControl {...defaultProps} />));
  expect(element.childElementCount).toBe(0);
});

it("keeps the scroll action available without a capsule", async () => {
  await act(async () => root.render(<FloatingWorkingControl {...defaultProps} showScrollToEnd />));
  const button = element.querySelector("button")!;
  expect(button.getAttribute("aria-label")).toBe("Scroll to end");
  expect(button.disabled).toBe(false);
  await act(async () => button.click());
  expect(scroll).toHaveBeenCalledOnce();
});
