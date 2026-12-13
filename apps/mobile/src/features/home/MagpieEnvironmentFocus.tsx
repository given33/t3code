import { useEffect, useEffectEvent, useRef } from "react";
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import type { EnvironmentId } from "@t3tools/contracts";
import type { NavigationState } from "@react-navigation/native";
import { useNavigation } from "@react-navigation/native";
import { useWorkspaceEnvironments, workspaceConnections } from "../../state/workspace";
import { environmentShell } from "../../state/shell";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadShells } from "../../state/threads";
import { environmentProjects } from "../../state/projects";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useHomeListOptions } from "./home-list-options";
import { uuidv4 } from "../../lib/uuid";

const liveEnvironmentsAtom = Atom.make((get) =>
  get(workspaceConnections.environmentsAtom)
    .filter(
      (environment) =>
        environment.isEnabled &&
        environment.connectionState === "connected" &&
        get(environmentShell.statusAtom(environment.environmentId)) === "live",
    )
    .map((environment) => environment.environmentId),
);

export function MagpieEnvironmentFocus(props: {
  readonly state: NavigationState;
  readonly primary: string;
}) {
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const environments = useWorkspaceEnvironments();
  const enabled = environments.filter((environment) => environment.isEnabled);
  const { options, setSelectedEnvironmentId, setSelectedProjectKey } = useHomeListOptions(
    new Set(enabled.map((environment) => environment.environmentId)),
  );
  const primary = environments.find((environment) => environment.environmentId === props.primary);
  const online = useAtomValue(liveEnvironmentsAtom);
  const top = props.state.routes[props.state.index];
  const params = top?.params as ReactNavigation.RootParamList["Thread"];
  const home = top?.name === "Home";
  const lost =
    primary !== undefined &&
    (!primary.isEnabled ||
      ["offline", "error", "reconnecting", "unsupported"].includes(primary.connectionState));
  const restored =
    top?.name === "Thread" && !params?.draft && params?.environmentId === props.primary;
  const selected = online.find((id) => id === options.selectedEnvironmentId);
  const native = online.find((id) => id === props.primary);
  const destination = home
    ? (selected ?? native ?? online[0])
    : restored && !native
      ? (selected ?? online[0])
      : undefined;
  const waitForPrimary = primary !== undefined && !lost && !native && !(home && selected);
  const switched = useRef(false);
  const pickerFrom = useRef<string | null>(null);
  const open = useEffectEvent((environmentId: EnvironmentId) => {
    if (options.selectedEnvironmentId !== null && options.selectedEnvironmentId !== environmentId) {
      setSelectedProjectKey(null);
      setSelectedEnvironmentId(environmentId);
    }
    const latest = appAtomRegistry
      .get(environmentThreadShells.navigationThreadShellsAtom)
      .filter((thread) => thread.environmentId === environmentId)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0];
    if (latest) {
      selectDetail({ name: "Thread", params: { environmentId, threadId: latest.id } });
      return;
    }
    const project = appAtomRegistry
      .get(environmentProjects.projectsAtom)
      .find(
        (candidate) => candidate.environmentId === environmentId && candidate.archivedAt == null,
      );
    if (project) {
      selectDetail({
        name: "Thread",
        params: { draft: { requestId: uuidv4(), environmentId, projectId: project.id } },
      });
    } else if (pickerFrom.current !== environmentId) {
      pickerFrom.current = environmentId;
      navigation.navigate("NewTaskProject");
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep React Navigation focused on a live environment and cancel the fallback timer when the primary reconnects.
  useEffect(() => {
    if (native) switched.current = false;
    if (top?.name === "Thread") pickerFrom.current = null;
    if (!destination || (!home && switched.current)) return;
    const focus = () => {
      if (!native) switched.current = true;
      open(destination);
    };
    if (!waitForPrimary) return focus();
    const timeout = setTimeout(focus, 5000);
    return () => clearTimeout(timeout);
  }, [destination, home, native, top?.name, waitForPrimary]);
  return null;
}
