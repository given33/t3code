import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  deriveWorkflowGroups,
  projectedSubagentsToRuntime,
  type RuntimeSubagent,
} from "@t3tools/client-runtime/state/subagentRuntime";
import {
  formatSubagentDisplayTitle,
  resolveSubagentMetadata,
  subagentCardDetail,
  subagentDetailPreview,
} from "@t3tools/client-runtime/state/subagent-display";
import { formatSubagentEffort } from "@t3tools/client-runtime/state/thread-execution";
import {
  isOrchestrationV2WorkActive,
  ThreadId,
  type EnvironmentId,
  type OrchestrationV2Subagent,
  type ServerProvider,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { SquareIcon } from "lucide-react";
import { useState } from "react";
import { useEnvironmentProviders } from "../../state/environments";
import { useLinkedThreadOpener } from "../../state/linkedThreadView";
import { orchestrationEnvironment } from "../../state/orchestration";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { toastManager } from "../ui/toast";
import { AgentElapsed } from "./AgentElapsed";
import { NativeChildWorkDialog } from "./NativeChildWorkDialog";

function stopKind(agent: OrchestrationV2Subagent) {
  if (!isOrchestrationV2WorkActive(agent.status)) return null;
  if (agent.workflow !== undefined)
    return agent.status === "running" &&
      agent.origin === "provider_native" &&
      agent.driver === "claudeAgent" &&
      agent.nativeTaskRef?.nativeId
      ? "workflow"
      : null;
  if (agent.origin === "app_owned" && agent.childThreadId !== null) return "subagent";
  return agent.origin === "provider_native" &&
    agent.driver === "claudeAgent" &&
    agent.runId !== null &&
    agent.nativeTaskRef?.strength === "strong" &&
    agent.nativeTaskRef.nativeId !== null
    ? "subagent"
    : null;
}

function AgentStopButton(props: {
  readonly environmentId: EnvironmentId;
  readonly agent: OrchestrationV2Subagent;
}) {
  const gt = useGT();
  const [confirm, setConfirm] = useState(false);
  const [stopping, setStopping] = useState(false);
  const interrupt = useAtomCommand(threadEnvironment.interruptTurn);
  const stopWorkflow = useAtomCommand(orchestrationEnvironment.stopWorkflow);
  const kind = stopKind(props.agent);
  const workflowAllowed = useAtomValue(
    orchestrationEnvironment.stopWorkflow.permissionAtom(props.environmentId),
  );

  if (kind === null || !workflowAllowed) return null;
  const stop = async () => {
    setStopping(true);
    try {
      const command = kind === "workflow" ? stopWorkflow : interrupt;
      const result = await command({
        environmentId: props.environmentId,
        input: { threadId: props.agent.threadId, subagentId: props.agent.id },
      });
      if (result._tag === "Failure")
        toastManager.add({
          type: "error",
          title:
            kind === "workflow" ? gt("Could not stop workflow") : gt("Could not stop subagent"),
        });
      setConfirm(false);
    } finally {
      setStopping(false);
    }
  };
  return (
    <Dialog open={confirm} onOpenChange={setConfirm}>
      <Button
        variant="destructive"
        size="icon-sm"
        aria-label={kind === "workflow" ? gt("Stop workflow") : gt("Stop agent")}
        disabled={stopping}
        onClick={() => setConfirm(true)}
      >
        <SquareIcon className="size-3" />
      </Button>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            {kind === "workflow" ? <T>Stop workflow?</T> : <T>Stop agent?</T>}
          </DialogTitle>
          <DialogDescription>
            {kind === "workflow" ? (
              <T>Every running agent in this workflow stops.</T>
            ) : (
              <T>Stop this agent?</T>
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setConfirm(false)}>
            <T>Cancel</T>
          </Button>
          <Button variant="destructive" disabled={stopping} onClick={() => void stop()}>
            <T>Stop</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function AgentContent(props: {
  readonly runtime: RuntimeSubagent;
  readonly model: string | null;
  readonly effort: string | null;
}) {
  const { runtime } = props;
  const gt = useGT();
  const detail = subagentCardDetail(
    subagentDetailPreview({ ...runtime, result: runtime.error ?? runtime.result }),
  );
  const label =
    runtime.status === "running" || runtime.status === "pending"
      ? gt("Working", { $context: "agent status" })
      : runtime.status === "completed"
        ? gt("Completed", { $context: "agent status" })
        : runtime.status === "failed"
          ? gt("Failed", { $context: "agent status" })
          : runtime.status === "waiting"
            ? gt("Waiting", { $context: "agent status" })
            : runtime.status === "idle"
              ? gt("Idle", { $context: "agent status" })
              : runtime.status === "cancelled"
                ? gt("Cancelled", { $context: "agent status" })
                : gt("Interrupted", { $context: "agent status" });
  return (
    <div className="flex min-w-0 gap-3 py-3.5">
      <span
        aria-label={label}
        className={`mt-1.5 size-2 shrink-0 rounded-full ${runtime.status === "failed" ? "bg-destructive" : runtime.status === "completed" ? "bg-success" : isOrchestrationV2WorkActive(runtime.status) ? "bg-primary" : "bg-muted-foreground"}`}
      />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-sm font-medium">
            {formatSubagentDisplayTitle(runtime.title)}
          </span>
          <span className="text-xs text-muted-foreground">
            <AgentElapsed agent={runtime} />
          </span>
        </div>
        <div className="flex flex-wrap gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span>{label}</span>
          {runtime.role ? (
            <span>{runtime.role}</span>
          ) : runtime.kind === "workflow" ? (
            <span>
              <T>Workflow</T>
            </span>
          ) : null}
          {props.model ? <span>{props.model}</span> : null}
          {props.effort ? <span className="rounded bg-secondary px-1">{props.effort}</span> : null}
        </div>
        {detail ? <p className="line-clamp-3 text-xs text-muted-foreground">{detail}</p> : null}
      </div>
    </div>
  );
}

function AgentRow(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly agent: OrchestrationV2Subagent;
  readonly runtime: RuntimeSubagent;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly onClose: () => void;
  readonly onNative: (threadId: ThreadId) => void;
}) {
  const m = useMessages();
  const navigate = useNavigate();
  const remote = useLinkedThreadOpener(
    scopeThreadRef(props.environmentId, props.threadId),
    props.agent.remoteChild,
    props.agent.title,
  );
  const provider = props.providers.find(
    (entry) => entry.instanceId === props.agent.providerInstanceId,
  );
  const metadata = resolveSubagentMetadata(
    { model: props.agent.model, modelSelection: props.agent.modelSelection, provider },
    m,
  );
  const effort = formatSubagentEffort({
    modelSlug: metadata.modelSlug,
    modelSelection: props.agent.modelSelection,
    provider,
  });
  const open = () => {
    props.onClose();
    if (props.agent.childThreadId !== null)
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(
          scopeThreadRef(props.environmentId, props.agent.childThreadId),
        ),
      });
    else if (remote !== null) remote.open("main");
    else props.onNative(props.agent.threadId);
  };
  return (
    <div className="flex items-center gap-3 border-b border-border">
      <button type="button" className="min-w-0 flex-1 text-left" onClick={open}>
        <AgentContent runtime={props.runtime} model={metadata.modelLabel} effort={effort} />
      </button>
      <AgentStopButton environmentId={props.environmentId} agent={props.agent} />
    </div>
  );
}

export function MobileThreadAgentsSheet(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly subagents: ReadonlyArray<OrchestrationV2Subagent>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const m = useMessages();
  const providersByEnvironment = useEnvironmentProviders();
  const [nativeThread, setNativeThread] = useState<ThreadId | null>(null);
  const runtime = projectedSubagentsToRuntime(props.subagents);
  const groups = new Map(
    deriveWorkflowGroups(runtime, m).map((group) => [group.workflow.id, group]),
  );
  const providers = providersByEnvironment.get(props.environmentId) ?? [];
  return (
    <>
      <Dialog open={props.open} onOpenChange={props.onOpenChange}>
        <DialogPopup variant="sheet" data-mobile-agents-sheet="true">
          <DialogHeader>
            <DialogTitle>
              <T>Agents</T>
            </DialogTitle>
            <DialogDescription className="sr-only">
              <T>Agents in this turn</T>
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 overflow-y-auto px-5 pb-safe [&>div:last-child]:mb-4">
            {props.subagents.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                <T>No agents in this turn.</T>
              </p>
            ) : (
              props.subagents.map((agent) => {
                const entry = runtime.find((item) => item.id === agent.id)!;
                const group = groups.get(agent.id);
                return (
                  <div key={agent.id}>
                    <AgentRow
                      environmentId={props.environmentId}
                      threadId={props.threadId}
                      agent={agent}
                      runtime={entry}
                      providers={providers}
                      onClose={() => props.onOpenChange(false)}
                      onNative={setNativeThread}
                    />
                    {group ? (
                      <div className="border-l border-border pl-4">
                        {group.phases.map((phase) => (
                          <section key={phase.index}>
                            <h3 className="pt-3 text-xs font-medium text-muted-foreground">
                              {phase.title}
                            </h3>
                            {phase.members.map((member) => (
                              <WorkflowMember
                                key={member.id}
                                member={member}
                                environmentId={props.environmentId}
                                onNative={() => setNativeThread(agent.threadId)}
                                onClose={() => props.onOpenChange(false)}
                              />
                            ))}
                          </section>
                        ))}
                        {group.unphasedMembers.map((member) => (
                          <WorkflowMember
                            key={member.id}
                            member={member}
                            environmentId={props.environmentId}
                            onNative={() => setNativeThread(agent.threadId)}
                            onClose={() => props.onOpenChange(false)}
                          />
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </DialogPopup>
      </Dialog>
      {nativeThread !== null ? (
        <NativeChildWorkDialog
          environmentId={props.environmentId}
          threadId={nativeThread}
          open
          onOpenChange={(open) => {
            if (!open) setNativeThread(null);
          }}
        />
      ) : null}
    </>
  );
}

function WorkflowMember(props: {
  readonly member: RuntimeSubagent;
  readonly environmentId: EnvironmentId;
  readonly onNative: () => void;
  readonly onClose: () => void;
}) {
  const navigate = useNavigate();
  const content = (
    <AgentContent runtime={props.member} model={props.member.model} effort={props.member.effort} />
  );
  return (
    <button
      type="button"
      className="w-full text-left"
      onClick={() => {
        props.onClose();
        if (props.member.childThreadId === null) {
          props.onNative();
          return;
        }
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(
            scopeThreadRef(props.environmentId, ThreadId.make(props.member.childThreadId!)),
          ),
        });
      }}
    >
      {content}
    </button>
  );
}
