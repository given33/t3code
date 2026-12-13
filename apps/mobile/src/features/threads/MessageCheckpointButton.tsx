import { useState } from "react";
import { Pressable } from "react-native";
import { useGT } from "gt-react-native";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as Dialog from "../../components/ui/Dialog";
import { SymbolView } from "../../components/ui/AppSymbol";
import { threadEnvironment } from "../../state/threads";
import { useQuietThreadStructure } from "../../state/use-thread-detail";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useMagpieEmbed } from "./MagpieEmbedContext";
import { messageRevertCheckpoint } from "./threadCheckpoint";

export function MessageCheckpointButton(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly runId: string | null | undefined;
  readonly inputIntent: string | undefined;
}) {
  const gt = useGT();
  const embed = useMagpieEmbed(props.environmentId);
  const structure = useQuietThreadStructure(scopeThreadRef(props.environmentId, props.threadId));
  const [busy, setBusy] = useState(false);
  const revert = useAtomCommand(threadEnvironment.revertCheckpoint, {
    label: "revert checkpoint",
    reportFailure: false,
  });
  const checkpoint = messageRevertCheckpoint(
    structure?.projection ?? null,
    props.runId,
    props.inputIntent,
  );
  if (!checkpoint || embed.permissions?.readOnly || embed.permissions?.actions === false)
    return null;
  const apply = async (restoreFiles: boolean) => {
    if (busy || !readEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope)) return;
    setBusy(true);
    const result = await revert({
      environmentId: props.environmentId,
      input: {
        threadId: props.threadId,
        turnCount: checkpoint.turnCount,
        ...(checkpoint.checkpointId
          ? { checkpointId: checkpoint.checkpointId, scopeId: checkpoint.scopeId }
          : {}),
        restoreFiles,
      },
    });
    setBusy(false);
    if (result._tag === "Failure")
      Dialog.alert(gt("Could not revert checkpoint"), String(squashAtomCommandFailure(result)));
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Revert to before this message")}
      disabled={busy}
      style={{
        width: 28,
        height: 28,
        alignItems: "center",
        justifyContent: "center",
        opacity: busy ? 0.4 : 1,
      }}
      onPress={() =>
        Dialog.alert(
          gt("Revert to before this message?"),
          gt(
            "Later conversation turns will be removed. Choose whether to restore tracked files too.",
          ),
          [
            { text: gt("Cancel"), style: "cancel" },
            {
              text: gt("Conversation only"),
              style: "destructive",
              onPress: () => void apply(false),
            },
            ...(checkpoint.canRestoreFiles
              ? [
                  {
                    text: gt("Conversation and files"),
                    style: "destructive" as const,
                    onPress: () => void apply(true),
                  },
                ]
              : []),
          ],
        )
      }
    >
      <SymbolView
        name="arrow.uturn.backward"
        size={14}
        tintColorClassName="accent-foreground-muted"
      />
    </Pressable>
  );
}
