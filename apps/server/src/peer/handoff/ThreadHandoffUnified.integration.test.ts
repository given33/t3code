import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  PlanId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  TurnItemId,
  threadMoveMessageId,
  type OrchestrationV2ThreadProjection,
  type Project,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as SqlClient from "effect/sql/SqlClient";
import * as AssetSigner from "../../assets/AssetSigner.ts";
import { createAttachmentId, resolveAttachmentPath } from "../../attachmentStore.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerHttp from "../../http.ts";
import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import * as CommandReceiptStore from "../../orchestration-v2/CommandReceiptStore.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as EventStore from "../../orchestration-v2/EventStore.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadImportService from "../../orchestration-v2/ThreadImportService.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import {
  makeCapturingCodexAdapter,
  type CapturedTurn,
} from "../../orchestration-v2/testkit/CapturingCodexAdapter.ts";
import * as ProviderReplayHarness from "../../orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as OrchestrationEventStore from "../../persistence/OrchestrationEventStore.ts";
import * as RepositoryIdentityResolver from "../../project/RepositoryIdentityResolver.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import * as PeerForwarding from "../PeerForwarding.ts";
import * as PeerLinks from "../PeerLinks.ts";
import { descriptorOf, layerLinkingEnvironment, linkTo, servePeer } from "../PeerLinks.testkit.ts";
import * as HandoffTest from "./ThreadHandoff.testkit.ts";
import * as LinkMirrorHttp from "../mirror/linkMirrorHttp.ts";
import { projection as history, command } from "../mirror/UnifiedMirror.testkit.ts";
import * as UnifiedMirrorService from "../mirror/UnifiedMirrorService.ts";
import * as UnifiedMirrorStore from "../mirror/UnifiedMirrorStore.ts";
import * as HandoffGit from "./HandoffGit.ts";
import * as HandoffImport from "./HandoffImport.ts";
import * as ThreadHandoff from "./ThreadHandoff.ts";

