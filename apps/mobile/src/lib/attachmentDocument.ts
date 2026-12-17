import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { Atom, AsyncResult } from "effect/reactivity";
import { msg, useMessages } from "gt-react-native";
import { m } from "../i18n/messages";
import { filePreviewDelimiter, parseDelimitedPreview } from "@t3tools/shared/delimitedPreview";
import type { AssetResource, EnvironmentId } from "@t3tools/contracts";
import { readFilePreviewResponse } from "@t3tools/client-runtime/file-preview";
import { filePreviewKind, FILE_TEXT_PREVIEW_MAX_BYTES } from "@t3tools/shared/filePreview";
import { fetch } from "expo/fetch";
import { File } from "expo-file-system";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useState } from "react";

import type { FileBackedComposerAttachment } from "./composerImages";
import { localAttachmentPreviewAtom, localAttachmentPreviewState } from "./localAttachmentPreview";
import { refreshAssetUrl, useFreshAssetUrl } from "../state/assets";
import {
  getMagpieSessionTransport,
  requireMagpieSessionTransport,
} from "../connection/magpieSession";
import { useEnvironmentSessionId } from "../state/session";
import { attachmentDocumentPresentation } from "./attachmentDocumentPresentation";
import { useDelayedStatus } from "./useDelayedStatus";

const isLocalUri = (uri: string) => /^(file|content):/.test(uri);

/** Signed asset URLs live for an hour; treat anything older than this as worth re-minting. */
const STALE_URL_MS = 5 * 60_000;
const RENDER_RETRY_DELAYS = [500, 1500] as const;

interface AttachmentTextKey {
  readonly uri: string;
  /** When a remote `uri` was signed; null for local files. */
  readonly authorizedAt: number | null;
  readonly environmentId: EnvironmentId | null;
  readonly resource: AssetResource;
  readonly sizeBytes: number;
  readonly revision: number;
  readonly staticHtml?: boolean;
  readonly publishedHtml?: boolean;
}

async function readAttachmentText(key: AttachmentTextKey, signal: AbortSignal) {
  // Reauthorize before source reads; the opening URL may have expired.
  let target = key.uri;
  if (
    !isLocalUri(target) &&
    (key.authorizedAt === null || Date.now() - key.authorizedAt > STALE_URL_MS)
  ) {
    const refreshed =
      key.environmentId === null
        ? null
        : await refreshAssetUrl(key.environmentId, key.resource, signal).catch(() => null);
    if (!refreshed) throw new Error(m(msg("Reconnect to this environment and try again.")));
    target = refreshed;
  }
  if (isLocalUri(target)) {
    return readFilePreviewResponse(
      { ok: true, body: new File(target).readableStream() },
      signal,
      key.publishedHtml ? "html-render" : undefined,
    );
  }
  if (key.staticHtml) {
    const transport = requireMagpieSessionTransport();
    if (
      !key.environmentId ||
      transport.usesNativeAssetTransport(target, key.environmentId) ||
      !new URL(target).pathname.includes("/api/assets/")
    ) {
      throw new Error(m(msg("The attachment is unavailable.")));
    }
  }
  const response = await fetch(target, {
    signal,
    ...(key.staticHtml ? { credentials: "omit" as const, redirect: "error" as const } : {}),
    headers: {
      ...(key.sizeBytes > 0 && !key.publishedHtml
        ? { Range: `bytes=0-${FILE_TEXT_PREVIEW_MAX_BYTES}` }
        : {}),
      ...(key.revision > 0 ? { "Cache-Control": "no-cache" } : {}),
    },
  });
  return readFilePreviewResponse(response, signal, key.publishedHtml ? "html-render" : undefined);
}

class AttachmentTextReadError extends Schema.TaggedError<AttachmentTextReadError>()(
  "AttachmentTextReadError",
  {
    message: Schema.String,
    cause: Schema.Defect(),
  },
) {}

// Plain-object keys compare structurally (Effect `Equal`/`Hash`). Unmounting the
// last reader interrupts the read, which aborts the fetch.
export const attachmentTextAtom = Atom.family((key: AttachmentTextKey) =>
  Atom.make(
    Effect.tryPromise({
      try: (signal) => readAttachmentText(key, signal),
      catch: (cause) =>
        new AttachmentTextReadError({
          message: errorDisplayMessage(cause, m) ?? m(msg("Could not read this file.")),
          cause,
        }),
    }),
  ).pipe(Atom.withLabel("attachment-text")),
);

export const noAttachmentText = Atom.make(
  AsyncResult.initial<{ text: string; truncated: boolean }, AttachmentTextReadError>(),
).pipe(Atom.withLabel("attachment-text:none"));

