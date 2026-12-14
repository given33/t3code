import { HeaderHeightContext } from "@react-navigation/elements";
import { useStableCallback } from "../../../lib/useStableCallback";
import { NativeColumnLayoutMetricsContext } from "../../../native/native-layout-metrics";
import {
  CommonActions,
  StackActions,
  NavigationContext,
  NavigationRouteContext,
  useNavigation,
  type NavigationProp,
  type ParamListBase,
} from "@react-navigation/native";
import { Activity, createContext, useMemo, useState, type ReactNode } from "react";
import {
  NativePrimaryColumnContext,
  NativeWorkspaceTabActivityContext,
  WorkspaceSlotOptionsContext,
} from "../../../native/v5-workspace-context";
import {
  AdaptiveWorkspaceContext,
  useAdaptiveWorkspaceLayout,
} from "../adaptive-workspace-context";
import {
  WorkspaceTabsContext,
  WorkspaceTabsProvider,
  useWorkspaceTabs,
} from "./WorkspaceTabsContext";

import type { WorkspaceTab } from "./workspace-tabs-state";

import type { WorkspaceDetail } from "./workspace-detail-selection";

export function magpieWorkspaceDetailAction(
  detail: WorkspaceDetail,
  topRouteName?: string,
  topRouteKey?: string,
) {
  if (detail.name === "Thread" && topRouteName === "Thread" && topRouteKey)
    return {
      ...CommonActions.setParams({
        environmentId: undefined,
        threadId: undefined,
        draft: undefined,
        inspector: undefined,
        ...detail.params,
      }),
      source: topRouteKey,
    };
  return detail.name === "Thread" && topRouteName === "Thread"
    ? StackActions.replace(detail.name, detail.params)
    : StackActions.push(detail.name, detail.params);
}

export const MagpieWorkspaceDrawerContext = createContext(false);
const DRAWER_ROUTE = { key: "magpie-workspace-drawer", name: "Home", params: undefined } as const;
const drawerOptions = { byRoute: new Map<string, object>(), set: () => {} };

type DrawerScopeProps = {
  readonly children: ReactNode;
  readonly onClose: () => void;
  readonly initialTab?: WorkspaceTab | "settings";
  readonly visible?: boolean;
  readonly transitioning?: boolean;
};

export function MagpieWorkspaceDrawerScope(props: DrawerScopeProps) {
  return (
    <Activity mode={props.visible === false && !props.transitioning ? "hidden" : "visible"}>
      <WorkspaceTabsProvider
        key={props.initialTab}
        initialTab={props.initialTab === "settings" ? "threads" : props.initialTab}
      >
        <DrawerScope {...props} />
      </WorkspaceTabsProvider>
    </Activity>
  );
}

function DrawerScope(props: DrawerScopeProps) {
  const { onClose, visible = true } = props;
  const drawerActivity = { active: visible, isActive: useStableCallback(() => visible) };
  const drawerColumn = {
    presented: visible,
    selectedThreadKey: null,
    selectedPullRequestKey: null,
    selectedIssueKey: null,
  };
  const adaptive = useAdaptiveWorkspaceLayout();
  const workspace = useWorkspaceTabs()!;
  const navigation = useNavigation<NavigationProp<ParamListBase>>();
  const [settingsOpen, setSettingsOpen] = useState(props.initialTab === "settings");
  const scopedNavigation = useMemo(() => {
    const selectList = (name: string) => {
      setSettingsOpen(name === "Settings");
      if (name === "Home") workspace.dispatch({ type: "select", tab: "threads" });
    };
    return new Proxy(navigation, {
      get(target, key, receiver) {
        if (key === "isFocused") return () => visible;
        if (key === "setOptions") return () => {};
        if (key === "dispatch") {
          return (input: Parameters<typeof navigation.dispatch>[0]) => {
            const action = typeof input === "function" ? input(target.getState()) : input;
            if (action.type === "RESET" && action.payload && "routes" in action.payload) {
              const routes = action.payload.routes as readonly { name: string; params?: object }[];
              if (routes.some((route) => route.name === "Home" || route.name === "Settings")) {
                const pages = routes.filter(
                  (route) => route.name !== "Home" && route.name !== "Settings",
                );
                if (pages.length === 0) selectList(routes.at(-1)?.name ?? "Home");
                else {
                  onClose();
                  for (const route of pages) target.navigate(route.name, route.params);
                }
                return;
              }
            }
            onClose();
            return target.dispatch(action);
          };
        }
        if (key === "navigate" || key === "push" || key === "replace") {
          return (...args: unknown[]) => {
            const name =
              typeof args[0] === "string" ? args[0] : (args[0] as { name?: string })?.name;
            if (name === "Home" || name === "Settings") return selectList(name);
            onClose();
            return Reflect.apply(Reflect.get(target, key), target, args);
          };
        }
        return Reflect.get(target, key, receiver);
      },
    });
  }, [navigation, onClose, visible, workspace]);
  const actions = {
    ...adaptive,
    startNewTask: () => {
      onClose();
      adaptive.startNewTask();
    },
    selectDetail: (...args: Parameters<NonNullable<typeof adaptive.selectDetail>>) => {
      onClose();
      adaptive.selectDetail?.(...args);
    },
    openWorkspaceTab: (tab: Parameters<typeof adaptive.openWorkspaceTab>[0]) => {
      setSettingsOpen(tab === "settings");
      if (tab !== "settings") workspace.dispatch({ type: "select", tab });
    },
  };
  return (
    <MagpieWorkspaceDrawerContext value={true}>
      <HeaderHeightContext value={0}>
        <NativeColumnLayoutMetricsContext value={null}>
          <NavigationContext value={scopedNavigation}>
            <NavigationRouteContext value={DRAWER_ROUTE}>
              <WorkspaceSlotOptionsContext value={drawerOptions}>
                <NativeWorkspaceTabActivityContext value={drawerActivity}>
                  <NativePrimaryColumnContext value={drawerColumn}>
                    <AdaptiveWorkspaceContext value={actions}>
                      <WorkspaceTabsContext value={{ ...workspace, settingsOpen }}>
                        {props.children}
                      </WorkspaceTabsContext>
                    </AdaptiveWorkspaceContext>
                  </NativePrimaryColumnContext>
                </NativeWorkspaceTabActivityContext>
              </WorkspaceSlotOptionsContext>
            </NavigationRouteContext>
          </NavigationContext>
        </NativeColumnLayoutMetricsContext>
      </HeaderHeightContext>
    </MagpieWorkspaceDrawerContext>
  );
}
