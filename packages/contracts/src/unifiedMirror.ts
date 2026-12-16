import * as Schema from "effect/Schema";

import {
  EnvironmentId,
  IsoDateTime,
  MessageId,
  NonNegativeInt,
  ProjectId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
  TurnItemId,
} from "./baseSchemas.ts";

export const ResumableExecutionCommandStatus = Schema.Literals([
  "idle",
  "completed",
  "stopped_at_safe_boundary",
  "unknown",
]);
export type ResumableExecutionCommandStatus = typeof ResumableExecutionCommandStatus.Type;

export const ResumableExecutionStep = Schema.Struct({
  title: Schema.String,
  status: Schema.Literals(["completed", "in_progress", "pending", "failed", "stopped"]),
});
export type ResumableExecutionStep = typeof ResumableExecutionStep.Type;

export const ResumablePendingRequest = Schema.Struct({
  id: TrimmedNonEmptyString,
  kind: Schema.Literals(["approval", "user_input"]),
  summary: Schema.String,
  createdAt: IsoDateTime,
});
export type ResumablePendingRequest = typeof ResumablePendingRequest.Type;

export const ResumableExecutionState = Schema.Struct({
  completedSteps: Schema.Array(ResumableExecutionStep),
  modifiedFiles: Schema.Array(Schema.String),
  activeCommandStatus: ResumableExecutionCommandStatus,
  activeCommandSummary: Schema.NullOr(Schema.String),
  pendingApprovals: Schema.Array(ResumablePendingRequest),
  pendingUserInputs: Schema.Array(ResumablePendingRequest),
  nextStep: Schema.NullOr(Schema.String),
  workspaceSyncRevision: Schema.NullOr(Schema.String),
  capturedAt: IsoDateTime,
});
export type ResumableExecutionState = typeof ResumableExecutionState.Type;

export const UnifiedMirrorProjectRecord = Schema.Struct({
  id: ProjectId,
  title: Schema.String,
  workspaceRoot: Schema.String,
});
export type UnifiedMirrorProjectRecord = typeof UnifiedMirrorProjectRecord.Type;

export const UnifiedMirrorAttachmentRecord = Schema.Struct({
  id: Schema.String,
  type: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
  sizeBytes: NonNegativeInt,
});
export type UnifiedMirrorAttachmentRecord = typeof UnifiedMirrorAttachmentRecord.Type;

