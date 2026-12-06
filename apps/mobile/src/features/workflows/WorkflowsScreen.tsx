import { useMagpieEmbed } from "../threads/MagpieEmbedContext";
import { FONT_FAMILIES } from "../../lib/fontFamilies";
import { TextInput } from "react-native";
import * as Dialog from "../../components/ui/Dialog";
import { useEnvironmentQuery } from "../../state/query";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  defaultWorkflowListTab,
  groupWorkflowRuns,
  listedWorkflowRuns,
  workflowChip,
  workflowQuestionKinds,
  workflowRunAsksKind,
  workflowRunLists,
  workflowRunNow,
  workflowRunState,
  type WorkflowListTab,
  type WorkflowRunNode,
  type WorkflowRunTone,
} from "@t3tools/client-runtime/workflows";
import type { EnvironmentId, WorkflowRunsSnapshot } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useNavigation } from "@react-navigation/native";
import { msg, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RelativeTime } from "../../components/RelativeTime";
import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { cn } from "../../lib/cn";
import { useEnvironments } from "../../state/environments";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkflowSubjectOpener, workflowSubjectLine } from "./WorkflowSubject";

const TABS = [
  {
    value: "needs-you",
    label: msg("Needs you", { $context: "tab, workflow runs waiting on the user" }),
  },
  { value: "running", label: msg("Running", { $context: "tab, workflow runs under way" }) },
  { value: "all", label: msg("All", { $context: "tab, all workflow runs" }) },
] as const satisfies ReadonlyArray<{ readonly value: WorkflowListTab; readonly label: string }>;

const NOTHING: Record<WorkflowListTab, string> = {
  "needs-you": msg("Nothing waits on you."),
  running: msg("Nothing is running."),
  all: msg("No runs yet."),
};

export const WORKFLOW_TONE_CLASS: Record<WorkflowRunTone, string> = {
  input: "text-warning-foreground",
  failed: "text-danger-foreground",
  working: "text-primary",
  quiet: "text-foreground-muted",
  done: "text-foreground-muted",
};

// The same few colours every time for one workflow, so a list is read by its marks.
const CHIP_CLASS = [
  "bg-primary/15 text-primary",
  "bg-warning/20 text-warning-foreground",
  "bg-danger/15 text-danger-foreground",
  "bg-subtle-strong text-foreground-secondary",
  "bg-foreground/10 text-foreground",
] as const;

export function WorkflowChip(props: { readonly name: string }) {
  const chip = workflowChip(props.name);
  const [surface, text] = (CHIP_CLASS[chip.tone % CHIP_CLASS.length] ?? CHIP_CLASS[0]).split(" ");
  return (
    <View className={cn("h-5 w-6 items-center justify-center rounded-md", surface)}>
      <Text className={cn("font-t3-bold text-3xs", text)}>{chip.letters}</Text>
    </View>
  );
}

