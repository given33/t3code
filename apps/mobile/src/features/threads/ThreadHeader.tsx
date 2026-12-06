import { useMagpieEmbed } from "./MagpieEmbedContext";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import type { MenuAction } from "@react-native-menu/menu";
import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { useGT, useMessages } from "gt-react-native";

import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction, AppBarMenu } from "../../components/ui/AppBar.types";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import type { ThreadInspectorMode } from "./thread-inspector-navigation";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import {
  threadTerminalMenu,
  useThreadGitMenuDefinition,
  type ThreadGitControlsProps,
} from "./ThreadGitControls";

export function ThreadHeader(props: {
  readonly title: string;
  readonly subtitle: string;
  readonly gitControls: ThreadGitControlsProps;
  readonly onReturnToThread?: () => void;
  readonly draft?: boolean;
  readonly hasThreadCwd: boolean;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly onOpenFilesInspector: () => void;
}) {
  const embed = useMagpieEmbed();
  const gt = useGT();
  const m = useMessages();
  const goBack = useWorkspaceBackNavigation();
  const { toggleAuxiliaryPane, startNewTask, togglePrimarySidebar } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const gitMenu = useThreadGitMenuDefinition(props.gitControls);
  const terminalMenu = threadTerminalMenu(props.gitControls, m);
  const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
  const actions: AppBarAction[] = props.hasThreadCwd
    ? [
        {
          accessibilityLabel: filesVisible ? gt("Close files") : gt("Open files"),
          icon: "folder",
          selected: filesVisible,
          disabled: !props.gitControls.canOpenFiles,
          separateBackground: false,
          onPress: filesVisible ? toggleAuxiliaryPane : props.onOpenFilesInspector,
        },
      ]
    : [];
  const menus = [gitMenu, embed.permissions?.terminal === false ? null : terminalMenu].filter(
    (menu): menu is AppBarMenu => menu !== null,
  );

  if (embed.embeddedMode === "magpie-omni") {
    const leafActions = new Map<string, () => void>();
    const toMenu = (item: AppBarMenuItem): MenuAction => {
      if ("items" in item)
        return { id: item.id, title: item.title ?? "", subactions: item.items.map(toMenu) };
      leafActions.set(item.id, item.onPress);
      return {
        id: item.id,
        title: item.title,
        image: item.icon,
        attributes: { disabled: item.disabled, destructive: item.destructive },
        state: item.selected ? "on" : "off",
      };
    };
    return (
      <View
        style={{
          height: 52,
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 10,
          gap: 8,
        }}
      >
        <Pressable
          accessibilityLabel={gt("Open sidebar")}
          onPress={togglePrimarySidebar}
          style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}
        >
          <SymbolView name="sidebar.left" size={18} tintColorClassName="accent-foreground" />
        </Pressable>
        <Text
          numberOfLines={1}
          style={{ flex: 1, fontSize: 14, lineHeight: 20, fontWeight: "500" }}
        >
          {props.title}
        </Text>
        {props.subtitle ? (
          <View
            className="bg-subtle"
            style={{
              height: 20,
              borderRadius: 4,
              paddingHorizontal: 6,
              justifyContent: "center",
              maxWidth: 100,
            }}
          >
            <Text numberOfLines={1} style={{ fontSize: 12, lineHeight: 12, fontWeight: "500" }}>
              {props.subtitle}
            </Text>
          </View>
        ) : null}
        {actions.map((action) => (
          <Pressable
            key={action.accessibilityLabel}
            accessibilityLabel={action.accessibilityLabel}
            disabled={action.disabled}
            onPress={action.onPress}
            style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}
          >
            <SymbolView name={action.icon} size={18} tintColorClassName="accent-foreground" />
          </Pressable>
        ))}
        <Menu
          accessibilityLabel={gt("More actions")}
          actions={menus.flatMap((menu) => menu.items.map(toMenu))}
          onPressAction={({ nativeEvent }) => leafActions.get(nativeEvent.event)?.()}
        >
          <View style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}>
            <SymbolView name="ellipsis" size={18} tintColorClassName="accent-foreground" />
          </View>
        </Menu>
      </View>
    );
  }
  return (
    <AppBar
      title={props.title}
      subtitle={props.subtitle}
      onBackToList={goBack}
      onCompose={props.draft ? undefined : startNewTask}
      backInSplitView={
        props.onReturnToThread
          ? {
              accessibilityLabel: gt("Return to chat"),
              icon: "chevron.left",
              onPress: props.onReturnToThread,
            }
          : undefined
      }
      actions={actions}
      menus={menus}
      hideBottomBorder
    />
  );
}