const services = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  FetchHttpClient.layer,
  VcsProcess.layer.pipe(Layer.provide(NodeServices.layer)),
);
const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
const original = ThreadId.make("thread:unified");
const projectId = ProjectId.make("project:app");
const makeNode = Effect.fn("HandoffTest.node")(function* (
  label: string,
  cwd: string,
  hold: boolean,
  onStart: Effect.Effect<void> = Effect.void,
  confirmStop = true,
) {
  const descriptor = descriptorOf(`env-${label}`, label, { linkUnifiedMirror: true });
  const captured = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
  const first = yield* Ref.make(hold);
  const interrupted = yield* Deferred.make<void>();
  const stopReply = yield* Deferred.make<void>();
  const adapter = makeCapturingCodexAdapter(captured, {
    modelSelection,
    response: `${label} done`,
    holdTurn: Ref.getAndSet(first, false).pipe(
      Effect.flatMap((pause) =>
        pause ? Deferred.await(interrupted).pipe(Effect.andThen(Effect.interrupt)) : Effect.void,
      ),
    ),
  });
  const registry = ProviderAdapterRegistry.layerSingle({
    ...adapter,
    openSession: (input) =>
      Effect.gen(function* () {
        const session = yield* adapter.openSession(input);
        const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
        return {
          ...session,
          events: Stream.merge(session.events, Stream.fromQueue(events)),
          startTurn: (turn) => onStart.pipe(Effect.andThen(session.startTurn(turn))),
          interruptTurn: ({ providerThread, providerTurnId }) =>
            Effect.gen(function* () {
              yield* Deferred.succeed(interrupted, undefined);
              if (!confirmStop) yield* Deferred.await(stopReply);
              yield* Queue.offer(events, {
                type: "turn.terminal",
                driver: adapter.driver,
                providerThreadId: providerThread.id,
                providerTurnId,
                runOrdinal: 1,
                status: "interrupted",
                failure: null,
                threadDisposition: "reusable",
              });
            }),
        };
      }),
  });
  const linking = yield* Layer.build(layerLinkingEnvironment(descriptor));
  const databaseLayer = Layer.succeed(
    SqlClient.SqlClient,
    Context.get(linking, SqlClient.SqlClient),
  );
  const base = ServerConfig.layerTest(process.cwd(), { prefix: `handoff-${label}-` }).pipe(
    Layer.provideMerge(Layer.merge(Layer.succeedContext(linking), services)),
  );
  const project: Project = {
    id: projectId,
    title: "app",
    workspaceRoot: cwd,
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-10-01T00:00:00Z",
    updatedAt: "2026-10-01T00:00:00Z",
    deletedAt: null,
  };
  const shared = Layer.mergeAll(
    EventStore.layer,
    ProjectionStore.layer,
    ProjectStore.layer,
    CommandReceiptStore.layer,
    OrchestrationEventStore.layer,
    UnifiedMirrorStore.layer,
    HandoffGit.layer,
    RepositoryIdentityResolver.layer,
    DocumentText.layer,
    AssetSigner.layer,
    HandoffTest.layerSingleProject(project),
    ProviderReplayHarness.layerWithRegistry(
      {
        name: label,
        runtimePolicyOverride: {
          cwd,
          approvalPolicy: "never",
          sandboxPolicy: { type: "readOnly", access: { type: "fullAccess" }, networkAccess: false },
        },
      },
      registry,
      { databaseLayer },
    ),
  ).pipe(Layer.provideMerge(ServerSecretStore.layer), Layer.provideMerge(base));
  const context = yield* Layer.build(
    Layer.mergeAll(ThreadHandoff.layer, ThreadImportService.layer).pipe(
      Layer.provideMerge(PeerForwarding.layer),
      Layer.provideMerge(ThreadManagement.layer),
      Layer.provideMerge(Layer.merge(EventSink.layer, UnifiedMirrorService.layer)),
      Layer.provideMerge(shared),
      Layer.fresh,
    ),
  );
  const store = Context.get(context, ProjectStore.ProjectStoreV2);
  const events = Context.get(context, OrchestrationEventStore.OrchestrationEventStore);
  yield* store.apply(
    yield* events.appendProjectEvent({
      eventId: EventId.make(`project:${label}`),
      type: "project.created",
      aggregateKind: "project",
      aggregateId: projectId,
      occurredAt: project.createdAt,
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      payload: {
        projectId,
        title: project.title,
        workspaceRoot: cwd,
        scripts: [],
        defaultModelSelection: null,
        createdAt: project.createdAt,
        updatedAt: project.createdAt,
      },
    }),
  );
  const tools = Layer.mergeAll(
    McpHttpServer.layerOrchestratorToolkit,
    McpHttpServer.layerProjectRegistration,
    McpHttpServer.layerAttachmentToolkit,
  ).pipe(
    Layer.provide(HandoffImport.layer),
    Layer.provide(HandoffTest.layerUnrelatedTools),
    Layer.provide(Layer.succeedContext(context)),
  );
  const server = yield* Layer.build(Layer.fresh(NodeHttpServer.layerTest));
  yield* Effect.addFinalizer(() => Deferred.succeed(stopReply, undefined));
  const peer = yield* servePeer(
    descriptor,
    tools,
    Layer.merge(ServerHttp.layerAttachmentUploadRoute, LinkMirrorHttp.layer).pipe(
      Layer.provide(
        HttpRouter.middleware(
          (handler) =>
            handler.pipe(
              Effect.provideService(
                ServerConfig.ServerConfig,
                Context.get(context, ServerConfig.ServerConfig),
              ),
            ),
          { global: true },
        ),
      ),
    ),
  ).pipe(Effect.provideContext(context), Effect.provideContext(server));
  const orchestrator = Context.get(context, Orchestrator.OrchestratorV2);
  const until = (id: ThreadId, done: (value: OrchestrationV2ThreadProjection) => boolean) =>
    orchestrator.streamStoredEvents.pipe(
      Stream.filter((stored) => stored.event.threadId === id),
      Stream.mapEffect(() => orchestrator.getThreadProjection(id)),
      Stream.filter(done),
      Stream.runHead,
      Effect.flatMap(Effect.fromOption),
      Effect.timeout("15 seconds"),
    );
  return {
    peer,
    cwd,
    captured,
    interrupted,
    orchestrator,
    until,
    environmentId: descriptor.environmentId,
    links: Context.get(context, PeerLinks.PeerLinks),
    handoff: Context.get(context, ThreadHandoff.ThreadHandoff),
    mirror: Context.get(context, UnifiedMirrorService.UnifiedMirrorService),
    store: Context.get(context, UnifiedMirrorStore.UnifiedMirrorStore),
    sink: Context.get(context, EventSink.EventSinkV2),
    attachmentsDir: Context.get(context, ServerConfig.ServerConfig).attachmentsDir,
  };
});

