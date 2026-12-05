import { useState } from "react";
import { ChevronDownIcon, UsersIcon } from "lucide-react";
import { useMessages, useGT, T } from "gt-react";
import {
  deriveThreadTurnSubagents,
  resolveSubagentPillSegment,
} from "@t3tools/client-runtime/state/thread-subagents";
import type { EnvironmentId, OrchestrationV2ThreadProjection, ThreadId } from "@t3tools/contracts";
import { MobileThreadAgentsSheet } from "./MobileThreadAgentsSheet";

/** Both floating controls share a single anchor so the native keyboard moves them together. */
export function FloatingSubagentsPill(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projection: Pick<OrchestrationV2ThreadProjection, "runs" | "subagents"> | null;
  readonly visible: boolean;
  readonly bottom: number;
  readonly showScrollToEnd: boolean;
  readonly onScrollToEnd: () => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const turn = props.projection === null ? null : deriveThreadTurnSubagents(props.projection);
  const segment = resolveSubagentPillSegment(turn, m);
  if (!props.visible || segment === null || turn === null) return null;
  return (
    <>
      <div
        data-floating-subagents="true"
        className="pointer-events-none absolute inset-x-0 z-30 flex items-center justify-center gap-2.5 py-1.5"
        style={{ bottom: props.bottom }}
      >
        <button
          type="button"
          aria-label={segment.accessibilityLabel}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => setOpen(true)}
          className="pointer-events-auto flex h-9 items-center gap-2 rounded-full border border-border bg-card/90 px-3.5 text-xs font-medium shadow-md backdrop-blur-md dark:bg-card/90"
        >
          <UsersIcon className="size-3.5" aria-hidden="true" />
          <span className="tabular-nums">{segment.label}</span>
          {turn.liveCount > 0 ? (
            <span
              aria-hidden="true"
              className="size-1.5 rounded-full bg-success motion-safe:animate-pulse"
            />
          ) : null}
        </button>
        {props.showScrollToEnd ? (
          <button
            type="button"
            data-scroll-to-end="true"
            aria-label={gt("Scroll to end")}
            onPointerDown={(event) => event.preventDefault()}
            onClick={props.onScrollToEnd}
            className="pointer-events-auto flex h-9 items-center gap-1.5 rounded-full border border-border bg-card/90 px-3.5 text-xs shadow-md backdrop-blur-md dark:bg-card/90"
          >
            <ChevronDownIcon className="size-3.5" />
            <T>Scroll to end</T>
          </button>
        ) : null}
      </div>
      <MobileThreadAgentsSheet
        environmentId={props.environmentId}
        threadId={props.threadId}
        subagents={turn.subagents}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
}