function RunRow(props: {
  readonly node: WorkflowRunNode;
  readonly onOpen: () => void;
  /** Null when the run has no subject, or one this device cannot open. */
  readonly onOpenSubject: (() => void) | null;
}) {
  const { run } = props.node;
  const m = useMessages();
  const state = workflowRunState(props.node, m);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${run.title}, ${state.word}`}
      className="gap-1 border-b border-border-subtle px-5 py-3 active:bg-subtle"
      onPress={props.onOpen}
    >
      <View className="flex-row items-center gap-2">
        <WorkflowChip name={run.workflow} />
        <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
          {run.workflow}
        </Text>
        <Text className={cn("font-t3-medium text-xs", WORKFLOW_TONE_CLASS[state.tone])}>
          {state.word}
        </Text>
      </View>
      <Text className="font-t3-medium text-base text-foreground" numberOfLines={1}>
        {run.title}
      </Text>
      {run.subject === undefined ? null : (
        <Pressable
          accessibilityRole="link"
          disabled={props.onOpenSubject === null}
          onPress={props.onOpenSubject ?? undefined}
          hitSlop={6}
          className="self-start active:opacity-60"
        >
          <Text
            className={cn(
              "text-xs",
              props.onOpenSubject === null ? "text-foreground-secondary" : "text-primary",
            )}
            numberOfLines={1}
          >
            {workflowSubjectLine(run.subject)}
          </Text>
        </Pressable>
      )}
      <View className="flex-row items-center gap-2">
        <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
          {workflowRunNow(props.node, m)}
        </Text>
        <Text className="text-xs text-foreground-muted">
          <RelativeTime timestamp={run.updatedAt} />
        </Text>
      </View>
    </Pressable>
  );
}

/** One environment's runs in the picked list. */
function EnvironmentRuns(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string | null;
  readonly snapshot: WorkflowRunsSnapshot;
  readonly tab: WorkflowListTab;
  /** The kind of question to narrow Needs you to; null for every run in it. */
  readonly kind: string | null;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const subjectOpener = useWorkflowSubjectOpener(props.environmentId);
  const [showSkipped, setShowSkipped] = useState(false);
  const { snapshot, tab } = props;
  const visible = listedWorkflowRuns(snapshot.runs, showSkipped);
  const inTab = workflowRunLists(
    groupWorkflowRuns(snapshot.workflows, visible.runs, snapshot.questions),
  )[tab];
  const kind = tab === "needs-you" ? props.kind : null;
  const listed =
    kind === null
      ? inTab
      : inTab.filter((node) => workflowRunAsksKind(snapshot.workflows, node, kind));
  return (
    <View>
      {props.label === null ? null : (
        <Text className="px-5 pb-1 pt-3 font-t3-medium text-xs text-foreground-muted">
          {props.label}
        </Text>
      )}
      {listed.length === 0 ? (
        <Text className="px-5 py-6 text-center text-sm text-foreground-muted">
          {kind === null ? m(NOTHING[tab]) : gt("No questions of this kind wait on you.")}
        </Text>
      ) : (
        listed.map((node) => (
          <RunRow
            key={node.run.runId}
            node={node}
            onOpenSubject={node.run.subject === undefined ? null : subjectOpener(node.run.subject)}
            onOpen={() =>
              navigation.navigate("WorkflowRun", {
                environmentId: props.environmentId,
                runId: node.run.runId,
              })
            }
          />
        ))
      )}
      {tab === "all" && visible.skipped > 0 ? (
        <Pressable
          accessibilityRole="button"
          className="items-center px-5 py-4"
          onPress={() => setShowSkipped(!showSkipped)}
        >
          <Text className="text-xs text-foreground-muted">
            {showSkipped
              ? gt("Hide skipped")
              : gt("Show {count} skipped", { count: visible.skipped })}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const TAB_ORDER: ReadonlyArray<WorkflowListTab> = ["needs-you", "running", "all"];

/** What waits on a person in each environment, as the kinds of question are counted from. */
const needsYouSources = (snapshots: ReadonlyArray<WorkflowRunsSnapshot>) =>
  snapshots.map((snapshot) => ({
    workflows: snapshot.workflows,
    nodes: workflowRunLists(
      groupWorkflowRuns(
        snapshot.workflows,
        listedWorkflowRuns(snapshot.runs, false).runs,
        snapshot.questions,
      ),
    )["needs-you"],
  }));

/** The Workflows tab: what waits on you first, in every environment this device is connected to. */
export function WorkflowsScreen() {
  const { environments, isReady } = useEnvironments();
  const [definitions, setDefinitions] = useState(false);
  const [definitionsDirty, setDefinitionsDirty] = useState(false);
  const [definitionEnvironment, setDefinitionEnvironment] = useState<EnvironmentId | null>(null);
  const [tab, setTab] = useState<WorkflowListTab | null>(null);
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const m = useMessages();
  const live = useAtomValue(
    serverEnvironment.workflowsLiveAcross(
      JSON.stringify(environments.map((environment) => environment.environmentId)),
    ),
  );
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  if (isReady && environments.length === 0) {
    return (
      <EmptyState
        variant="plain"
        title={gt("No environment connected")}
        detail={gt("Connect an environment to see its workflow runs.")}
      />
    );
  }
  const sections = environments.map((environment) => {
    const result = live.find((entry) => entry.environmentId === environment.environmentId)?.result;
    return {
      environment,
      snapshot: result === undefined ? null : Option.getOrNull(AsyncResult.value(result)),
      error: result?._tag === "Failure" ? formatEnvironmentQueryError(result.cause, m) : null,
    };
  });
  const withRuns = sections.flatMap(({ environment, snapshot }) =>
    snapshot !== null && snapshot.runs.length > 0 ? [{ environment, snapshot }] : [],
  );
  const settled = sections.every(({ snapshot, error }) => snapshot !== null || error !== null);
  // Open on the most pressing list any environment has.
  const opening =
    TAB_ORDER.find((candidate) =>
      withRuns.some(
        ({ snapshot }) =>
          defaultWorkflowListTab(
            groupWorkflowRuns(snapshot.workflows, snapshot.runs, snapshot.questions),
          ) === candidate,
      ),
    ) ?? "all";
  const shown = tab ?? opening;
  // The pick stays when its last question is answered: the rest must not appear in its place.
  const kind =
    shown === "needs-you" && AsyncResult.isSuccess(preferences)
      ? (preferences.value.workflowQuestionKind ?? null)
      : null;
  const kinds =
    shown === "needs-you"
      ? workflowQuestionKinds(needsYouSources(withRuns.map(({ snapshot }) => snapshot)), kind)
      : [];
  const pickKind = (next: string | undefined) => {
    // Held here, so answering the kind's last question does not move the list on.
    setTab("needs-you");
    void savePreferences({ workflowQuestionKind: next });
  };
  const leaveDefinition = (action: () => void) => {
    if (definitionsDirty)
      Dialog.confirm({
        title: gt("Discard unsaved changes?"),
        confirmText: gt("Discard"),
        destructive: true,
        onConfirm: () => {
          setDefinitionsDirty(false);
          action();
        },
      });
    else action();
  };
  if (definitions)
    return (
      <View style={{ flex: 1 }}>
        <Pressable
          onPress={() => leaveDefinition(() => setDefinitions(false))}
          style={{ padding: 16 }}
        >
          <Text>{gt("Back to runs")}</Text>
        </Pressable>
        <ScrollView
          horizontal
          style={{ maxHeight: 48 }}
          contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}
        >
          {environments.map((environment) => (
            <Pressable
              key={environment.environmentId}
              onPress={() => {
                if (
                  environment.environmentId !==
                  (definitionEnvironment ?? environments[0]?.environmentId)
                )
                  leaveDefinition(() => setDefinitionEnvironment(environment.environmentId));
              }}
            >
              <Text>{environment.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
        {environments[0] ? (
          <MobileWorkflowDefinitions
            key={definitionEnvironment ?? environments[0].environmentId}
            environmentId={definitionEnvironment ?? environments[0].environmentId}
            onDirtyChange={setDefinitionsDirty}
          />
        ) : null}
      </View>
    );
  return (
    <ScreenScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: insets.bottom + 96 }}
    >
      <Pressable
        accessibilityRole="button"
        onPress={() => setDefinitions(true)}
        style={{ padding: 16 }}
      >
        <Text>{gt("Workflow Definitions")}</Text>
      </Pressable>
      {sections.flatMap(({ environment, snapshot, error }) =>
        snapshot === null && error !== null
          ? [
              <Text
                key={`error:${environment.environmentId}`}
                className="px-5 py-3 text-sm text-danger-foreground"
              >
                {environments.length > 1 ? `${environment.label}: ${error}` : error}
              </Text>,
            ]
          : [],
      )}
      {withRuns.length === 0 ? (
        settled ? (
          <EmptyState
            variant="plain"
            title={gt("No workflow runs yet")}
            detail={gt(
              "A workflow ties agents, code, schedules and questions to you into one run that survives restarts. Open Definitions to create or edit one.",
            )}
          />
        ) : null
      ) : (
        <>
          <View className="px-5 pb-2 pt-3">
            <SegmentedControl
              options={TABS.map((option) => ({ ...option, label: m(option.label) }))}
              selected={shown}
              onSelect={setTab}
              role="tab"
            />
          </View>
          {kinds.length === 0 ? null : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerClassName="gap-2 px-5 pb-2"
            >
              <Chip
                label={gt("All kinds", { $context: "filter, every kind of workflow question" })}
                selected={kind === null}
                onPress={() => pickKind(undefined)}
              />
              {kinds.map((candidate) => (
                <Chip
                  key={candidate.kind}
                  label={`${
                    candidate.label ??
                    gt("Other", { $context: "workflow questions that have no kind" })
                  } ${candidate.count}`}
                  selected={kind === candidate.kind}
                  onPress={() => pickKind(candidate.kind)}
                />
              ))}
            </ScrollView>
          )}
          {withRuns.map(({ environment, snapshot }) => (
            <EnvironmentRuns
              key={environment.environmentId}
              environmentId={environment.environmentId}
              label={environments.length > 1 ? environment.label : null}
              snapshot={snapshot}
              tab={shown}
              kind={kind}
            />
          ))}
        </>
      )}
    </ScreenScrollView>
  );
}

export function workflowDefinitionName(value: string): string | null {
  const name = value.trim();
  if (!name || name === "." || name === ".." || /[\\/\u0000-\u001f]/.test(name)) return null;
  return /\.(ts|mts|js|mjs)$/.test(name) ? name : `${name}.ts`;
}

export function MobileWorkflowDefinitions(props: {
  readonly environmentId: EnvironmentId;
  readonly onDirtyChange?: (dirty: boolean) => void;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    serverEnvironment.workflowDefinition({ environmentId: props.environmentId, input: {} }),
  );
  const embed = useMagpieEmbed();
  const permission = useAtomValue(
    serverEnvironment.saveWorkflowDefinition.permissionAtom(props.environmentId),
  );
  const canSave =
    permission && embed.permissions?.readOnly !== true && embed.permissions?.actions !== false;
  const save = useAtomCommand(serverEnvironment.saveWorkflowDefinition, {
    label: "workflow definition save",
    reportFailure: false,
  });
  const [selected, setSelected] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [source, setSource] = useState("");
  const [baseline, setBaseline] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<readonly { readonly message: string }[]>([]);
  const [saveEcho, setSaveEcho] = useState<{ previous: string; submitted: string } | null>(null);
  const file = query.data?.files.find((candidate) => candidate.name === selected);
  const dirty = source !== baseline || (selected === null && name.length > 0);
  const first = query.data?.single ? query.data.files[0] : undefined;
  if (first && selected === null && !name && !source) {
    setSelected(first.name);
    setName(first.name);
    setSource(first.source);
    setBaseline(first.source);
  }
  const stale =
    file !== undefined &&
    file.source !== baseline &&
    !(saveEcho && file.source === saveEcho.previous && baseline === saveEcho.submitted);
  const open = (next: string | null) => {
    const apply = () => {
      const found = query.data?.files.find((candidate) => candidate.name === next);
      setSelected(next);
      setName(next ?? "");
      setSource(found?.source ?? "");
      setBaseline(found?.source ?? "");
      setProblems(found?.problems ?? []);
      setError(null);
      setSaveEcho(null);
      props.onDirtyChange?.(false);
    };
    if (dirty)
      Dialog.confirm({
        title: gt("Discard unsaved changes?"),
        confirmText: gt("Discard"),
        destructive: true,
        onConfirm: apply,
      });
    else apply();
  };
  const write = async () => {
    const target = workflowDefinitionName(name);
    if (!target || !canSave || saving || !query.data) return;
    if (selected === null && query.data.files.some((candidate) => candidate.name === target)) {
      setError(gt("A definition with this name already exists."));
      return;
    }
    setSaving(true);
    setError(null);
    const submitted = source;
    const result = await save({
      environmentId: props.environmentId,
      input: { name: target, source: submitted },
    });
    setSaving(false);
    if (result._tag === "Failure") {
      setError(String(squashAtomCommandFailure(result)));
      return;
    }
    setProblems(result.value.problems);
    if (result.value.changed) {
      setSaveEcho({ previous: file?.source ?? "", submitted });
      setBaseline(submitted);
      setSelected(target);
      props.onDirtyChange?.(false);
    }
  };
  return (
    <View style={{ flex: 1, padding: 16, gap: 12 }}>
      <ScrollView horizontal style={{ maxHeight: 48 }} contentContainerStyle={{ gap: 16 }}>
        {(query.data?.files ?? []).map((candidate) => (
          <Pressable disabled={saving} key={candidate.name} onPress={() => open(candidate.name)}>
            <Text style={{ fontWeight: selected === candidate.name ? "600" : "400" }}>
              {candidate.name}
            </Text>
          </Pressable>
        ))}
        {!query.data?.single && canSave ? (
          <Pressable disabled={saving} onPress={() => open(null)}>
            <Text>{gt("New definition")}</Text>
          </Pressable>
        ) : null}
      </ScrollView>
      {query.error ? <Text accessibilityRole="alert">{query.error}</Text> : null}
      {!query.data ? (
        <Text>{gt("Loading definitions...")}</Text>
      ) : (
        <>
          <TextInput
            accessibilityLabel={gt("Definition filename")}
            value={name}
            onChangeText={(value) => {
              setName(value);
              props.onDirtyChange?.(source !== baseline || (selected === null && value.length > 0));
            }}
            editable={canSave && !saving && selected === null}
            placeholder="workflow.ts"
            autoCapitalize="none"
            className="text-foreground border border-border"
            style={{ padding: 10, borderRadius: 8 }}
          />
          {stale ? (
            <Text accessibilityRole="alert">
              {gt(
                "This definition changed on the server. Reload it or confirm replacing the current version.",
              )}
            </Text>
          ) : null}
          {stale ? (
            <Pressable
              onPress={() => {
                if (file) {
                  setSource(file.source);
                  setBaseline(file.source);
                  props.onDirtyChange?.(selected === null && name.length > 0);
                }
              }}
            >
              <Text>{gt("Reload server version")}</Text>
            </Pressable>
          ) : null}
          <TextInput
            accessibilityLabel={gt("Workflow definition source")}
            value={source}
            onChangeText={(value) => {
              setSource(value);
              props.onDirtyChange?.(value !== baseline || (selected === null && name.length > 0));
            }}
            editable={canSave && !saving}
            multiline
            autoCapitalize="none"
            autoCorrect={false}
            textAlignVertical="top"
            className="text-foreground border border-border bg-input"
            style={{
              flex: 1,
              minHeight: 220,
              fontFamily: FONT_FAMILIES.monospace,
              fontSize: 13,
              lineHeight: 20,
              padding: 12,
              borderRadius: 8,
            }}
          />
          {error ? (
            <Text accessibilityRole="alert" className="text-danger-foreground">
              {error}
            </Text>
          ) : null}
          {[
            ...new Set(
              [...(query.data.problems ?? []), ...problems].map((problem) => problem.message),
            ),
          ].map((message) => (
            <Text
              key={message}
              className="text-danger-foreground"
              style={{ fontSize: 12, lineHeight: 16 }}
            >
              {message}
            </Text>
          ))}
          <Pressable
            accessibilityRole="button"
            disabled={!canSave || saving || !workflowDefinitionName(name) || !dirty}
            onPress={() =>
              stale
                ? Dialog.confirm({
                    title: gt("Replace the server version?"),
                    message: gt("Your changes will overwrite the current definition."),
                    confirmText: gt("Replace"),
                    destructive: true,
                    onConfirm: () => void write(),
                  })
                : void write()
            }
            style={{ opacity: !canSave || saving || !dirty ? 0.4 : 1, padding: 12 }}
          >
            <Text>{saving ? gt("Saving...") : gt("Save definition")}</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}