const git = Effect.fn("HandoffTest.git")(function* (cwd: string, ...args: string[]) {
  yield* (yield* VcsProcess.VcsProcess).run({
    operation: "handoff-test",
    command: "git",
    cwd,
    args: ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
  });
});
const send = (threadId: ThreadId, tag: string) =>
  ({
    type: "message.dispatch",
    createdBy: "user",
    creationSource: "web",
    commandId: CommandId.make(`send:${tag}`),
    threadId,
    messageId: MessageId.make(`msg:${tag}`),
    text: tag,
    attachments: [],
    dispatchMode: { type: "start_immediately" },
  }) as const;
const pair = Effect.fn("HandoffTest.pair")(function* (withGit: boolean, confirmStop = true) {
  const path = yield* Path.Path;
  const files = yield* FileSystem.FileSystem;
  const root = yield* files.makeTempDirectoryScoped();
  const localRoot = path.join(root, "local");
  const cloudRoot = path.join(root, "cloud");
  yield* files.makeDirectory(localRoot);
  yield* files.writeFileString(path.join(localRoot, "app.ts"), "initial");
  if (withGit) {
    yield* git(localRoot, "init", "-q", "--initial-branch=main");
    yield* git(localRoot, "add", ".");
    yield* git(localRoot, "commit", "-qm", "initial");
    const origin = path.join(root, "origin.git");
    yield* git(root, "clone", "--bare", localRoot, origin);
    yield* git(localRoot, "remote", "add", "origin", origin);
    yield* git(root, "clone", origin, cloudRoot);
    yield* git(localRoot, "checkout", "-qb", "local-work");
  } else yield* files.makeDirectory(cloudRoot);
  const local = yield* makeNode("Local", localRoot, withGit, Effect.void, confirmStop);
  const observed = yield* Ref.make<string[]>([]);
  const cloud = yield* makeNode(
    "Cloud",
    cloudRoot,
    false,
    local.orchestrator.getThreadProjection(original).pipe(
      Effect.flatMap(({ thread, runs }) =>
        Ref.update(observed, (states) => [
          ...states,
          `${thread.handoff?.state}/${runs.at(-1)?.status}`,
        ]),
      ),
      Effect.orDie,
    ),
  );
  yield* linkTo(local.links, cloud.peer, "full-access");
  yield* linkTo(cloud.links, local.peer, "full-access");
  yield* local.orchestrator.dispatch({
    type: "thread.create",
    createdBy: "user",
    creationSource: "web",
    commandId: CommandId.make("create"),
    threadId: original,
    projectId,
    title: "Handoff",
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: localRoot,
  });
  yield* files.writeFileString(path.join(localRoot, "app.ts"), "uncommitted local");
  return { local, cloud, files, observed };
});

