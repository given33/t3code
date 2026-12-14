import { T, useGT } from "gt-react-native";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";

import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts";
import { Fragment, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { LocalEnvironmentList } from "./LocalEnvironmentList";
import { PullRequestRoutingSettings } from "./PullRequestRoutingSettings";
import { LinkedEnvironmentsSection } from "./LinkedEnvironmentsSection";
import { LinkSeveralEnvironmentsAction } from "./LinkSeveralEnvironments";
import { useMagpieEmbed } from "../threads/MagpieEmbedContext";
import { useConnectLinkedEnvironment } from "../../state/linkedThread";
import { Button } from "../../components/ui/Button";
import { AppText } from "../../components/ui/AppText";
import { requireMagpieSessionTransport } from "../../connection/magpieSession";

export function ConnectionsRouteScreen() {
  const gt = useGT();
  const embed = useMagpieEmbed();
  const {
    connectedEnvironments,
    onReconnectEnvironment,
    onRemoveEnvironmentPress,
    onSetEnvironmentEnabled,
    onSetEnvironmentPinned,
    onUpdateEnvironment,
  } = useRemoteConnections();
  const pinnedEnvironments = connectedEnvironments.filter((environment) => environment.isPinned);
  const unpinnedEnvironments = connectedEnvironments.filter((environment) => !environment.isPinned);
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [expandedId, setExpandedId] = useState<EnvironmentId | null>(null);
  const [settingsFailed, setSettingsFailed] = useState(false);
  const openHostSettings = async () => {
    setSettingsFailed(false);
    try {
      await requireMagpieSessionTransport().openHostSettings();
    } catch {
      setSettingsFailed(true);
    }
  };
  const [draftUrls, setDraftUrls] = useState<Readonly<Partial<Record<EnvironmentId, string>>>>({});
  const handleToggle = (environmentId: EnvironmentId) => {
    setExpandedId((prev) => (prev === environmentId ? null : environmentId));
  };
  const handleDraftUrlChange = (environmentId: EnvironmentId, nextUrl: string | undefined) => {
    setDraftUrls((prev) => {
      if (nextUrl === undefined) {
        if (!(environmentId in prev)) return prev;
        const next = { ...prev };
        delete next[environmentId];
        return next;
      }
      return prev[environmentId] === nextUrl ? prev : { ...prev, [environmentId]: nextUrl };
    });
  };

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <AppBar
        title={gt`Environments`}
        onClose={() => navigation.goBack()}
        closeAccessibilityLabel={gt`Close environments`}
        actions={[
          {
            accessibilityLabel: gt`Add environment`,
            icon: "plus",
            onPress: () => navigation.navigate("ConnectionsNew"),
          },
        ]}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerStyle={{
          paddingBottom: Math.max(insets.bottom, embed.bottomTabInset, 18) + 18,
          paddingHorizontal: 20,
          paddingTop: 16,
        }}
      >
        <View collapsable={false} className="gap-5">
          {embed.embeddedMode === "magpie-omni" ? (
            <View className="gap-2">
              <Button
                label={gt`Add environment`}
                onPress={() => navigation.navigate("ConnectionsNew")}
              />
              <Button
                label={gt`Manage environments`}
                tone="secondary"
                onPress={() => void openHostSettings()}
              />
              {settingsFailed ? (
                <Text
                  accessibilityRole="alert"
                  className="text-sm text-danger-foreground"
                >{gt`Couldn't open Settings`}</Text>
              ) : null}
            </View>
          ) : null}
          {pinnedEnvironments.length > 0 ? (
            <View collapsable={false} className="gap-3">
              <View className="px-1">
                <Text className="text-sm font-t3-bold uppercase text-foreground-muted">
                  <T context="section heading for pinned environments">Pinned</T>
                </Text>
              </View>
              <LocalEnvironmentList
                environments={pinnedEnvironments}
                expandedId={expandedId}
                draftUrls={draftUrls}
                onDraftUrlChange={handleDraftUrlChange}
                onToggle={handleToggle}
                onReconnect={onReconnectEnvironment}
                onRemove={onRemoveEnvironmentPress}
                onSetEnabled={onSetEnvironmentEnabled}
                onSetPinned={onSetEnvironmentPinned}
                onUpdate={onUpdateEnvironment}
              />
            </View>
          ) : null}
          {unpinnedEnvironments.length > 0 || pinnedEnvironments.length === 0 ? (
            <View
              collapsable={false}
              className={pinnedEnvironments.length > 0 ? "gap-3" : undefined}
            >
              {pinnedEnvironments.length > 0 ? (
                <View className="px-1">
                  <Text className="text-sm font-t3-bold uppercase text-foreground-muted">
                    <T context="section heading for unpinned environments">Other environments</T>
                  </Text>
                </View>
              ) : null}
              <LocalEnvironmentList
                environments={unpinnedEnvironments}
                expandedId={expandedId}
                draftUrls={draftUrls}
                onDraftUrlChange={handleDraftUrlChange}
                onToggle={handleToggle}
                onReconnect={onReconnectEnvironment}
                onRemove={onRemoveEnvironmentPress}
                onSetEnabled={onSetEnvironmentEnabled}
                onSetPinned={onSetEnvironmentPinned}
                onUpdate={onUpdateEnvironment}
              />
            </View>
          ) : null}
        </View>
        {connectedEnvironments
          .filter((environment) => environment.connectionState === "connected")
          .map((environment) => (
            <Fragment key={environment.environmentId}>
              <LinkedEnvironmentsSection
                environmentId={environment.environmentId}
                environmentLabel={environment.environmentLabel}
                renderAction={(link) =>
                  embed.embeddedMode === "magpie-omni" &&
                  !connectedEnvironments.some(
                    (saved) => saved.environmentId === link.environmentId,
                  ) ? (
                    <ConnectLinkedMachine {...link} viaEnvironmentId={environment.environmentId} />
                  ) : null
                }
              />
              <LinkSeveralEnvironmentsAction
                environmentId={environment.environmentId}
                environmentLabel={environment.environmentLabel}
              />
            </Fragment>
          ))}
        <PullRequestRoutingSettings />
      </ScrollView>
    </View>
  );
}

function ConnectLinkedMachine(props: Parameters<typeof useConnectLinkedEnvironment>[0]) {
  const gt = useGT();
  const navigation = useNavigation();
  const { connect, state } = useConnectLinkedEnvironment(props);
  const onPress = async () => {
    const outcome = await connect();
    if (outcome.type === "manual" && navigation.isFocused())
      navigation.navigate("ConnectionsNew", { linked: props.environmentId });
  };
  return (
    <View className="mt-2 gap-1">
      <Button
        label={gt`Connect to ${{ environment: props.label }}`}
        loading={state.phase === "connecting"}
        disabled={state.phase === "connecting"}
        onPress={() => void onPress()}
      />
      {state.phase === "unreachable" ? (
        <AppText className="text-xs text-danger-foreground">
          {gt`${{ label: state.label }} is not reachable from this device`}
        </AppText>
      ) : null}
    </View>
  );
}
