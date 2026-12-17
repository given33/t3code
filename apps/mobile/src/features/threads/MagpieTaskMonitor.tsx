import { useAtomValue } from "@effect/atom-react";
import { deriveLatestThreadRun } from "@t3tools/client-runtime/state/thread-execution";
import { isDetailBehindShell } from "@t3tools/client-runtime/state/thread-activity-announcement";
import { useMessages } from "gt-react-native";
import { getMagpieSessionTransport } from "../../connection/magpieSession";
import { useAppForeground } from "../../lib/appState";
import { getMagpieOmniBridge } from "../../native/magpieBridge";
import { useThreadShell } from "../../state/entities";
import { environmentPresentations } from "../../state/presentation";
import { environmentThreadDetails, unconfirmedEnvironmentAtom } from "../../state/threads";
import { useQuietThreadStructure } from "../../state/use-thread-detail";
import { useMagpieEmbed } from "./MagpieEmbedContext";
import { TaskActivitySubscription, type TaskMonitorProps } from "./MagpieTaskActivity";

export default function MagpieTaskMonitor({ target, finish }: TaskMonitorProps) {
  const embed = useMagpieEmbed();
  const resolve = useMessages();
  const foreground = useAppForeground();
  const shell = useThreadShell(target);
  const projection = useQuietThreadStructure(target)?.projection;
  const phase = useAtomValue(environmentPresentations.connectionPhaseAtom(target.environmentId));
  const unconfirmed = useAtomValue(unconfirmedEnvironmentAtom(target.environmentId));
  const status = useAtomValue(environmentThreadDetails.statusAtom(target));
  const error = useAtomValue(environmentThreadDetails.errorAtom(target));
  if (!shell) return null;
  const live =
    phase === "connected" &&
    !unconfirmed &&
    !error &&
    status === "live" &&
    projection &&
    !isDetailBehindShell(deriveLatestThreadRun(projection), shell.latestRun);
  return (
    <TaskActivitySubscription
      target={target}
      finish={finish}
      shell={shell.source}
      projection={live && projection ? projection : null}
      syncLost={phase !== "connected" || !!error || unconfirmed}
      embed={embed}
      foreground={foreground}
      getTransport={getMagpieSessionTransport}
      bridge={getMagpieOmniBridge()}
      resolve={resolve}
    />
  );
}
