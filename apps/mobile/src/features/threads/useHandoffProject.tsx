import { StackActions, useNavigation } from "@react-navigation/native";
import {
  getCloneDirectoryName,
  projectSubdirectory,
} from "@t3tools/client-runtime/operations/projects";
import { isPickableProjectMember } from "@t3tools/client-runtime/state/project-grouping";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSourceControlWriteScope,
  type EnvironmentId,
  type ProjectId,
  type ScopedThreadRef,
  type ThreadHandoffProjectChoice,
  type TurnItemId,
} from "@t3tools/contracts";
import { withoutRemoteUrlCredentials } from "@t3tools/shared/cloneUrl";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { useProject, useProjects, useThreadShell } from "../../state/entities";
import { useConnectLinkedEnvironment } from "../../state/linkedThread";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import {
  environmentSession,
  useEnvironmentScope,
  useEnvironmentScopeDenied,
} from "../../state/session";
import { useEnvironmentShellReadiness } from "../../state/shell";
import { useRetryEnvironment } from "../connection/useRetryEnvironment";
import { SettingsSection } from "../settings/components/SettingsSection";

type Destination = { readonly environmentId: EnvironmentId; readonly label: string };

function ConnectDestination(
  props: Destination & {
    readonly viaEnvironmentId: EnvironmentId;
    readonly disabled: boolean;
  },
) {
  const gt = useGT();
  const navigation = useNavigation();
  const { state, connect } = useConnectLinkedEnvironment(props);
  const pair = async () => {
    const outcome = await connect();
    if (outcome.type === "manual" && navigation.isFocused()) {
      navigation.navigate("ConnectionsNew", {
        linked: props.environmentId,
        routeFor: props.environmentId,
      });
    }
  };
  return (
    <View className="gap-2 py-2">
      <Text
        accessibilityLiveRegion="polite"
        className="text-sm leading-normal text-foreground-secondary"
      >
        {gt`The machines are linked. Connect this device to the destination to see its projects.`}
      </Text>
      {state.phase === "unreachable" ? (
        <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
          {gt`${{ label: state.label }} is not reachable from this device`}
        </Text>
      ) : null}
      <Button
        label={gt`Connect to ${{ environment: props.label }}`}
        disabled={props.disabled}
        loading={state.phase === "connecting"}
        onPress={() => void pair()}
      />
    </View>
  );
}

