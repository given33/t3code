import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { handoffReason, isHandoffProbeTimeout } from "@t3tools/client-runtime/state/peerLinks";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import {
  AuthAccessReadScope,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { useThreadShell } from "../../state/entities";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { threadHandoffEnvironment } from "../../state/threadHandoff";
import { useAtomCommand } from "../../state/use-atom-command";
import { useQueuedThreadKeys } from "../../state/use-thread-outbox";
import { useHandoffProject } from "./useHandoffProject";

const TITLE = msg("Continue on another machine");

type HandoffTarget = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

export function ThreadHandoffSheet({ route }: StaticScreenProps<HandoffTarget>) {
  const { environmentId, threadId } = route.params;
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const shell = useThreadShell(route.params);
  const active =
    shell !== null &&
    (shell.runtime?.activeRunId != null ||
      shell.latestRun?.status === "queued" ||
      isThreadWorking(shell));
  const targets = useEnvironmentQuery(
    threadHandoffEnvironment.options({ environmentId, input: { threadId } }, "sheet"),
  );
  const canReadLinks = useEnvironmentScope(environmentId, AuthAccessReadScope);
  const links = useEnvironmentQuery(
    targets.error && !targets.isPending && canReadLinks
      ? peerLinkEnvironment.list({ environmentId, input: {} })
      : null,
  );
  const start = useAtomCommand(threadHandoffEnvironment.start, { reportFailure: false });
  const [picked, setPicked] = useState<EnvironmentId>();
  const [starting, setStarting] = useState<EnvironmentId | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A message in the outbox exists only on this device, and a moved thread refuses it.
  const outboxWaiting = useQueuedThreadKeys().has(scopedThreadKey(environmentId, threadId));
  const close = () => navigation.goBack();

  const choose = async (target: EnvironmentId, projectId?: ProjectId) => {
    void Haptics.selectionAsync();
    setStarting(target);
    setError(null);
    const result = await start({
      environmentId,
      input: {
        threadId,
        environmentId: target,
        ...(active ? { stopActiveRun: true } : {}),
        ...(projectId === undefined ? {} : { projectId }),
      },
    });
    setStarting(null);
    if (result._tag === "Success") {
      // Dismissed meanwhile, a plain goBack would pop the screen underneath instead.
      if (navigation.isFocused()) close();
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    const failure = squashAtomCommandFailure(result);
    setError(
      failure instanceof Error ? handoffReason(failure.message, m) : gt`Could not move the thread.`,
    );
  };

  const options = targets.successResult?.value.options ?? [];
  const retry = targets.error || options.some((option) => isHandoffProbeTimeout(option.reason));
  const chosen = options.find((option) => option.environmentId === picked);
  const needsProject = chosen?.projectSelectionRequired === true;
  const project = useHandoffProject(
    { environmentId, threadId },
    chosen,
    needsProject,
    starting !== null || outboxWaiting,
    chosen?.projectChoices,
  );
  const refresh = () => {
    setError(null);
    project.refresh();
    targets.refresh();
  };
  const content = (
    <ScrollView
      key={needsProject ? picked : "machines"}
      nestedScrollEnabled
      className="flex-1"
      contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
      contentContainerClassName="px-5 pt-4"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
    >
      <Text className="pb-2 text-sm leading-normal text-foreground-secondary">
        <T>
          The thread moves with its conversation and its code, including commits you have not pushed
          and uncommitted changes. This copy becomes read-only.
        </T>
      </Text>
      {active ? (
        <Text
          accessibilityLiveRegion="polite"
          className="pb-2 text-sm font-t3-medium text-foreground"
        >
          <T>
            The current run will stop at a safe boundary first. Its context and uncommitted changes
            will be saved before the move.
          </T>
        </Text>
      ) : null}
      {outboxWaiting ? (
        <Text accessibilityRole="alert" className="pt-2 text-sm text-danger-foreground">
          <T>A message is still waiting to send from this device. Send or discard it first.</T>
        </Text>
      ) : null}
      {targets.isPending || (!targets.error && targets.data === null) ? (
        <Text className="pt-4 text-sm text-foreground-muted">{gt`Asking linked machines…`}</Text>
      ) : targets.error && links.successResult?.value.links.length !== 0 ? (
        <View className="gap-2 pt-4">
          <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
            {gt`Could not load linked machines.`} {handoffReason(targets.error, m)}
          </Text>
          <Text className="text-sm text-foreground-muted">
            {gt`Check the environment connection and your settings permissions.`}
          </Text>
        </View>
      ) : options.length === 0 ? (
        <Text className="pt-4 text-sm text-foreground-muted">
          <T>This machine has no linked machines. Link one in Settings on desktop or web.</T>
        </Text>
      ) : needsProject && chosen ? (
        <View className="gap-2 py-2">
          <View className="flex-row flex-wrap items-center justify-between gap-2">
            <Button
              label={gt`Back`}
              tone="text"
              disabled={starting !== null}
              onPress={() => {
                setPicked(undefined);
                setError(null);
              }}
            />
            <Button label={gt`Refresh`} disabled={starting !== null} onPress={refresh} />
          </View>
          <Text className="text-base font-t3-bold text-foreground">
            {starting === chosen.environmentId
              ? gt`Moving to ${{ machine: chosen.label }}…`
              : chosen.label}
          </Text>
          {project.picker}
        </View>
      ) : (
        options.map((option) => {
          const disabled =
            (option.reason !== null && !option.projectSelectionRequired) ||
            starting !== null ||
            outboxWaiting;
          return (
            <Pressable
              key={option.environmentId}
              accessibilityRole="button"
              accessibilityState={{ disabled, busy: starting === option.environmentId }}
              disabled={disabled}
              onPress={() => {
                if (option.projectSelectionRequired) {
                  setError(null);
                  setPicked(option.environmentId);
                } else void choose(option.environmentId);
              }}
              className="border-b border-border py-3.5 active:opacity-70 disabled:opacity-50"
            >
              <Text className="text-base font-t3-bold text-foreground">
                {starting === option.environmentId
                  ? gt`Moving to ${{ machine: option.label }}…`
                  : option.label}
              </Text>
              {option.reason === null ? null : (
                <Text className="text-xs text-foreground-muted">
                  {handoffReason(option.reason, m)}
                </Text>
              )}
            </Pressable>
          );
        })
      )}
      {!needsProject && !targets.isPending && (targets.error || targets.data) ? (
        <Button
          label={retry ? gt`Retry` : gt`Refresh`}
          disabled={starting !== null}
          onPress={refresh}
        />
      ) : null}
      {needsProject && picked !== undefined && (project.clone || project.projectId) ? (
        <Button
          label={project.clone ? gt`Add project and move` : gt`Move`}
          tone="primary"
          disabled={starting !== null || outboxWaiting}
          onPress={() => {
            if (project.clone) project.clone();
            else void choose(picked, project.projectId);
          }}
        />
      ) : null}
      {error === null ? null : (
        <Text accessibilityRole="alert" className="pt-3 text-sm text-danger-foreground">
          {error}
        </Text>
      )}
    </ScrollView>
  );

  if (Platform.OS === "ios") {
    return (
      <View collapsable={false} className="flex-1 bg-sheet">
        <SheetHeader presentation="native" title={m(TITLE)} onClose={close} />
        {content}
      </View>
    );
  }

  return (
    <View collapsable={false} className="flex-1 bg-header">
      <NativeStackScreenOptions options={{ sheetCornerRadius: 28 }} />
      <AppBar sheet title={m(TITLE)} hideBottomBorder onBack={close} />
      <ScreenContent>{content}</ScreenContent>
    </View>
  );
}
