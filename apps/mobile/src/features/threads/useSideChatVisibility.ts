import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { useMagpieEmbed } from "./MagpieEmbedContext";

const none: readonly string[] = [];

export function useSideChatVisibility(environmentId: string, threadId: string) {
  const key = JSON.stringify([useMagpieEmbed().hostId, environmentId, threadId]);
  const dismissed = useAtomValue(mobilePreferencesAtom, (preferences) => {
    if (AsyncResult.isInitial(preferences)) return null;
    return AsyncResult.isSuccess(preferences)
      ? (preferences.value.dismissedSideChats?.[key] ?? none)
      : none;
  });
  const updatePreferences = useAtomCommand(saveMobilePreferences);
  const dismiss = (ids: readonly string[]) => {
    void updatePreferences({
      transform: (current) => {
        const previous = current.dismissedSideChats?.[key] ?? none;
        return {
          dismissedSideChats: {
            ...current.dismissedSideChats,
            [key]: [...new Set([...previous, ...ids])],
          },
        };
      },
    });
  };
  const restore = () => {
    void updatePreferences({
      transform: (current) => {
        const dismissedSideChats = { ...current.dismissedSideChats };
        delete dismissedSideChats[key];
        return { dismissedSideChats };
      },
    });
  };
  return { dismissed, dismiss, restore };
}
