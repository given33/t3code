import { useGT } from "gt-react-native";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";

import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts";
import { Fragment, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { LocalEnvironmentList } from "./LocalEnvironmentList";
import { PullRequestRoutingSettings } from "./PullRequestRoutingSettings";
import { LinkedEnvironmentsSection } from "./LinkedEnvironmentsSection";
import { LinkSeveralEnvironmentsAction } from "./LinkSeveralEnvironments";
import { useMagpieEmbed } from "../threads/MagpieEmbedContext";
import { useConnectLinkedEnvironment } from "../../state/linkedThread";
import { Button } from "../../components/ui/Button";
import { AppText } from "../../components/ui/AppText";

export function ConnectionsRouteScreen() {
  const gt = useGT();
  const embed = useMagpieEmbed();
  const {
    connectedEnvironments,
    onReconnectEnvironment,
    onRemoveEnvironmentPress,
    onSetEnvironmentEnabled,
    onUpdateEnvironment,
  } = useRemoteConnections();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [expandedId, setExpandedId] = useState<EnvironmentId | null>(null);
  const handleToggle = (environmentId: EnvironmentId) => {
    setExpandedId((prev) => (prev === environmentId ? null : environmentId));
  };

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <AppBar
        title={gt("Environments")}
        onClose={() => navigation.goBack()}
        closeAccessibilityLabel={gt("Close environments")}
        actions={[
          {
            accessibilityLabel: gt("Add environment"),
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
        <LocalEnvironmentList
          environments={connectedEnvironments}
          expandedId={expandedId}
          onToggle={handleToggle}
          onReconnect={onReconnectEnvironment}
          onRemove={onRemoveEnvironmentPress}
          onSetEnabled={onSetEnvironmentEnabled}
          onUpdate={onUpdateEnvironment}
        />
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
        label={gt("Connect to {environment}", { environment: props.label })}
        loading={state.phase === "connecting"}
        disabled={state.phase === "connecting"}
        onPress={() => void onPress()}
      />
      {state.phase === "unreachable" ? (
        <AppText className="text-xs text-danger-foreground">
          {gt("{label} is not reachable from this device", { label: state.label })}
        </AppText>
      ) : null}
    </View>
  );
}
