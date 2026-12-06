import * as SecureStore from "expo-secure-store";
import * as Dialog from "../../components/ui/Dialog";
import { useEffect, useEffectEvent, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useGT } from "gt-react-native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";

export function toggleDrawerFolder(expanded: ReadonlySet<string>, key: string) {
  const next = new Set(expanded);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

/** Folder controls only change expansion; thread controls always dismiss, including reselect. */
export function MagpieThreadDrawer(props: {
  readonly selectedThreadKey: string | null;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly onOpenSettings: () => void;
}) {
  const gt = useGT();
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const { environments } = useEnvironments();
  const { setPrimarySidebarVisible, openWorkspaceTab, startNewTask } = useAdaptiveWorkspaceLayout();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [environmentOrder, setEnvironmentOrder] = useState<readonly string[]>([]);
  const loadFailed = useEffectEvent((error: unknown) =>
    Dialog.alert(gt("Could not load environment order"), String(error)),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- read the persisted native SecureStore order when the drawer mounts
  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync("t3code.magpie-environment-order")
      .then((raw) => {
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        if (active && Array.isArray(parsed) && parsed.every((id) => typeof id === "string"))
          setEnvironmentOrder(parsed);
      })
      .catch((error: unknown) => {
        if (active) loadFailed(error);
      });
    return () => {
      active = false;
    };
  }, []);
  const persistEnvironmentOrder = async (ids: readonly string[]) => {
    try {
      await SecureStore.setItemAsync("t3code.magpie-environment-order", JSON.stringify(ids));
      setEnvironmentOrder(ids);
    } catch (error) {
      Dialog.alert(gt("Could not save environment order"), String(error));
    }
  };
  const ordered = [...environments].sort((a, b) => {
    const ai = environmentOrder.indexOf(a.environmentId),
      bi = environmentOrder.indexOf(b.environmentId);
    return (ai < 0 ? Infinity : ai) - (bi < 0 ? Infinity : bi);
  });
  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ padding: 10 }}>
        {ordered.map((environment, environmentIndex) => (
          <View key={environment.environmentId}>
            <View style={{ height: 32, flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text
                numberOfLines={1}
                style={{ flex: 1, fontSize: 12, lineHeight: 16, fontWeight: "500" }}
              >
                {environment.label}
              </Text>
              {environmentIndex > 0 ? (
                <Pressable
                  accessibilityLabel={gt("Move environment up")}
                  onPress={() => {
                    const ids = ordered.map((item) => String(item.environmentId));
                    [ids[environmentIndex - 1], ids[environmentIndex]] = [
                      ids[environmentIndex]!,
                      ids[environmentIndex - 1]!,
                    ];
                    void persistEnvironmentOrder(ids);
                  }}
                >
                  <SymbolView
                    name="arrow.up"
                    size={14}
                    tintColorClassName="accent-foreground-muted"
                  />
                </Pressable>
              ) : null}
            </View>
            {projects
              .filter((project) => project.environmentId === environment.environmentId)
              .map((project) => {
                const key = `${project.environmentId}:${project.id}`;
                const expanded = !collapsed.has(key);
                return (
                  <View key={key}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={project.title}
                      accessibilityState={{ expanded }}
                      onPress={() => setCollapsed((current) => toggleDrawerFolder(current, key))}
                      style={{ height: 32, flexDirection: "row", alignItems: "center", gap: 10 }}
                    >
                      <SymbolView
                        name={expanded ? "folder.fill" : "folder"}
                        size={16}
                        tintColorClassName="accent-foreground-muted"
                      />
                      <Text
                        numberOfLines={1}
                        style={{ flex: 1, fontSize: 14, lineHeight: 20, fontWeight: "500" }}
                      >
                        {project.title}
                      </Text>
                      <SymbolView
                        name={expanded ? "chevron.down" : "chevron.right"}
                        size={12}
                        tintColorClassName="accent-foreground-muted"
                      />
                    </Pressable>
                    {expanded
                      ? threads
                          .filter(
                            (thread) =>
                              thread.environmentId === project.environmentId &&
                              thread.projectId === project.id &&
                              !thread.archivedAt,
                          )
                          .map((thread) => (
                            <Pressable
                              key={thread.id}
                              accessibilityRole="button"
                              accessibilityState={{
                                selected:
                                  props.selectedThreadKey ===
                                  scopedThreadKey(thread.environmentId, thread.id),
                              }}
                              onPress={() => {
                                setPrimarySidebarVisible(false);
                                props.onSelectThread(thread);
                              }}
                              style={{
                                paddingLeft: 26,
                                minHeight: 36,
                                justifyContent: "center",
                                paddingVertical: 4,
                              }}
                            >
                              <Text
                                numberOfLines={1}
                                style={{
                                  fontSize: 14,
                                  lineHeight: 20,
                                  fontWeight: thread.settledAt ? "400" : "500",
                                }}
                              >
                                {thread.title}
                              </Text>
                              <Text
                                className="text-foreground-muted"
                                numberOfLines={1}
                                style={{
                                  fontSize: 12,
                                  lineHeight: 16,
                                  fontWeight: "400",
                                  fontVariant: ["tabular-nums"],
                                }}
                              >
                                {new Date(thread.updatedAt).toLocaleDateString()}
                              </Text>
                            </Pressable>
                          ))
                      : null}
                  </View>
                );
              })}
          </View>
        ))}
      </ScrollView>
      <View className="border-t border-drawer-border" style={{ padding: 12, gap: 12 }}>
        <Pressable
          onPress={() => {
            setPrimarySidebarVisible(false);
            startNewTask();
          }}
        >
          <Text>{gt("New thread")}</Text>
        </Pressable>
        <Pressable
          onPress={() => {
            setPrimarySidebarVisible(false);
            openWorkspaceTab("workflows");
          }}
        >
          <Text>{gt("Workflows")}</Text>
        </Pressable>
        <Pressable
          onPress={() => {
            setPrimarySidebarVisible(false);
            props.onOpenSettings();
          }}
        >
          <Text>{gt("Settings and scheduled tasks")}</Text>
        </Pressable>
      </View>
    </View>
  );
}
