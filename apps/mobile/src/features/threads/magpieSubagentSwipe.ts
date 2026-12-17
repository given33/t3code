import {
  StackActions,
  useFocusEffect,
  useNavigation,
  useNavigationState,
  useRoute,
} from "@react-navigation/native";
import { createContext, use, useCallback } from "react";
import { useStableCallback } from "../../lib/useStableCallback";

export type MagpieThreadSwipeTarget = { readonly back: (() => void) | null };

export const MagpieThreadSwipeContext = createContext<
  ((target: MagpieThreadSwipeTarget) => () => void) | null
>(null);

export function useMagpieThreadSwipe(input: {
  readonly enabled: boolean;
  readonly closePane: (() => void) | undefined;
  readonly returnToThread: (() => void) | undefined;
  readonly parent: { readonly environmentId: string; readonly threadId: string } | null;
}) {
  const register = use(MagpieThreadSwipeContext);
  const navigation = useNavigation();
  const route = useRoute();
  const stacked = useNavigationState((state) => {
    if (!input.enabled) return false;
    const index = state.routes.findIndex((entry) => entry.key === route.key);
    return route.name === "ThreadInspectorFullscreen" || state.routes[index - 1]?.name === "Thread";
  });
  const customBack = input.closePane ?? input.returnToThread;
  const overridePop = Boolean(customBack || (!stacked && input.parent));
  const back = useStableCallback(() => {
    if (!navigation.isFocused()) return;
    if (customBack) customBack();
    else if (stacked) navigation.goBack();
    else if (input.parent) navigation.dispatch(StackActions.replace("Thread", input.parent));
  });
  const enabled = input.enabled;
  useFocusEffect(
    useCallback(() => {
      if (!enabled || !register) return;
      const release = register({ back: stacked || overridePop ? back : null });
      if (overridePop) navigation.setOptions({ gestureEnabled: false });
      return () => {
        release();
        if (overridePop) navigation.setOptions({ gestureEnabled: true });
      };
    }, [enabled, register, stacked, overridePop, back, navigation]),
  );
}