export function useHandoffProject(
  threadRef: ScopedThreadRef,
  target: Destination | undefined,
  needsProject: boolean,
  disabled: boolean,
  projectChoices?: ReadonlyArray<ThreadHandoffProjectChoice>,
  turnItemId?: TurnItemId,
) {
  const gt = useGT();
  const navigation = useNavigation();
  const thread = useThreadShell(threadRef);
  const source = useProject(
    thread ? { environmentId: threadRef.environmentId, projectId: thread.projectId } : null,
  );
  const projects = useProjects();
  const targetId = needsProject ? target?.environmentId : undefined;
  const { isReady, presentation } = useEnvironmentPresentation(targetId ?? null);
  const connectedId =
    isReady && presentation?.connection.phase === "connected" ? (targetId ?? null) : null;
  const shell = useEnvironmentShellReadiness(connectedId);
  const session = useEnvironmentQuery(
    connectedId ? environmentSession.sessionStateAtom(connectedId) : null,
  );
  const mayRead = useEnvironmentScope(connectedId, AuthOrchestrationReadScope);
  const denied = useEnvironmentScopeDenied(connectedId, AuthOrchestrationReadScope);
  const mayClone = useEnvironmentScope(connectedId, AuthSourceControlWriteScope);
  const mayCreate = useEnvironmentScope(connectedId, AuthOrchestrationOperateScope);
  const retry = useRetryEnvironment();
  const [picked, setPicked] = useState<{ environmentId: EnvironmentId; projectId: ProjectId }>();
  const synced =
    connectedId && mayRead && shell.synced
      ? projects.filter(
          (project) => project.environmentId === connectedId && isPickableProjectMember(project),
        )
      : [];
  const candidates =
    needsProject && projectChoices
      ? [
          ...projectChoices,
          ...synced.filter((project) => !projectChoices.some(({ id }) => id === project.id)),
        ]
      : synced;
  const key = source?.repositoryIdentity?.canonicalKey;
  const matches =
    key && !projectChoices
      ? synced.filter((project) => project.repositoryIdentity?.canonicalKey === key)
      : [];
  const project =
    candidates.find(
      (candidate) => picked?.environmentId === targetId && picked?.projectId === candidate.id,
    ) ?? (matches.length === 1 ? matches[0] : undefined);
  const remoteUrl = withoutRemoteUrlCredentials(
    source?.repositoryIdentity?.origin?.remoteUrl ??
      source?.repositoryIdentity?.locator.remoteUrl ??
      "",
  );
  const canClone = connectedId && mayClone && mayCreate && remoteUrl;
  const loadFailed = session.error !== null || shell.hasError;
  const empty = !isReady
    ? gt`Loading…`
    : !connectedId
      ? gt`Not connected to ${{ environment: target?.label ?? "" }}`
      : denied
        ? gt`This connection cannot read projects. Ask the owner for project access, then reconnect.`
        : loadFailed
          ? gt`Could not load projects. Check the connection and try again.`
          : !mayRead || !shell.synced
            ? gt`Loading projects…`
            : gt`No projects are available. Add a project on the destination, then refresh.`;

  return {
    projectId: project?.id,
    refresh: () => {
      if (connectedId) {
        session.refresh();
        if (shell.hasError) void retry(connectedId);
      }
    },
    clone:
      project === undefined && targetId && canClone
        ? () =>
            navigation.dispatch(
              StackActions.push("AddProjectDestination", {
                environmentId: targetId,
                remoteUrl,
                repositoryTitle: source?.title,
                repositoryName: getCloneDirectoryName(remoteUrl),
                subdirectory: source
                  ? projectSubdirectory(source.repositoryIdentity?.rootPath, source.workspaceRoot)
                  : "",
                handoff: { ...threadRef, turnItemId },
              }),
            )
        : undefined,
    picker:
      needsProject && candidates.length > 0 ? (
        <SettingsSection title={gt`Choose a project`}>
          {candidates.map((candidate, index) => (
            <ListChoiceRow
              key={candidate.id}
              label={candidate.title}
              description={candidate.workspaceRoot}
              selected={project?.id === candidate.id}
              separated={index > 0}
              disabled={disabled}
              onPress={() => {
                if (targetId) setPicked({ environmentId: targetId, projectId: candidate.id });
              }}
            />
          ))}
        </SettingsSection>
      ) : needsProject && target ? (
        isReady && !presentation ? (
          <ConnectDestination
            key={target.environmentId}
            environmentId={target.environmentId}
            label={target.label}
            viaEnvironmentId={threadRef.environmentId}
            disabled={disabled}
          />
        ) : (
          <View className="gap-2 py-2">
            <Text
              accessibilityLiveRegion="polite"
              className="text-sm leading-normal text-foreground-secondary"
            >
              {empty}
            </Text>
            {isReady && !connectedId ? (
              <Button
                label={gt`Reconnect`}
                disabled={disabled}
                onPress={() => void retry(target.environmentId)}
              />
            ) : denied ? (
              <Button
                label={gt`Manage environments`}
                disabled={disabled}
                onPress={() => navigation.navigate("Connections")}
              />
            ) : !loadFailed && mayRead && shell.synced && mayCreate && !canClone ? (
              <Button
                label={gt`Add project`}
                disabled={disabled}
                onPress={() =>
                  navigation.dispatch(
                    StackActions.push("AddProject", { environmentId: target.environmentId }),
                  )
                }
              />
            ) : null}
          </View>
        )
      ) : null,
  };
}
