import { useAtomValue } from "@effect/atom-react";
import { useGT, useMessages, plural, part } from "gt-react-native";
import { StackActions, useNavigation } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  resolveProviderInstanceDisplayName,
  shouldShowInstanceBadge,
} from "@t3tools/client-runtime/state/provider-instance-display";
import { summarizeSubagentStatuses } from "@t3tools/client-runtime/state/subagent-display";
import { isActiveSubagentStatus } from "@t3tools/client-runtime/state/subagentRuntime";
import type {
  EnvironmentId,
  OrchestrationV2Notification,
  OrchestrationV2Subagent,
  OrchestrationV2TurnItem,
  ServerConfig,
  ThreadId,
} from "@t3tools/contracts";
import type { ReactNode } from "react";
import { Pressable, View, type ColorValue } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ProviderIcon, ProviderInstanceIcon } from "../../components/ProviderIcon";
import { cn } from "../../lib/cn";
import type { ThreadFeedActivity } from "@t3tools/client-runtime/work-log/thread-feed";
import { serverEnvironment } from "../../state/server";
import { environmentThreadDetails } from "../../state/threads";
import { subagentCardElapsed } from "./subagent-card-presentation";
import {
  findNotifiedSubagent,
  formatNotificationTimestamp,
  resolveSubagentNotificationCard,
} from "./subagent-notification-presentation";
import { useServerConfigs } from "../../state/entities";
import { SubagentRow } from "./SubagentRow";
import { resolveSubagentRowPresentation } from "./threadAgentsPresentation";
import { useVisibleSecondClock } from "./use-visible-second-clock";
import { subagentThreadTarget } from "@t3tools/client-runtime/state/thread-subagents";
import { useLinkedThreadReach } from "../../state/linkedThread";
import { WorkLogBlock } from "./work-log-layout";

import { useOpenThreadInspector } from "./thread-inspector-navigation";
import { useOpenLinkedThreadRead } from "./useOpenLinkedThread";

type SubagentItem = Extract<OrchestrationV2TurnItem, { type: "subagent" }>;
type AgentTiming = Pick<OrchestrationV2Subagent, "status" | "startedAt" | "completedAt">;
type AgentLink = Pick<OrchestrationV2Subagent, "title" | "childThreadId" | "remoteChild">;

function useSubagentLinks(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  agents: ReadonlyArray<AgentLink>,
) {
  const gt = useGT();
  const navigation = useNavigation();
  const openInspector = useOpenThreadInspector();
  const openLinkedRead = useOpenLinkedThreadRead();
  const reach = useLinkedThreadReach(environmentId, agents);
  const source = { environmentId, threadId };
  return (agent: AgentLink) => {
    const target = subagentThreadTarget(agent, environmentId, reach.ownConnection, reach.isLinked);
    if (target === null) return null;
    return {
      hint:
        target.linked === undefined
          ? gt`Opens this agent's thread`
          : gt`Opens a read-only view of this agent's thread on ${{ label: target.linked.label }}`,
      open: () => {
        if (target.linked !== undefined) {
          openLinkedRead(target, target.linked, agent.title, { source });
          return;
        }
        if (openInspector(source, { type: "thread", ...target })) return;
        navigation.dispatch(
          StackActions.push("Thread", {
            environmentId: String(target.environmentId),
            threadId: String(target.threadId),
          }),
        );
      },
    };
  };
}

function SubagentCard({ children }: { readonly children: ReactNode }) {
  return (
    <View className="mb-1 gap-px rounded-xl border border-border bg-card/30 p-1">{children}</View>
  );
}

function SubagentElapsed({ agents }: { readonly agents: ReadonlyArray<AgentTiming> }) {
  const live = agents.some((agent) => isActiveSubagentStatus(agent.status));
  const nowMs = useVisibleSecondClock(live);
  const messages = useMessages();
  const elapsed = subagentCardElapsed(agents, nowMs, messages);
  return elapsed ? (
    <Text className="shrink-0 text-xs tabular-nums text-foreground-muted">{elapsed}</Text>
  ) : null;
}