export const UnifiedMirrorMessageRecord = Schema.Struct({
  id: MessageId,
  runId: Schema.NullOr(RunId),
  role: Schema.Literals(["user", "assistant", "system"]),
  text: Schema.String,
  streaming: Schema.Boolean,
  attachments: Schema.Array(UnifiedMirrorAttachmentRecord),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type UnifiedMirrorMessageRecord = typeof UnifiedMirrorMessageRecord.Type;

export const UnifiedMirrorTurnItemRecord = Schema.Struct({
  id: TurnItemId,
  runId: Schema.NullOr(RunId),
  parentItemId: Schema.NullOr(TurnItemId),
  ordinal: NonNegativeInt,
  type: Schema.String,
  status: Schema.String,
  title: Schema.NullOr(Schema.String),
  toolName: Schema.optionalKey(Schema.NullOr(Schema.String)),
  input: Schema.optionalKey(Schema.String),
  output: Schema.optionalKey(Schema.String),
  truncated: Schema.optionalKey(Schema.Boolean),
  exitCode: Schema.optionalKey(Schema.Int),
  fileName: Schema.optionalKey(Schema.String),
  additions: Schema.optionalKey(NonNegativeInt),
  deletions: Schema.optionalKey(NonNegativeInt),
  files: Schema.optionalKey(Schema.Array(Schema.String)),
  steps: Schema.optionalKey(Schema.Array(ResumableExecutionStep)),
  requestId: Schema.optionalKey(Schema.String),
  messageId: Schema.optionalKey(MessageId),
  startedAt: Schema.NullOr(IsoDateTime),
  completedAt: Schema.NullOr(IsoDateTime),
  updatedAt: IsoDateTime,
});
export type UnifiedMirrorTurnItemRecord = typeof UnifiedMirrorTurnItemRecord.Type;

export const UnifiedMirrorHandoffHop = Schema.Struct({
  handoffId: Schema.String,
  fromEnvironmentId: EnvironmentId,
  fromLabel: Schema.optionalKey(Schema.String),
  fromThreadId: Schema.optionalKey(ThreadId),
  toEnvironmentId: EnvironmentId,
  toLabel: Schema.optionalKey(Schema.String),
  toThreadId: Schema.optionalKey(ThreadId),
  threadId: ThreadId,
  transferredAt: IsoDateTime,
});
export type UnifiedMirrorHandoffHop = typeof UnifiedMirrorHandoffHop.Type;

export const UnifiedMirrorCatalogEntry = Schema.Struct({
  canonicalThreadId: TrimmedNonEmptyString,
  sourceEnvironmentId: EnvironmentId,
  sourceEnvironmentLabel: Schema.String,
  sourceThreadId: ThreadId,
  ownerEnvironmentId: EnvironmentId,
  ownershipEpoch: NonNegativeInt,
  project: UnifiedMirrorProjectRecord,
  title: Schema.String,
  status: Schema.String,
  branch: Schema.NullOr(Schema.String),
  worktreePath: Schema.NullOr(Schema.String),
  sourceSequence: NonNegativeInt,
  archivedAt: Schema.NullOr(IsoDateTime),
  deletedAt: Schema.NullOr(IsoDateTime),
  updatedAt: IsoDateTime,
  mirroredAt: IsoDateTime,
});
export type UnifiedMirrorCatalogEntry = typeof UnifiedMirrorCatalogEntry.Type;

export const UnifiedMirrorThreadRecord = Schema.Struct({
  ...UnifiedMirrorCatalogEntry.fields,
  messages: Schema.Array(UnifiedMirrorMessageRecord),
  turnItems: Schema.Array(UnifiedMirrorTurnItemRecord),
  pendingApprovals: Schema.Array(ResumablePendingRequest),
  executionState: ResumableExecutionState,
  handoffHistory: Schema.Array(UnifiedMirrorHandoffHop),
});
export type UnifiedMirrorThreadRecord = typeof UnifiedMirrorThreadRecord.Type;

export const PEER_LINK_MIRROR_PUSH_ROUTE = "/api/links/mirror/push";
export const PEER_LINK_MIRROR_CATALOG_ROUTE = "/api/links/mirror/catalog";
export const PEER_LINK_MIRROR_THREAD_ROUTE = "/api/links/mirror/thread";

export const PeerMirrorPushInput = Schema.Struct({
  records: Schema.Array(UnifiedMirrorThreadRecord).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(16),
  ),
});
export type PeerMirrorPushInput = typeof PeerMirrorPushInput.Type;
export const PeerMirrorPushResult = Schema.Struct({
  accepted: Schema.Array(
    Schema.Struct({ sourceThreadId: ThreadId, acceptedSequence: NonNegativeInt }),
  ),
});
export type PeerMirrorPushResult = typeof PeerMirrorPushResult.Type;
export const PeerMirrorCatalogResult = Schema.Struct({
  threads: Schema.Array(UnifiedMirrorCatalogEntry),
});
export type PeerMirrorCatalogResult = typeof PeerMirrorCatalogResult.Type;
export const PeerMirrorThreadInput = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
});
export type PeerMirrorThreadInput = typeof PeerMirrorThreadInput.Type;
export const PeerMirrorThreadResult = Schema.Struct({
  thread: Schema.NullOr(UnifiedMirrorThreadRecord),
});
export type PeerMirrorThreadResult = typeof PeerMirrorThreadResult.Type;
