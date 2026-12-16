import {
  ChatAttachment,
  type ThreadId,
  OrchestratorMcpFailure,
  type OrchestratorMcpThreadImportInput,
  type ProjectId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { deletePendingAttachment } from "../../assets/AttachmentUpload.ts";
import * as PendingUploadOwners from "../../assets/PendingUploadOwners.ts";
import {
  createAttachmentId,
  resolveAttachmentPath,
  parseThreadSegmentFromAttachmentId,
  resolveAttachmentPathById,
} from "../../attachmentStore.ts";
import * as ServerConfig from "../../config.ts";
import type * as ThreadImportService from "../../orchestration-v2/ThreadImportService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { resolveWorktreesDirectory } from "../../worktreesDirectory.ts";
import * as HandoffGit from "./HandoffGit.ts";
import * as Archive from "./HandoffWorkspaceArchive.ts";

/**
 * The checkout a handed-off thread works in here: its bundle, uploaded as a
 * pending attachment, applied in a new worktree of the project. The upload is
 * spent either way; the worktree and branch are undone if the import fails.
 */
export class HandoffImport extends Context.Service<
  HandoffImport,
  {
    readonly applyArchive: (
      repoRoot: string,
      archive: NonNullable<OrchestratorMcpThreadImportInput["workspaceArchive"]>,
      owner: string,
    ) => Effect.Effect<ThreadImportService.ImportedWorkspace, OrchestratorMcpFailure>;
    readonly promote: (
      threadId: ThreadId,
      messages: OrchestratorMcpThreadImportInput["messages"],
      owner: string,
    ) => Effect.Effect<ThreadImportService.ImportedAttachments, OrchestratorMcpFailure>;
    readonly applyBundle: (input: {
      readonly projectId: ProjectId;
      readonly repoRoot: string;
      readonly handoffId: string;
      readonly uploadOwner: string;
      readonly fenced: boolean;
      readonly bundle: NonNullable<OrchestratorMcpThreadImportInput["bundle"]>;
      readonly subagentBranches?: OrchestratorMcpThreadImportInput["subagentBranches"];
    }) => Effect.Effect<ThreadImportService.ImportedWorkspace, OrchestratorMcpFailure>;
  }
>()("t3/peer/handoff/HandoffImport") {}

const decodeAttachment = Schema.decodeUnknownEffect(ChatAttachment);
const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const settings = yield* ServerSettings.ServerSettingsService;
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  const git = yield* HandoffGit.HandoffGit;
  const uploadOwners = yield* PendingUploadOwners.PendingUploadOwners;
  const archiveServices = yield* Effect.context<Archive.Dependencies>();

  const consume = Effect.fn("HandoffImport.consume")(function* <Value>(
    attachmentId: string,
    owner: string,
    use: (source: string) => Effect.Effect<Value, OrchestratorMcpFailure>,
  ) {
    if (
      parseThreadSegmentFromAttachmentId(attachmentId) !== "pending" ||
      !uploadOwners.owns(attachmentId, owner)
    ) {
      return yield* new OrchestratorMcpFailure({
        code: "invalid_request",
        message: "Only the caller that prepared a pending upload can import it.",
      });
    }
    const source = resolveAttachmentPathById({
      attachmentsDir: config.attachmentsDir,
      attachmentId,
    });
    if (!source)
      return yield* new OrchestratorMcpFailure({
        code: "invalid_request",
        message: "The pending upload is missing. Upload it again.",
      });
    yield* uploadOwners.forget(attachmentId);
    return yield* use(source).pipe(
      Effect.ensuring(
        deletePendingAttachment(attachmentId).pipe(
          Effect.provideService(ServerConfig.ServerConfig, config),
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.ignore({ log: true }),
        ),
      ),
    );
  });

  const applyArchive: HandoffImport["Service"]["applyArchive"] = (root, archive, owner) =>
    consume(archive.attachmentId, owner, (source) =>
      Archive.applyArchive(root, source, archive).pipe(
        Effect.provideContext(archiveServices),
        Effect.mapError(
          (error) =>
            new OrchestratorMcpFailure({ code: "invalid_request", message: error.message }),
        ),
      ),
    );

  const promote: HandoffImport["Service"]["promote"] = Effect.fn("HandoffImport.promote")(
    function* (threadId, messages, owner) {
      const attachments = new Map<string, ChatAttachment>();
      const paths: string[] = [];
      const undo = Effect.suspend(() =>
        Effect.forEach(
          paths,
          (file) => fileSystem.remove(file, { force: true }).pipe(Effect.ignore({ log: true })),
          { discard: true },
        ),
      );
      const invalid = () =>
        new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "The handoff attachment is invalid, too large or missing. Upload it again.",
        });
      const uploads = messages.flatMap((message) => message.attachments ?? []);
      if (
        uploads.length > 128 ||
        uploads.reduce((total, file) => total + file.sizeBytes, 0) >
          HandoffGit.MAX_HANDOFF_BUNDLE_BYTES
      )
        return yield* invalid();
      yield* Effect.forEach(
        uploads,
        ({ pendingAttachmentId, ...metadata }) =>
          consume(pendingAttachmentId, owner, (source) =>
            Effect.gen(function* () {
              const file = yield* decodeAttachment({
                ...metadata,
                id: createAttachmentId(threadId, path.extname(source)),
              }).pipe(Effect.mapError(invalid));
              const target = resolveAttachmentPath({
                attachmentsDir: config.attachmentsDir,
                attachment: file,
              });
              const stat = yield* fileSystem.stat(source).pipe(Effect.mapError(invalid));
              if (
                !target ||
                Number(stat.size) !== file.sizeBytes ||
                path.extname(target) !== path.extname(source)
              )
                return yield* invalid();
              yield* fileSystem.rename(source, target).pipe(Effect.mapError(invalid));
              paths.push(target);
              attachments.set(pendingAttachmentId, file);
            }),
          ),
        { discard: true },
      ).pipe(Effect.onError(() => undo));
      return { attachments, undo };
    },
  );

  const applyBundle: HandoffImport["Service"]["applyBundle"] = Effect.fn(
    "HandoffImport.applyBundle",
  )(function* (input) {
    if (parseThreadSegmentFromAttachmentId(input.bundle.attachmentId) !== "pending") {
      return yield* new OrchestratorMcpFailure({
        code: "invalid_request",
        message: "The bundle must be a pending upload from t3_attachment_prepare_upload.",
      });
    }
    if (!uploadOwners.owns(input.bundle.attachmentId, input.uploadOwner)) {
      return yield* new OrchestratorMcpFailure({
        code: "invalid_request",
        message: "Only the caller that prepared a pending upload can import it.",
      });
    }
    const bundlePath = resolveAttachmentPathById({
      attachmentsDir: config.attachmentsDir,
      attachmentId: input.bundle.attachmentId,
    });
    if (bundlePath === null) {
      return yield* new OrchestratorMcpFailure({
        code: "invalid_request",
        message: "The bundle upload was not found. Upload it again.",
      });
    }
    const cleanupPendingUpload = deletePendingAttachment(input.bundle.attachmentId).pipe(
      Effect.provideService(ServerConfig.ServerConfig, config),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.ignore,
      Effect.andThen(uploadOwners.forget(input.bundle.attachmentId)),
    );
    return yield* Effect.gen(function* () {
      const currentSettings = yield* settings.getSettings.pipe(
        Effect.mapError(
          () =>
            // oxlint-disable-next-line t3code/require-error-cause -- MCP wire failure with no cause field; the settings read error is not shown to the agent
            new OrchestratorMcpFailure({
              // Known pre-import failure: let the source thread fail cleanly instead of retrying forever.
              code: "invalid_request",
              message: "Could not read server settings for this project. Try moving again.",
            }),
        ),
      );
      const worktreesSetting = currentSettings.worktreesDirectory;
      const submodules = resolveProjectSettings(currentSettings, input.projectId).settings
        .worktreeSubmodules;
      const parent = resolveWorktreesDirectory(
        worktreesSetting,
        config.worktreesDir,
        path,
        yield* HostProcess.HomeDirectory,
      );
      if (parent === null) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "This environment's worktree location is not usable. Fix it in Settings → Storage.",
        });
      }
      // Thread worktree paths are stored trimmed, so the folder must not end in whitespace the branch
      // keeps. A branch like "\u00a0.\u00a0" trims to ".", which would name the parent itself.
      const trimmed = (input.bundle.branch ?? "").replace(/\//g, "-").trim();
      const name = trimmed === "" || trimmed === "." ? `handoff-${input.handoffId}` : trimmed;
      const preferred = path.join(parent, path.basename(input.repoRoot), name);
      // An earlier move of the same branch may still have its checkout there.
      const worktreePath = (yield* fileSystem
        .exists(preferred)
        .pipe(Effect.orElseSucceed(() => true)))
        ? `${preferred}-${input.handoffId.slice(0, 8)}`
        : preferred;
      const applied = yield* git
        .apply({
          repoRoot: input.repoRoot,
          worktreePath,
          handoffId: input.handoffId,
          bundlePath,
          branch: input.bundle.branch,
          tip: input.bundle.tip,
          snapshot: input.bundle.snapshot,
          submodules,
          fenced: input.fenced,
          extras: input.subagentBranches,
        })
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({
                // Git setup failures occur before the imported thread is written.
                code: "invalid_request",
                message: error.message,
              }),
          ),
        );
      return {
        worktreePath,
        branch: applied.branch,
        undo: applied.undo,
      } satisfies ThreadImportService.ImportedWorkspace;
    }).pipe(Effect.ensuring(cleanupPendingUpload));
  });

  return HandoffImport.of({ applyBundle, applyArchive, promote });
});

export const layer = Layer.effect(HandoffImport, make).pipe(
  Layer.provide(PendingUploadOwners.layer),
);