it.live(
  "Local stops before Cloud starts, carries context and files, and returns with one canonical identity",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { local, cloud, files, observed } = yield* pair(true);
        const path = yield* Path.Path;
        yield* files.makeDirectory(local.attachmentsDir, { recursive: true });
        const bytes = Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          "base64",
        );
        const image = {
          id: createAttachmentId(original, "png")!,
          type: "image",
          name: "pixel.png",
          mimeType: "image/png",
          sizeBytes: bytes.length,
        } as const;
        const file = {
          id: createAttachmentId(original, "txt")!,
          type: "file",
          name: "notes.txt",
          mimeType: "text/plain",
          sizeBytes: 5,
        } as const;
        yield* files.writeFile(
          resolveAttachmentPath({ attachmentsDir: local.attachmentsDir, attachment: image })!,
          bytes,
        );
        yield* files.writeFileString(
          resolveAttachmentPath({ attachmentsDir: local.attachmentsDir, attachment: file })!,
          "notes",
        );
        yield* local.orchestrator.dispatch({
          ...send(original, "original question"),
          attachments: [image, file],
        });
        const current = yield* local.until(
          original,
          (value) =>
            value.runs.some((run) => run.status === "running") &&
            value.providerTurns.some((turn) => turn.status === "running"),
        );
        const now = yield* DateTime.now;
        const run = current.runs[0]!;
        const todo = {
          ...command,
          id: TurnItemId.make("todo"),
          ordinal: 6,
          type: "todo_list",
          planId: PlanId.make("plan"),
          steps: [
            { id: "edit", text: "Edit app", status: "completed" },
            { id: "check", text: "Verify", status: "pending" },
          ],
        } as const;
        yield* local.sink.write({
          events: [
            ...[...history.turnItems, todo].map((item) => ({
              id: EventId.make(`item:${item.id}`),
              type: "turn-item.updated" as const,
              threadId: original,
              occurredAt: now,
              payload: {
                ...item,
                threadId: original,
                runId: run.id,
                nodeId: run.rootNodeId,
                ordinal: item.ordinal + 100,
                updatedAt: now,
                ...(item.type === "command_execution"
                  ? { status: "running" as const, completedAt: null }
                  : {}),
              },
            })),
            ...history.runtimeRequests.map((payload) => ({
              id: EventId.make(`request:${payload.id}`),
              type: "runtime-request.updated" as const,
              threadId: original,
              occurredAt: now,
              payload,
            })),
          ],
        });
        const start = { threadId: original, environmentId: cloud.environmentId, projectId };
        expect((yield* Effect.flip(local.handoff.start(start))).reason).toBe("refused");
        const moved = yield* local.handoff.start({ ...start, stopActiveRun: true });
        if (moved.state !== "departed") return yield* Effect.die("move did not land");
        const there = yield* cloud.until(
          moved.threadId,
          (value) => value.runs.at(-1)?.status === "completed",
        );
        expect(yield* Deferred.isDone(local.interrupted)).toBe(true);
        expect(yield* Ref.get(observed)).toEqual(["departed/interrupted"]);
        yield* Effect.flip(local.orchestrator.dispatch(send(original, "refused")));
        const canonicalThreadId = `${local.environmentId}/${encodeURIComponent(original)}`;
        expect(there.thread).toMatchObject({
          canonicalThreadId,
          ownershipEpoch: 1,
          handoffHistory: [
            {
              fromLabel: "Local",
              toLabel: "Cloud",
              fromThreadId: original,
              toThreadId: moved.threadId,
            },
          ],
          resumableExecutionState: {
            activeCommandStatus: "stopped_at_safe_boundary",
            modifiedFiles: ["src/main.ts"],
            pendingApprovals: [{ summary: "Allow tests?" }],
            pendingUserInputs: [{ summary: "Which branch?" }],
            nextStep: "Allow tests?",
            workspaceSyncRevision: expect.any(String),
          },
        });
        expect(there.thread.resumableExecutionState?.completedSteps).toContainEqual({
          title: "Edit app",
          status: "completed",
        });
        expect(
          there.turnItems.some(
            (item) => item.type === "system_notice" && item.importedItem?.toolName === "review",
          ),
        ).toBe(true);
        expect(
          there.messages.find((message) => message.id === threadMoveMessageId(moved.threadId))
            ?.text,
        ).toContain("Allow tests?");
        const imported = there.messages.find((message) => message.text === "original question")!;
        expect(imported.attachments).toHaveLength(2);
        expect(
          there.turnItems.find(
            (item) => item.type === "user_message" && item.messageId === imported.id,
          ),
        ).toMatchObject({ attachments: imported.attachments });
        for (const attachment of imported.attachments)
          expect(
            Buffer.from(
              yield* files.readFile(
                resolveAttachmentPath({ attachmentsDir: cloud.attachmentsDir, attachment })!,
              ),
            ),
          ).toEqual(attachment.type === "image" ? bytes : Buffer.from("notes"));
        const checkout = there.thread.worktreePath!;
        expect(yield* files.readFileString(path.join(checkout, "app.ts"))).toBe(
          "uncommitted local",
        );
        yield* local.mirror.flushOutbox(cloud.environmentId);
        yield* cloud.mirror.flushOutbox(local.environmentId);
        for (const node of [local, cloud])
          expect(yield* node.store.getMirroredByCanonicalId(canonicalThreadId)).toMatchObject({
            ownershipEpoch: 1,
            ownerEnvironmentId: cloud.environmentId,
            handoffHistory: there.thread.handoffHistory,
          });
        expect(
          (yield* cloud.orchestrator.getThreadProjection(moved.threadId)).thread.ownershipEpoch,
        ).toBe(1);
        expect(yield* Ref.get(cloud.captured)).toHaveLength(1);
        yield* git(checkout, "checkout", "-qb", "cloud-work");
        yield* files.writeFileString(path.join(checkout, "app.ts"), "uncommitted cloud");
        const returned = yield* cloud.handoff.start({
          threadId: moved.threadId,
          environmentId: local.environmentId,
          projectId,
        });
        if (returned.state !== "departed") return yield* Effect.die("return did not land");
        const back = yield* local.until(
          returned.threadId,
          (value) => value.runs.at(-1)?.status === "completed",
        );
        expect(back.thread).toMatchObject({
          canonicalThreadId,
          ownershipEpoch: 2,
          handoffHistory: [
            there.thread.handoffHistory![0],
            { fromLabel: "Cloud", toLabel: "Local", toThreadId: returned.threadId },
          ],
        });
        expect(yield* files.readFileString(path.join(back.thread.worktreePath!, "app.ts"))).toBe(
          "uncommitted cloud",
        );
        yield* Effect.flip(cloud.orchestrator.dispatch(send(moved.threadId, "cannot write")));
      }),
    ).pipe(Effect.provide(services)),
);

