import type { ActiveTurnComposerAction } from "@t3tools/client-runtime/state/composer-dispatch";
import type { MagpieEmbedConfig } from "./MagpieEmbedContext";
import type { ComposerSendPresentation } from "./composerSendPresentation";

export function composerKeyboardStickyEnabled(input: {
  readonly embedded: boolean;
  readonly terminalOpen: boolean;
  readonly composerFocused: boolean;
  readonly platformEnabled: boolean;
}) {
  return (
    input.platformEnabled && (!input.embedded || (!input.terminalOpen && input.composerFocused))
  );
}

export function composerDraftActions(props: {
  readonly text: string;
  readonly attachmentCount: number;
  readonly canStopThread: boolean;
  readonly queuedEdit: object | null;
  readonly embed: MagpieEmbedConfig;
}) {
  const { embed, queuedEdit } = props;
  const hostLocked =
    embed.embeddedMode === "magpie-omni" &&
    (embed.permissions?.readOnly === true || embed.permissions?.actions === false);
  const hasContent = props.text.trim().length > 0 || props.attachmentCount > 0;
  const showStopAction = !hasContent && props.canStopThread && queuedEdit === null;
  return { hostLocked, hasContent, showStopAction };
}

export function composerSendMenu(
  presentation: ComposerSendPresentation,
  disabled: boolean,
  onSend: (action?: ActiveTurnComposerAction) => void,
) {
  const actions =
    !disabled && presentation.offersFollowUpChoice
      ? [presentation.action, presentation.alternate].filter(
          (action): action is ActiveTurnComposerAction => action !== null,
        )
      : [];
  return {
    actions,
    press: () => {
      if (!disabled) onSend();
    },
    select: (id: string) => {
      const action = actions.find((item) => item === id);
      if (action) onSend(action);
    },
  };
}
