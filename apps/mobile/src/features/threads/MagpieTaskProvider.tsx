import { lazy, Suspense, useCallback, useState, type ComponentType, type ReactNode } from "react";
import type { MagpieEmbedConfig } from "./MagpieEmbedContext";
import { MagpieTaskSelection, type TaskTarget, type TaskMonitorProps } from "./MagpieTaskActivity";

const MagpieTaskMonitor = lazy(() => import("./MagpieTaskMonitor"));

export function MagpieTaskProvider({
  children,
  embed,
  monitor: Monitor = MagpieTaskMonitor,
}: {
  readonly monitor?: ComponentType<TaskMonitorProps>;
  readonly children: ReactNode;
  readonly embed: MagpieEmbedConfig;
}) {
  const [target, setTarget] = useState<(TaskTarget & { owner: string }) | null>(null);
  const owner = JSON.stringify([embed.hostId, embed.environmentId, embed.generation]);
  const select = useCallback(
    (next: TaskTarget) => {
      setTarget((current) =>
        current?.owner === owner &&
        current.threadId === next.threadId &&
        current.runId === next.runId
          ? current
          : { ...next, owner },
      );
    },
    [owner],
  );
  const finish = useCallback((done: TaskTarget) => {
    setTarget((current) => (current === done ? null : current));
  }, []);
  return (
    <MagpieTaskSelection value={select}>
      {children}
      {target?.owner === owner && target.environmentId === embed.environmentId ? (
        <Suspense fallback={null}>
          <Monitor
            key={JSON.stringify([owner, target.threadId, target.runId])}
            target={target}
            finish={finish}
          />
        </Suspense>
      ) : null}
    </MagpieTaskSelection>
  );
}