export function ThreadSubagentNotificationRow(props: {
  readonly environmentId: EnvironmentId;
  readonly notification: OrchestrationV2Notification & { readonly threadId: ThreadId };
  readonly createdAt: string;
  readonly onCopyRow: () => void;
  readonly fallback: ReactNode;
}) {
  const { environmentId, notification, createdAt } = props;
  const gt = useGT();
  const messages = useMessages();
  const agent = useAtomValue(
    environmentThreadDetails.threadAtom(scopeThreadRef(environmentId, notification.threadId)),
    (thread) => findNotifiedSubagent(thread?.projection.subagents ?? [], notification.source),
  );
  const card = resolveSubagentNotificationCard({ agent, notification, createdAt });
  const linkFor = useSubagentLinks(
    environmentId,
    notification.threadId,
    card ? [card.subagent] : [],
  );
  if (card === null) return props.fallback;
  const link = linkFor(card.subagent);
  const presentation = resolveSubagentRowPresentation(card.subagent, link !== null, messages);
  const timestamp = card.resumed ? null : formatNotificationTimestamp(createdAt);
  return (
    <SubagentCard>
      <Pressable
        testID="thread-subagent-notification-card"
        accessible
        accessibilityRole={link ? "link" : "text"}
        accessibilityLabel={[
          presentation.title,
          presentation.statusLabel,
          presentation.detail,
          timestamp,
        ]
          .filter(Boolean)
          .join(", ")}
        accessibilityHint={
          link ? `${link.hint}. ${gt`Long press to copy.`}` : gt`Long press to copy.`
        }
        onPress={link?.open}
        onLongPress={props.onCopyRow}
        className="rounded-lg px-3 py-3 active:bg-subtle"
      >
        <SubagentRow
          environmentId={environmentId}
          subagent={card.subagent}
          canOpenRemote={link !== null}
          elapsed={
            card.resumed ? (
              <SubagentElapsed agents={[card.subagent]} />
            ) : timestamp ? (
              <Text className="shrink-0 text-xs tabular-nums text-foreground-muted">
                {timestamp}
              </Text>
            ) : null
          }
        />
      </Pressable>
    </SubagentCard>
  );
}

function SubagentAvatar(props: {
  readonly item: SubagentItem;
  readonly config: ServerConfig | null | undefined;
}) {
  const providers = props.config?.providers ?? [];
  const provider = providers.find(
    (candidate) => candidate.instanceId === props.item.providerInstanceId,
  );
  // A remote task's own driver is only a "remote" label.
  const driver =
    provider?.driver ?? (props.item.remoteChild === undefined ? props.item.driver : undefined);
  const badgeEntries = providers.map((candidate) => {
    const rawConfig = props.config?.settings.providerInstances[candidate.instanceId]?.config;
    const instanceConfig =
      rawConfig !== null && typeof rawConfig === "object"
        ? (rawConfig as Readonly<Record<string, unknown>>)
        : null;
    const agentId = instanceConfig?.source === "local" ? undefined : instanceConfig?.agentId;
    return {
      ...candidate,
      driverKind: candidate.driver,
      acpRegistryAgentId: typeof agentId === "string" ? agentId.trim() || undefined : undefined,
    };
  });
  const badgeEntry = badgeEntries.find(
    (candidate) => candidate.instanceId === props.item.providerInstanceId,
  );
  const showBadge =
    provider !== undefined &&
    badgeEntry !== undefined &&
    shouldShowInstanceBadge(badgeEntry, badgeEntries);
  return (
    <View
      accessible={false}
      className="h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border bg-card"
    >
      {showBadge ? (
        <ProviderInstanceIcon
          provider={provider.driver}
          iconUrl={provider.iconUrl}
          size={15}
          displayName={resolveProviderInstanceDisplayName(provider)}
          accentColor={provider.accentColor}
          showBadge
        />
      ) : driver === undefined ? (
        <SymbolView name="robot" size={13} tintColorClassName="accent-icon-muted" />
      ) : (
        <ProviderIcon provider={driver} iconUrl={provider?.iconUrl} size={15} />
      )}
    </View>
  );
}