/** Captured bytes never resolve against the workspace. */
export function useAttachmentDocument(input: {
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly attachmentId: string;
  readonly environmentId: EnvironmentId | null;
  readonly attachment: FileBackedComposerAttachment | null;
  readonly skipRemotePreview?: boolean;
  readonly staticHtml?: boolean;
  readonly htmlRender?: boolean;
}) {
  const resolve = useMessages();
  const richKind = filePreviewKind(input);
  const kind =
    richKind === "epub" && !input.attachment && input.environmentId
      ? "epub"
      : filePreviewKind(input, { richDocuments: false });
  const delimiter = filePreviewDelimiter(input);
  const resource = {
    _tag: "attachment" as const,
    attachmentId: input.attachmentId,
    fileName: input.name,
    mimeType: input.mimeType,
    disposition: "inline" as const,
  };
  const environmentId = input.attachment ? null : input.environmentId;
  const [rendered, setRendered] = useState(true);
  const [revision, setRevision] = useState(0);
  const attachment = input.attachment;
  const localPreviewAtom = localAttachmentPreviewAtom(attachment);
  const localPreview = localAttachmentPreviewState(useAtomValue(localPreviewAtom));
  const refreshLocalPreview = useAtomRefresh(localPreviewAtom);
  const staticHtml = kind === "html" && input.staticHtml === true;
  const publishedHtml =
    staticHtml &&
    input.htmlRender === true &&
    !attachment &&
    !!environmentId &&
    input.attachmentId.endsWith("-html");
  const sessionId = useEnvironmentSessionId(publishedHtml ? environmentId : null);
  const host = publishedHtml ? getMagpieSessionTransport()?.getHostState() : null;
  const renderScope = publishedHtml
    ? JSON.stringify([host?.hostId, host?.generation, environmentId, sessionId, input.attachmentId])
    : null;
  const readKey = `${renderScope}:${revision}`;
  const [loaded, setLoaded] = useState<{
    key: string;
    uri: string;
    content: Awaited<ReturnType<typeof readAttachmentText>>;
  } | null>(null);
  const retained = loaded?.key === readKey ? loaded : null;
  if (loaded && !retained) setLoaded(null);
  const remote = useFreshAssetUrl(
    environmentId,
    attachment || input.skipRemotePreview || retained ? null : resource,
    revision,
    renderScope,
  );
  const remoteUrl = AsyncResult.isSuccess(remote) && !remote.waiting ? remote.value : null;
  const uri = attachment ? localPreview.uri : (retained?.uri ?? remoteUrl?.url ?? null);
  const needsText =
    kind === "text" || kind === "markdown" || (kind === "html" && (!rendered || staticHtml));
  const text = useAtomValue(
    uri && needsText && !retained
      ? attachmentTextAtom({
          uri,
          authorizedAt: remoteUrl?.authorizedAt ?? null,
          environmentId,
          resource,
          sizeBytes: input.sizeBytes,
          revision,
          staticHtml,
          publishedHtml,
        })
      : noAttachmentText,
  );
  const content = retained?.content ?? (AsyncResult.isSuccess(text) ? text.value : null);
  if (publishedHtml && !retained && uri && content && !content.truncated) {
    setLoaded({ key: readKey, uri, content });
  }
  const contentError = AsyncResult.isFailure(text)
    ? (Option.getOrNull(AsyncResult.error(text))?.message ??
      resolve(msg("Could not read this file.")))
    : null;
  const table =
    content && delimiter
      ? parseDelimitedPreview(content.text, delimiter, { inputComplete: !content.truncated })
      : null;
  const presentation = attachmentDocumentPresentation({
    kind,
    hasTable: table !== null,
    hasEnvironment: input.environmentId !== null,
    rendered,
  });
  const error = attachment
    ? localPreview.error &&
      (localPreview.error.message || resolve(msg("The local file is unavailable.")))
    : !retained && AsyncResult.isFailure(remote) && !remote.waiting
      ? (Option.getOrNull(AsyncResult.error(remote))?.message ??
        resolve(msg("The attachment is unavailable.")))
      : null;
  const retryDelay =
    publishedHtml && (error || contentError) ? RENDER_RETRY_DELAYS[revision] : undefined;
  const retryDue = useDelayedStatus(readKey, retryDelay === undefined ? null : true, retryDelay);
  if (retryDue && retryDelay !== undefined) setRevision(revision + 1);
  return {
    kind,
    ...presentation,
    publishedHtml,
    uri,
    /** Native viewers resolve their own fresh URL from this instead of reusing `uri`. */
    resource,
    content,
    table,
    error:
      retryDelay !== undefined
        ? null
        : staticHtml && (error || contentError)
          ? resolve(msg("The attachment is unavailable."))
          : (error ?? contentError),
    needsText,
    rendered,
    setRendered,
    revision,
    retry: () => {
      setRevision((value) => value + 1);
      if (attachment) refreshLocalPreview();
    },
  };
}
