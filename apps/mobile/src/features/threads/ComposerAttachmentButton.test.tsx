import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
const mocks = vi.hoisted(() => ({ permission: vi.fn(), camera: vi.fn(), alert: vi.fn() }));
vi.mock("react-native", () => ({
  Pressable: ({
    children,
    onPress,
    disabled,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    disabled?: boolean;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: mocks.permission,
  launchCameraAsync: mocks.camera,
}));
vi.mock("./ComposerCamera", () => ({
  useComposerCamera: () => ({ camera: null, takePhoto: vi.fn() }),
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: mocks.alert }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1 }),
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: ({
    actions,
    onPressAction,
  }: {
    actions: { id: string; title: string }[];
    onPressAction: (event: { nativeEvent: { event: string } }) => void;
  }) => (
    <>
      {actions.map((action) => (
        <button
          key={action.id}
          onClick={() => onPressAction({ nativeEvent: { event: action.id } })}
        >
          {action.id}
        </button>
      ))}
    </>
  ),
}));
import { ComposerAttachmentButton } from "./ComposerAttachmentButton";
import { MagpieEmbedProvider } from "./MagpieEmbedContext";
let root: Root, element: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  mocks.permission.mockResolvedValue({ granted: true });
  mocks.camera.mockResolvedValue({ canceled: false, assets: [{ uri: "camera://photo" }] });
  element = document.createElement("div");
  document.body.append(element);
  root = createRoot(element);
});
afterEach(async () => {
  await act(async () => root.unmount());
  element.remove();
});
async function render(supportsFiles = true) {
  const images = vi.fn(async (_uris: string[]) => {}),
    media = vi.fn(async () => {}),
    files = vi.fn(async () => {});
  await act(async () =>
    root.render(
      <MagpieEmbedProvider value={{ embeddedMode: "magpie-omni", bottomTabInset: 0 }}>
        <ComposerAttachmentButton
          supportsFiles={supportsFiles}
          onCameraImages={images}
          onPickMedia={media}
          onPickFiles={files}
        />
      </MagpieEmbedProvider>,
    ),
  );
  return { images, media, files };
}
async function click(id: string) {
  const button = [...element.querySelectorAll("button")].find(
    (button) => button.textContent === id,
  )!;
  await act(async () => button.click());
}
describe("camera attachments", () => {
  it("keeps camera and library available for image-only models and forwards the captured URI", async () => {
    const { images } = await render(false);
    expect(element.textContent).not.toContain("files");
    await click("camera");
    expect(mocks.permission).toHaveBeenCalledOnce();
    expect(mocks.camera).toHaveBeenCalledWith({ mediaTypes: ["images"], quality: 1 });
    expect(images).toHaveBeenCalledWith(["camera://photo"]);
  });
  it("shows a denied permission without opening the camera", async () => {
    mocks.permission.mockResolvedValue({ granted: false });
    const { images } = await render();
    await click("camera");
    expect(mocks.alert).toHaveBeenCalledOnce();
    expect(mocks.camera).not.toHaveBeenCalled();
    expect(images).not.toHaveBeenCalled();
  });
  it("ignores cancellation and reports native capture errors", async () => {
    mocks.camera.mockResolvedValueOnce({ canceled: true });
    const { images } = await render();
    await click("camera");
    expect(images).not.toHaveBeenCalled();
    expect(mocks.alert).not.toHaveBeenCalled();
    mocks.camera.mockRejectedValueOnce(new Error("capture failed"));
    await click("camera");
    expect(mocks.alert).toHaveBeenCalledWith(expect.any(String), "Error: capture failed");
  });
  it("preserves library and file actions", async () => {
    const { media, files } = await render();
    await click("photos");
    await click("files");
    expect(media).toHaveBeenCalledWith("library");
    expect(files).toHaveBeenCalledOnce();
  });
});
