import { useAtomValue } from "@effect/atom-react";
import { defaultHandoffTarget, handoffReason } from "@t3tools/client-runtime/state/peerLinks";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { useOwnerWindow } from "~/lib/ownerWindow";
import { useEnvironmentMachines } from "~/state/environments";
import { useThreadShell } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import {
  isThreadActiveForHandoff,
  threadHandoffDialog,
  threadHandoffEnvironment,
} from "~/state/threadHandoff";
import { useAtomCommand } from "~/state/use-atom-command";
import { DialogWindow } from "../DialogWindow";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Radio, RadioGroup } from "../ui/radio-group";
import { Spinner } from "../ui/spinner";
import { useHandoffProject } from "./useHandoffProject";
import { stackedThreadToast, toastManager } from "../ui/toast";

export function ThreadHandoffDialogHost() {
  const request = useAtomValue(threadHandoffDialog.atom);
  if (request === null) return null;
  const close = () => threadHandoffDialog.close(request);
  return (
    <DialogWindow key={request.id} onWindowClosed={close}>
      <ThreadHandoffDialog
        threadRef={request.threadRef}
        initialTargetEnvironmentId={request.options?.initialTargetEnvironmentId}
        onClose={close}
      />
    </DialogWindow>
  );
}

function ThreadHandoffDialog({
  threadRef,
  initialTargetEnvironmentId,
  onClose,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly initialTargetEnvironmentId: EnvironmentId | undefined;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const view = useOwnerWindow();
  const machines = useEnvironmentMachines();
  const targets = useEnvironmentQuery(
    threadHandoffEnvironment.options(
      {
        environmentId: threadRef.environmentId,
        input: { threadId: threadRef.threadId },
      },
      "dialog",
    ),
    m,
  );
  const start = useAtomCommand(threadHandoffEnvironment.start, { reportFailure: false });
  const active = isThreadActiveForHandoff(useThreadShell(threadRef));
  const [picked, setPicked] = useState<EnvironmentId | null>(initialTargetEnvironmentId ?? null);
  const options = targets.isPending || targets.error ? [] : (targets.data?.options ?? []);
  const chosen =
    picked === null
      ? defaultHandoffTarget(options, null)
      : options.find(
          (option) =>
            option.environmentId === picked &&
            (option.reason === null || option.projectSelectionRequired),
        );
  const needsProject = chosen?.projectSelectionRequired === true;
  const project = useHandoffProject(
    threadRef,
    chosen?.environmentId,
    needsProject,
    false,
    chosen?.projectChoices,
  );

  // The move outlasts the dialog: the thread's own notice shows how it goes.
  const move = (projectId?: ProjectId) => {
    if (chosen === undefined) return;
    onClose();
    void start({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        environmentId: chosen.environmentId,
        ...(active ? { stopActiveRun: true } : {}),
        ...(projectId === undefined ? {} : { projectId }),
      },
    }).then((result) => {
      if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not move the thread to ${{ machine: chosen.label }}`,
          ...(error instanceof Error ? { description: handoffReason(error.message, m) } : {}),
        }),
      );
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <T>Continue on another machine</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              The thread moves with its conversation and its code, including commits you have not
              pushed and uncommitted changes. This copy becomes read-only.
            </T>
          </DialogDescription>
          {active ? (
            <DialogDescription>
              <T>
                The current run will stop at a safe boundary first. Its context and uncommitted
                changes will be saved before the move.
              </T>
            </DialogDescription>
          ) : null}
        </DialogHeader>
        <DialogPanel>
          {targets.isPending || (targets.data === null && targets.error === null) ? (
            <p className="flex items-center gap-2 text-muted-foreground text-sm">
              <Spinner size="sm" />
              <T>Asking linked machines…</T>
            </p>
          ) : targets.error ? (
            <p role="alert" className="text-destructive text-sm">
              {gt`Could not load linked machines.`} {handoffReason(targets.error, m)}
            </p>
          ) : options.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {gt`This machine has no linked machines.`}{" "}
              <Link
                to="/settings/connections"
                className="underline"
                onClick={() => {
                  if (view !== window) void window.desktopBridge?.revealWindow();
                  onClose();
                }}
              >
                {gt`Link one in Settings`}
              </Link>
            </p>
          ) : (
            <RadioGroup
              aria-label={gt`Machine to continue on`}
              value={chosen?.environmentId ?? ""}
              onValueChange={(value) => setPicked(value as EnvironmentId)}
            >
              {options.map((option) => (
                <label
                  key={option.environmentId}
                  className="flex items-start gap-2.5 text-sm has-data-disabled:text-muted-foreground"
                >
                  <Radio
                    className="mt-0.5"
                    value={option.environmentId}
                    disabled={option.reason !== null && !option.projectSelectionRequired}
                  />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex min-w-0 items-center gap-1.5 font-medium">
                      <EnvironmentMachineIcon
                        kind={machines.get(option.environmentId) ?? "server"}
                        className="size-3.5 shrink-0"
                      />
                      <span className="truncate">
                        <Var>{option.label}</Var>
                      </span>
                    </span>
                    {option.reason === null ? null : (
                      <span className="text-muted-foreground text-xs">
                        {handoffReason(option.reason, m)}
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </RadioGroup>
          )}
          {project.picker}
          {needsProject && !project.picker && !project.clone ? (
            <p className="text-sm text-muted-foreground">
              {gt`Connect to the destination in Settings and make sure a project is available, then check again.`}
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button
            variant="ghost-muted"
            size="sm"
            disabled={targets.isPending}
            onClick={targets.refresh}
          >
            {gt`Check again`}
          </Button>
          <Button variant="outline" size="sm" onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button
            size="sm"
            onClick={() => {
              if (project.clone) project.clone(move);
              else move(project.projectId);
            }}
            disabled={
              chosen === undefined || (needsProject && !project.projectId && !project.clone)
            }
          >
            {project.clone
              ? gt`Add project and move`
              : chosen === undefined
                ? gt`Move thread`
                : gt`Move to ${{ machine: chosen.label }}`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