export function ThreadSubagentGroup(props: {
  readonly activities: ReadonlyArray<ThreadFeedActivity>;
  readonly environmentId: EnvironmentId;
  readonly anchorKey: string;
  readonly expandedRows: Readonly<Record<string, boolean>>;
  readonly iconSubtleColor: ColorValue;
  readonly onToggleRow: (rowId: string, anchorKey: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const config = useAtomValue(serverEnvironment.configValueAtom(props.environmentId));
  const members = props.activities.flatMap(({ projectedItem }) =>
    projectedItem.item.type === "subagent" ? [projectedItem.item] : [],
  );
  const liveAgents = useAtomValue(
    environmentThreadDetails.threadAtom(scopeThreadRef(props.environmentId, members[0]!.threadId)),
    (thread) => thread?.projection.subagents,
  );
  const agents = members.map((item) => {
    const live = liveAgents?.find((agent) => agent.id === item.subagentId);
    return {
      ...item,
      item,
      status: live?.status ?? item.status,
      startedAt: live?.startedAt ?? item.startedAt,
      completedAt: live?.completedAt ?? item.completedAt,
      result: live?.result ?? item.result,
      progress: live?.progress ?? item.progress,
      model: live?.model ?? null,
      modelSelection: live?.modelSelection,
    };
  });
  const linkFor = useSubagentLinks(props.environmentId, members[0]!.threadId, agents);
  const grouped = agents.length > 1;
  const label = gt`${plural(
    { count: agents.length },
    {
      one: part`${{ count: agents.length }} subagent`,
      other: part`${{ count: agents.length }} subagents`,
    },
  )}`;
  const summary = summarizeSubagentStatuses(
    agents.map((agent) => agent.status),
    messages,
  );
  const expanded = props.expandedRows[props.anchorKey] ?? false;
  const serverConfigs = useServerConfigs();
  // A task in a linked environment runs a provider instance of that environment.
  const configOf = (item: SubagentItem) =>
    item.remoteChild === undefined ? config : serverConfigs.get(item.remoteChild.environmentId);
  return (
    <WorkLogBlock>
      {grouped ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`${{ label }}, ${{ summary }}`}
          accessibilityState={{ expanded }}
          onPress={() => props.onToggleRow(props.anchorKey, props.anchorKey)}
          className="min-h-14 flex-row items-center gap-3 rounded-lg py-2 active:bg-subtle"
        >
          <View className="flex-row items-center">
            {agents.slice(0, 3).map((agent, index) => (
              <View key={agent.item.id} style={{ marginLeft: index === 0 ? 0 : -7 }}>
                <SubagentAvatar item={agent.item} config={configOf(agent.item)} />
              </View>
            ))}
            {agents.length > 3 ? (
              <View className="-ml-2 h-7 w-7 items-center justify-center rounded-full border border-border bg-card">
                <Text className="text-2xs text-foreground-muted">+{agents.length - 3}</Text>
              </View>
            ) : null}
          </View>
          <View className="min-w-0 flex-1 gap-0.5">
            <Text numberOfLines={1} className="font-t3-medium text-sm text-foreground">
              {label}
            </Text>
            <Text
              numberOfLines={1}
              className={cn(
                "text-2xs text-foreground-muted",
                agents.some((agent) => isActiveSubagentStatus(agent.status))
                  ? "text-adaptive-sky-600-400"
                  : agents.some((agent) => agent.status === "failed") &&
                      "text-adaptive-rose-600-400",
              )}
            >
              {summary}
            </Text>
          </View>
          <SubagentElapsed agents={agents} />
          <SymbolView
            name={expanded ? "chevron.up" : "chevron.down"}
            size={11}
            tintColor={props.iconSubtleColor}
          />
        </Pressable>
      ) : null}
      {!grouped || expanded ? (
        <SubagentCard>
          {agents.map((agent) => {
            const link = linkFor(agent);
            return (
              <Pressable
                key={agent.item.id}
                accessible
                accessibilityRole={link === null ? undefined : "link"}
                accessibilityHint={link?.hint ?? gt`Provider-managed agent`}
                disabled={link === null}
                onPress={link?.open}
                className="rounded-lg px-3 py-3 active:bg-subtle"
              >
                <SubagentRow
                  environmentId={props.environmentId}
                  subagent={agent}
                  canOpenRemote={link !== null}
                  elapsed={<SubagentElapsed agents={[agent]} />}
                />
              </Pressable>
            );
          })}
        </SubagentCard>
      ) : null}
    </WorkLogBlock>
  );
}
