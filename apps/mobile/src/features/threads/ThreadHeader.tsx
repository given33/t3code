import { MagpieCanvasFade, MagpiePanelIcon, useMagpieCanvasColor } from "./MagpiePanelIcon";
import { MAGPIE_THREAD_HEADER_HEIGHT } from "../../lib/layoutMetrics";
import { NavigationContext, NavigationRouteContext, useNavigation } from "@react-navigation/native";
import { threadCanStartHandoff } from "@t3tools/client-runtime/state/peerLinks";
import { use, useLayoutEffect, useSyncExternalStore, type ReactNode } from "react";
import { useScreenOptionsWriter } from "../../native/StackHeader";
import { useMagpieEmbed } from "./MagpieEmbedContext";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import { useSideChatVisibility } from "./useSideChatVisibility";
import type { MenuAction } from "@react-native-menu/menu";
import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { useGT, useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope, EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";

import * as Dialog from "../../components/ui/Dialog";
import { serverEnvironment } from "../../state/server";
import { useThreadShell } from "../../state/entities";
import { useCanMoveThreads } from "../../state/threadHandoff";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { shellEnvironment } from "../../state/shell";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";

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
  readonly subtitleAccent?: boolean;
  readonly gitControls: ThreadGitControlsProps;
  readonly onReturnToThread?: () => void;
  readonly draft?: boolean;
  readonly hasThreadCwd: boolean;
  readonly cwd: string | null;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly onOpenFilesInspector: () => void;
  readonly onToggleThreadDetails?: () => void;
  readonly onToggleTerminalDrawer?: () => void;
  readonly detailsVisible?: boolean;
  readonly terminalVisible?: boolean;
  readonly hasSubagents?: boolean;
  readonly onOpenAgentsInspector?: () => void;
}) {
  const embed = useMagpieEmbed(props.gitControls.environmentId);
  const gt = useGT();
  const m = useMessages();
  const goBack = useWorkspaceBackNavigation();
  const { toggleAuxiliaryPane } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const gitMenu = useThreadGitMenuDefinition(props.gitControls);
  const terminalMenu = threadTerminalMenu(props.gitControls, m);
  const environmentId = EnvironmentId.make(String(props.gitControls.environmentId));
  const navigation = useNavigation();
  const threadRef =
    embed.embeddedMode === "magpie-omni" &&
    !props.draft &&
    props.gitControls.hasThread !== false &&
    props.gitControls.threadId
      ? { environmentId, threadId: ThreadId.make(String(props.gitControls.threadId)) }
      : null;
  const thread = useThreadShell(threadRef);
  const canMove = useCanMoveThreads(threadRef?.environmentId ?? null);
  const linked = useLinkedEnvironments(
    canMove &&
      thread &&
      threadCanStartHandoff(thread.handoff) &&
      !embed.permissions?.readOnly &&
      embed.permissions?.actions !== false
      ? environmentId
      : null,
  );
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });
  const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
  const agentsVisible = props.inspectorMode === "agents" && panes.auxiliaryPaneVisible;
  const actions: AppBarAction[] = [];
  if (props.hasSubagents && props.onOpenAgentsInspector) {
    actions.push({
      accessibilityLabel: gt`Agents`,
      icon: "person.2",
      selected: agentsVisible,
      separateBackground: false,
      onPress: agentsVisible ? toggleAuxiliaryPane : props.onOpenAgentsInspector,
    });
  }
  if (props.hasThreadCwd) {
    actions.push({
      accessibilityLabel: filesVisible ? gt`Close files` : gt`Open files`,
      icon: "folder",
      selected: filesVisible,
      disabled: !props.gitControls.canOpenFiles,
      separateBackground: false,
      onPress: filesVisible ? toggleAuxiliaryPane : props.onOpenFilesInspector,
    });
  }
  if (props.cwd && serverConfig?.availableEditors.includes("devin")) {
    actions.push({
      accessibilityLabel: gt`Open in ${{ editor: "Devin" }}`,
      icon: "desktopcomputer",
      subtitle: serverConfig.environment.label,
      overflowOnly: true,
      disabled: !canOperate,
      onPress: async () => {
        if (!props.cwd || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
          return;
        const result = await openInEditor({
          environmentId,
          input: { cwd: props.cwd, editor: "devin" },
        });
        if (AsyncResult.isFailure(result)) {
          Dialog.alert(gt`Open in ${{ editor: "Devin" }}`, String(Cause.squash(result.cause)));
        }
      },
    });
  }
  const sideChats = useSideChatVisibility(
    props.gitControls.environmentId,
    props.gitControls.threadId,
  );
  const menus = [gitMenu, embed.permissions?.terminal === false ? null : terminalMenu].filter(
    (menu): menu is AppBarMenu => menu !== null,
  );
  if (sideChats.dismissed?.length) {
    const title = gt`Side chats`;
    menus.push({
      title,
      icon: "bubble.left.and.bubble.right",
      items: [
        {
          id: "restore-side-chats",
          title,
          icon: "bubble.left.and.bubble.right",
          onPress: sideChats.restore,
        },
      ],
    });
  }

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
      <MagpieThreadHeader
        title={props.title}
        subtitle={props.subtitle}
        onReturnToThread={props.onReturnToThread}
      >
        {!embed.environmentId || props.gitControls.environmentId === embed.environmentId ? (
          <Pressable
            accessibilityLabel={gt`Toggle thread details`}
            accessibilityRole="button"
            accessibilityState={{ expanded: props.detailsVisible }}
            onPress={props.onToggleThreadDetails}
            style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}
          >
            <MagpiePanelIcon kind="details" />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityLabel={gt`Toggle terminal drawer`}
          accessibilityRole="button"
          accessibilityState={{
            expanded: props.terminalVisible,
            disabled:
              embed.permissions?.terminal === false ||
              !props.hasThreadCwd ||
              !props.gitControls.canOpenTerminal,
          }}
          disabled={
            embed.permissions?.terminal === false ||
            !props.hasThreadCwd ||
            !props.gitControls.canOpenTerminal
          }
          onPress={props.onToggleTerminalDrawer}
          style={{
            width: 32,
            height: 32,
            alignItems: "center",
            justifyContent: "center",
            opacity:
              embed.permissions?.terminal === false ||
              !props.hasThreadCwd ||
              !props.gitControls.canOpenTerminal
                ? 0.35
                : 1,
          }}
        >
          <MagpiePanelIcon kind="terminal" />
        </Pressable>
        <Menu
          accessibilityLabel={gt`More actions`}
          actions={[
            ...actions.map((action, index) =>
              toMenu({
                id: `files-${index}`,
                title: action.accessibilityLabel,
                icon: typeof action.icon === "string" ? action.icon : action.icon.ios,
                disabled: action.disabled,
                onPress: action.onPress,
              }),
            ),
            ...menus.flatMap((menu) => menu.items.map(toMenu)),
            ...(threadRef && linked.size > 0
              ? [
                  toMenu({
                    id: "continue-elsewhere",
                    title: gt`Continue on another machine`,
                    icon: "arrow.up.right",
                    onPress: () => navigation.navigate("ThreadHandoff", threadRef),
                  }),
                ]
              : []),
          ]}
          onPressAction={({ nativeEvent }) => leafActions.get(nativeEvent.event)?.()}
        >
          <View style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}>
            <SymbolView name="ellipsis" size={18} tintColorClassName="accent-foreground" />
          </View>
        </Menu>
      </MagpieThreadHeader>
    );
  }
  return (
    <AppBar
      title={props.title}
      subtitle={props.subtitle}
      subtitleAccent={props.subtitleAccent}
      onBackToList={goBack}
      backInSplitView={
        props.onReturnToThread
          ? {
              accessibilityLabel: gt`Return to chat`,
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

export function MagpieThreadHeader(props: {
  readonly title: string;
  readonly subtitle?: string;
  readonly onReturnToThread?: () => void;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const canvas = useMagpieCanvasColor();
  const navigation = use(NavigationContext);
  const route = use(NavigationRouteContext);
  const goBack = useWorkspaceBackNavigation();
  const { togglePrimarySidebar } = useAdaptiveWorkspaceLayout();
  const setOptions = useScreenOptionsWriter();
  const threadBelow = useSyncExternalStore(
    (onChange) => navigation?.addListener("state", onChange) ?? (() => {}),
    () => {
      const routes = navigation?.getState()?.routes;
      const index = routes?.findIndex((candidate) => candidate.key === route?.key) ?? -1;
      return route?.name === "Thread" && index > 0 && routes?.[index - 1]?.name === "Thread";
    },
  );
  const isSecondaryThread = threadBelow || props.onReturnToThread !== undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the inline bar owns this screen's navigation chrome, including loading transitions
  useLayoutEffect(() => {
    setOptions?.({ headerShown: false, headerBackVisible: false });
  }, [setOptions]);
  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        zIndex: 10,
        paddingTop: insets.top,
        backgroundColor: canvas,
        height: MAGPIE_THREAD_HEADER_HEIGHT + insets.top,
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: 10,
        gap: 8,
      }}
    >
      <View
        pointerEvents="none"
        style={{ position: "absolute", left: 0, right: 0, height: 16, bottom: -16 }}
      >
        <MagpieCanvasFade canvas={canvas} header />
      </View>
      <Pressable
        accessibilityLabel={isSecondaryThread ? gt`Return to chat` : gt`Open sidebar`}
        onPress={isSecondaryThread ? (props.onReturnToThread ?? goBack) : togglePrimarySidebar}
        style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}
      >
        <SymbolView
          name={isSecondaryThread ? "chevron.left" : "sidebar.left"}
          size={18}
          tintColorClassName="accent-foreground"
        />
      </Pressable>
      <Text numberOfLines={1} style={{ flex: 1, fontSize: 14, lineHeight: 20, fontWeight: "500" }}>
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
      {props.children}
    </View>
  );
}