it.live(
  "keeps the source fenced until the stop times out and never imports an unconfirmed turn",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { local, cloud } = yield* pair(true, false);
        yield* local.orchestrator.dispatch(send(original, "hold"));
        yield* local.until(original, (value) =>
          value.providerTurns.some((turn) => turn.status === "running"),
        );
        const move = yield* local.handoff
          .start({
            threadId: original,
            environmentId: cloud.environmentId,
            projectId,
            stopActiveRun: true,
          })
          .pipe(Effect.flip, Effect.forkChild);
        yield* Deferred.await(local.interrupted).pipe(Effect.timeout("10 seconds"));
        yield* Effect.flip(local.orchestrator.dispatch(send(original, "during stop")));
        expect((yield* Fiber.join(move)).message).toContain("stopped safely");
        expect(
          (yield* local.orchestrator.getThreadProjection(original)).thread.handoff?.state,
        ).toBe("failed");
        expect((yield* cloud.orchestrator.getShellSnapshot()).threads).toHaveLength(0);
        expect(yield* Ref.get(cloud.captured)).toHaveLength(0);
      }),
    ).pipe(Effect.provide(services)),
);

it.live("non-Git rejection releases the source and a retry restores an isolated directory", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { local, cloud, files } = yield* pair(false);
      const path = yield* Path.Path;
      const start = { threadId: original, environmentId: cloud.environmentId, projectId };
      yield* Effect.flip(local.handoff.start({ ...start, projectId: ProjectId.make("missing") }));
      expect((yield* local.orchestrator.getThreadProjection(original)).thread.handoff?.state).toBe(
        "failed",
      );
      expect(yield* files.readDirectory(cloud.cwd)).toEqual([]);
      expect(yield* files.readDirectory(cloud.attachmentsDir)).toEqual([]);
      yield* local.orchestrator.dispatch(send(original, "can still write"));
      yield* local.until(original, (value) => value.runs.at(-1)?.status === "completed");
      const moved = yield* local.handoff.start(start);
      if (moved.state !== "departed") return yield* Effect.die("workspace not moved");
      const { thread } = yield* cloud.until(
        moved.threadId,
        (value) => value.runs.at(-1)?.status === "completed",
      );
      expect(path.dirname(thread.worktreePath!)).toBe(cloud.cwd);
      expect(yield* files.readFileString(path.join(thread.worktreePath!, "app.ts"))).toBe(
        "uncommitted local",
      );
      yield* Effect.flip(local.orchestrator.dispatch(send(original, "moved")));
    }),
  ).pipe(Effect.provide(services)),
);
