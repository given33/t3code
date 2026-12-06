import { useMagpieEmbed } from "./MagpieEmbedContext";
import * as ImagePicker from "expo-image-picker";
import * as Dialog from "../../components/ui/Dialog";
import type { MenuAction } from "@react-native-menu/menu";
import { msg, useGT, useMessages } from "gt-react-native";
import { Pressable } from "react-native";

import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";

const ATTACHMENT_MENU_ACTIONS: MenuAction[] = [
  { id: "photos", title: msg("Photo Library"), image: "photo" },
  { id: "camera", title: msg("Take Photo"), image: "camera" },
  { id: "files", title: msg("Choose Files"), image: "folder" },
];

export function ComposerAttachmentButton(props: {
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  readonly supportsFiles: boolean;
  readonly onPickMedia: (source?: "library" | "camera") => Promise<void>;
  readonly onCameraImages?: (uris: string[]) => Promise<void>;
  readonly onPickFiles: () => Promise<void>;
}) {
  const embedded = useMagpieEmbed().embeddedMode === "magpie-omni";
  const gt = useGT();
  const takePhoto = async () => {
    if (!props.onCameraImages) {
      await props.onPickMedia("camera");
      return;
    }
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        Dialog.alert(
          gt("Camera access required"),
          gt("Allow camera access in Settings to take a photo."),
        );
        return;
      }
      const result = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 1 });
      if (!result.canceled) await props.onCameraImages(result.assets.map((asset) => asset.uri));
    } catch (error) {
      Dialog.alert(gt("Could not take photo"), String(error));
    }
  };
  const m = useMessages();
  const { scale } = useAndroidControlSizing();
  const button = (
    <Pressable
      accessibilityLabel={gt("Add attachment")}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      className="size-[44px] shrink-0 items-center justify-center rounded-full active:opacity-70 disabled:opacity-50"
      style={embedded ? { width: 28, height: 28 } : undefined}
      disabled={props.disabled}
      onPress={undefined}
    >
      <SymbolView
        name="plus"
        size={embedded ? 18 : Math.round((props.size === "large" ? 26 : 20) * scale)}
        weight="regular"
        tintColorClassName="accent-icon"
        type="monochrome"
      />
    </Pressable>
  );

  if (props.disabled) {
    return button;
  }

  return (
    <Menu
      accessible
      accessibilityLabel={gt("Add attachment")}
      accessibilityRole="button"
      actions={ATTACHMENT_MENU_ACTIONS.filter(
        (action) => props.supportsFiles || action.id !== "files",
      ).map((action) => ({ ...action, title: m(action.title) }))}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "photos") {
          void props.onPickMedia("library");
        } else if (nativeEvent.event === "camera") {
          void takePhoto();
        } else if (nativeEvent.event === "files") {
          void props.onPickFiles();
        }
      }}
    >
      {button}
    </Menu>
  );
}
