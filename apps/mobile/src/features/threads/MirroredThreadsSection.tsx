import type { MirroredCatalogEntry } from "@t3tools/client-runtime/linked-thread";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { useMagpieEmbed } from "./MagpieEmbedContext";
import { useOpenLinkedThreadRead } from "./useOpenLinkedThread";

const PAGE_SIZE = 20;

export function MirroredThreadsSection({
  entries,
}: {
  readonly entries: readonly MirroredCatalogEntry[];
}) {
  const gt = useGT();
  const embed = useMagpieEmbed();
  const { setPrimarySidebarVisible } = useAdaptiveWorkspaceLayout();
  const openRead = useOpenLinkedThreadRead();
  const [limit, setLimit] = useState(PAGE_SIZE);
  return (
    <View className="gap-1 px-2 pt-3">
      <Text className="px-2 font-t3-medium text-xs text-drawer-foreground-muted">
        <T>Offline mirrors</T>
      </Text>
      {entries.slice(0, limit).map(({ viaEnvironmentId, entry }) => (
        <Pressable
          key={entry.canonicalThreadId}
          accessibilityRole="button"
          className="flex-row items-center gap-2 rounded-xl px-2 py-2 active:opacity-70"
          onPress={() => {
            if (embed.embeddedMode === "magpie-omni") setPrimarySidebarVisible(false);
            openRead(
              { environmentId: entry.sourceEnvironmentId, threadId: entry.sourceThreadId },
              { viaEnvironmentId, label: entry.sourceEnvironmentLabel },
              entry.title,
            );
          }}
        >
          <View className="min-w-0 flex-1 gap-0.5">
            <Text numberOfLines={1} className="font-t3-medium text-sm text-drawer-foreground">
              {entry.title}
            </Text>
            <Text numberOfLines={1} className="text-xs text-drawer-foreground-muted">
              {gt`${{ project: entry.project.title }} · ${{ machine: entry.sourceEnvironmentLabel }}`}
            </Text>
          </View>
          <Text className="rounded-md bg-subtle px-1.5 py-1 text-xs text-drawer-foreground-muted">
            <T>Offline mirror</T>
          </Text>
        </Pressable>
      ))}
      {entries.length > limit ? (
        <Pressable
          accessibilityRole="button"
          className="p-2 active:opacity-70"
          onPress={() => setLimit(limit + PAGE_SIZE)}
        >
          <Text className="text-sm text-drawer-foreground-muted">
            <T>Show more mirrors</T>
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}
