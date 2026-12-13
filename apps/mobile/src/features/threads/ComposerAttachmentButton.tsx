import { useMagpieEmbed } from "./MagpieEmbedContext";
import * as ImagePicker from "expo-image-picker";
import * as Dialog from "../../components/ui/Dialog";
import type { MenuAction } from "@react-native-menu/menu";
import { msg, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable } from "react-native";

import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import type { ComposerMediaSource } from "../../lib/composerImages";
import { useComposerCamera } from "./ComposerCamera";

const MEDIA_MENU_ACTIONS: MenuAction[] = [
  { id: "camera", title: msg("Take Photo"), image: "camera" },
  { id: "photos", title: msg("Photo Library"), image: "photo" },
];
const FILES_MENU_ACTION: MenuAction = { id: "files", title: msg("Choose Files"), image: "folder" };

export function ComposerAttachmentButton(props: {
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  readonly supportsFiles?: boolean;
  readonly children?: ReactNode;
  readonly onCameraImages?: (uris: string[]) => Promise<void>;
  readonly onPickMedia: (source: ComposerMediaSource) => Promise<void>;
  readonly onPickFiles?: () => Promise<void>;
}) {
  const embedded = useMagpieEmbed().embeddedMode === "magpie-omni";
  const gt = useGT();
  const takeNativePhoto = async (onCameraImages: (uris: string[]) => Promise<void>) => {
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        Dialog.alert(
          gt`Camera access required`,
          gt`Allow camera access in Settings to take a photo.`,
        );
        return;
      }
      const result = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 1 });
      if (!result.canceled) await onCameraImages(result.assets.map((asset) => asset.uri));
    } catch (error) {
      Dialog.alert(gt`Could not take photo`, String(error));
    }
  };
  const m = useMessages();
  const { scale } = useAndroidControlSizing();
  const { camera, takePhoto } = useComposerCamera();
  const label = props.children ? gt`Add image` : gt`Add attachment`;
  const button = props.children ?? (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      className="size-[44px] shrink-0 items-center justify-center rounded-full active:opacity-70 disabled:opacity-50"
      style={embedded ? { width: 28, height: 28 } : undefined}
      disabled={props.disabled}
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

  const actions =
    props.supportsFiles && props.onPickFiles
      ? [...MEDIA_MENU_ACTIONS, FILES_MENU_ACTION]
      : MEDIA_MENU_ACTIONS;

  return (
    <>
      {camera}
      {props.disabled ? (
        button
      ) : (
        <Menu
          accessible
          accessibilityLabel={label}
          accessibilityRole="button"
          actions={actions.map((action) => ({ ...action, title: m(action.title) }))}
          onPressAction={({ nativeEvent }) => {
            if (nativeEvent.event === "camera") {
              if (embedded && props.onCameraImages) void takeNativePhoto(props.onCameraImages);
              else void props.onPickMedia({ takePhoto });
            } else if (nativeEvent.event === "photos") {
              void props.onPickMedia("library");
            } else if (nativeEvent.event === "files") {
              void props.onPickFiles?.();
            }
          }}
        >
          {button}
        </Menu>
      )}
    </>
  );
}
