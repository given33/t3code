import {
  getCachedMedia,
  getMagpieSessionTransport,
  localizeMagpieAssetUrl,
} from "../connection/magpieSession";
import { assetImageCacheKey, assetImageSource, cachedImageOriginal } from "../lib/assetImageSource";
import { mediaMimeType } from "@t3tools/shared/mediaPreview";
import type { FileTransferProgress } from "../native/magpieBridge";
import { useAtomMount, useAtomSubscribe, useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { resolveFilesystemReadAccess } from "@t3tools/client-runtime/state/filesystem";
import {
  assetUrlStateFromResult,
  blockedAssetUrlState,
  createAssetEnvironmentAtoms,
  createProjectFaviconUrlAtomFamily,
  EMPTY_ASSET_URL_ATOM,
  makeRevisionedAssetUrlFamily,
} from "@t3tools/client-runtime/state/assets";
import { executeAtomQuery, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { msg, useMessages } from "gt-react-native";
import { m } from "../i18n/messages";
import {
  AssetAttachmentNotFoundError,
  AuthFilesystemReadScope,
  AuthOrchestrationReadScope,
  sessionGrantsScope,
  type AssetResource,
  type EnvironmentId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Atom, AsyncResult } from "effect/reactivity";

import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { projectFaviconDatabaseCache } from "../lib/projectFaviconDatabaseCache";
import { type AssetUrlState, deriveAssetUrlState } from "./asset-url-state";
import { appAtomRegistry } from "./atom-registry";
import { environmentProjectCloneListAtom } from "./projectClones";
import { environmentSession, usePreparedConnection } from "./session";
import { useEnvironmentPresentation } from "./presentation";
import { useEnvironmentQuery } from "./query";
import { useAtomQueryRunner } from "./use-atom-query-runner";

export type { AssetUrlFailureReason, AssetUrlState } from "./asset-url-state";
const isAttachmentNotFoundError = Schema.is(AssetAttachmentNotFoundError);
class NativeAssetDownloadError extends Schema.TaggedError<NativeAssetDownloadError>()(
  "NativeAssetDownloadError",
  {},
) {}
function currentSession(environmentId: EnvironmentId) {
  const session = appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId));
  return AsyncResult.isSuccess(session) && session.value.authenticated ? session.value : null;
}

export function mediaReadScope(resource: AssetResource | null) {
  return resource?._tag === "media-file" ||
    resource?._tag === "workspace-file" ||
    resource?._tag === "draft-workspace-file"
    ? AuthFilesystemReadScope
    : AuthOrchestrationReadScope;
}

export function nativeMediaKey(
  environmentId: EnvironmentId,
  resource: AssetResource,
  fileRevision?: string,
  session = currentSession(environmentId),
) {
  if (resource._tag === "attachment" && resource.renderIntent) return undefined;
  if (!getMagpieSessionTransport()?.nativeSessionForEnvironment(environmentId)) return undefined;
  if (!session?.sessionId || !sessionGrantsScope(session, mediaReadScope(resource)))
    return undefined;
  const identity = assetImageCacheKey(environmentId, resource, fileRevision);
  if (!identity) return undefined;
  const key = JSON.stringify([session.sessionId, identity]);
  const maxKeyBytes = 4096;
  return key.length * 3 <= maxKeyBytes || new TextEncoder().encode(key).length <= maxKeyBytes
    ? key
    : undefined;
}

export function immutableMediaKey(
  environmentId: EnvironmentId,
  resource: AssetResource,
  session = currentSession(environmentId),
) {
  return resource._tag === "attachment" || resource._tag === "tool-output-image"
    ? nativeMediaKey(environmentId, resource, undefined, session)
    : undefined;
}
function nativeMediaLookup(
  environmentId: EnvironmentId,
  resource: AssetResource,
  session = currentSession(environmentId),
) {
  const cacheKey = immutableMediaKey(environmentId, resource, session);
  if (!cacheKey) return null;
  const host = getMagpieSessionTransport()?.nativeSessionForEnvironment(environmentId)?.state;
  return host
    ? { environmentId, cacheKey, hostId: host.hostId, generation: host.generation }
    : null;
}
const cachedMediaAtom = Atom.family((key: NonNullable<ReturnType<typeof nativeMediaLookup>>) =>
  Atom.make(
    Effect.tryPromise({
      try: () => getCachedMedia(key.cacheKey, key.environmentId),
      catch: () => new NativeAssetDownloadError({}),
    }),
  ).pipe(Atom.setIdleTTL(30_000)),
);
const noCachedMediaAtom = Atom.make(AsyncResult.success<string | null>(null));
const localAssetUrlAtom = Atom.family(
  (key: {
    readonly url: string;
    readonly environmentId: EnvironmentId;
    readonly generation: number;
    readonly hostId: string;
    readonly cacheKey: string | undefined;
    readonly immutable: boolean;
  }) =>
    Atom.make((get) =>
      Effect.tryPromise({
        try: (signal) =>
          localizeMagpieAssetUrl(
            key.url,
            signal,
            undefined,
            undefined,
            key.cacheKey,
            key.environmentId,
          ),
        catch: () => new NativeAssetDownloadError({}),
      }).pipe(
        Effect.tap((uri) =>
          Effect.sync(() => {
            if (key.immutable && key.cacheKey && uri.startsWith("file://")) {
              get.refresh(
                cachedMediaAtom({
                  environmentId: key.environmentId,
                  cacheKey: key.cacheKey,
                  generation: key.generation,
                  hostId: key.hostId,
                }),
              );
            }
          }),
        ),
      ),
    ),
);
const noLocalAssetUrlAtom = Atom.make(AsyncResult.initial<string, NativeAssetDownloadError>());
function useNativeAssetState(
  state: AssetUrlState,
  environmentId: EnvironmentId | null,
  cacheKey?: string,
  immutable = false,
): AssetUrlState {
  const transport = getMagpieSessionTransport();
  const host = environmentId ? transport?.nativeSessionForEnvironment(environmentId)?.state : null;
  const local = state._tag === "Success" && state.url.startsWith("file://");
  const result = useAtomValue(
    transport && environmentId && state._tag === "Success" && !local
      ? localAssetUrlAtom({
          url: state.url,
          environmentId,
          generation: host?.generation ?? transport.getHostState().generation,
          hostId: host?.hostId ?? transport.getHostState().hostId,
          cacheKey,
          immutable,
        })
      : noLocalAssetUrlAtom,
  );
  if (!transport || state._tag !== "Success" || local) return state;
  if (AsyncResult.isSuccess(result)) return { ...state, url: result.value };
  return AsyncResult.isFailure(result)
    ? { _tag: "Failure", reason: "failed" }
    : { _tag: "Loading" };
}

export const assetEnvironment = createAssetEnvironmentAtoms(connectionAtomRuntime);

export const projectFaviconUrlAtom = createProjectFaviconUrlAtomFamily({
  imageCache: projectFaviconDatabaseCache,
  createUrl: assetEnvironment.createUrl,
  preparedConnection: environmentSession.preparedConnectionValueAtom,
  projectClones: environmentProjectCloneListAtom,
});

const revisionedAssetUrl = makeRevisionedAssetUrlFamily(assetEnvironment.createUrl);

/**
 * Pass `revision` for a host file whose bytes can change under the same path; each new
 * revision re-mints the URL so the image reloads.
 */
export function useAssetUrlState(
  environmentId: EnvironmentId | null,
  resource: AssetResource | null,
  revision?: string | null,
): AssetUrlState {
  const fileAccessSession = useEnvironmentQuery(
    environmentId === null ? null : environmentSession.sessionStateAtom(environmentId),
  );
  const messages = useMessages();
  const fileEnvironment = useEnvironmentPresentation(environmentId);
  const fileAccess = resolveFilesystemReadAccess(
    {
      isCatalogReady: fileEnvironment.isReady,
      connection: fileEnvironment.presentation?.connection ?? null,
      session: fileAccessSession.data,
      sessionError: fileAccessSession.error,
    },
    messages,
  );
  const blocked = blockedAssetUrlState(resource, fileAccess);
  const preparedConnection = usePreparedConnection(environmentId);
  const connectionPhase = fileEnvironment.presentation?.connection.phase ?? "available";
  const lookup =
    environmentId && resource
      ? nativeMediaLookup(environmentId, resource, fileAccessSession.data)
      : null;
  const cached = useAtomValue(lookup ? cachedMediaAtom(lookup) : noCachedMediaAtom);
  const checkingCache = lookup !== null && AsyncResult.isInitial(cached);
  const cachedUri = AsyncResult.isSuccess(cached) ? cached.value : null;
  const result = useAtomValue(
    checkingCache || cachedUri || blocked !== null || environmentId === null || resource === null
      ? EMPTY_ASSET_URL_ATOM
      : revision === undefined
        ? assetEnvironment.createUrl({ environmentId, input: { resource } })
        : revisionedAssetUrl({ environmentId, input: { resource }, revision }),
  );
  const shared =
    blocked ??
    assetUrlStateFromResult(
      result,
      preparedConnection._tag === "Some" ? preparedConnection.value.httpBaseUrl : null,
    );
  const localized = useNativeAssetState(
    cachedUri
      ? { _tag: "Success", url: cachedUri, expiresAt: Number.MAX_SAFE_INTEGER }
      : checkingCache
        ? { _tag: "Loading" }
        : deriveAssetUrlState({
            connectionPhase,
            shared: shared._tag === "Failure" && result.waiting ? { _tag: "Loading" } : shared,
          }),
    environmentId,
    environmentId && resource && shared._tag === "Success"
      ? resource._tag === "attachment" || resource._tag === "tool-output-image"
        ? lookup?.cacheKey
        : nativeMediaKey(environmentId, resource, shared.fileRevision, fileAccessSession.data)
      : undefined,
    lookup !== null,
  );
  if (
    localized._tag === "Failure" &&
    localized.reason === "failed" &&
    AsyncResult.isFailure(result) &&
    isAttachmentNotFoundError(squashAtomCommandFailure(result))
  ) {
    return { _tag: "Failure", reason: "missing-attachment" };
  }
  return localized;
}

export function useAssetUrl(
  environmentId: EnvironmentId | null,
  resource: AssetResource | null,
): string | null {
  const state = useAssetUrlState(environmentId, resource);
  return state._tag === "Success" ? state.url : null;
}

/** Explicit playback and sharing must reauthorize files that may have been replaced on disk. */
export function useRefreshAssetUrl(
  environmentId: EnvironmentId | null,
  resource: AssetResource | null,
): () => Promise<string | null> {
  const refresh = useRefreshAssetUrlSuccess(environmentId, resource);
  return async () => (await refresh())?.url ?? null;
}

/** {@link useRefreshAssetUrl} that also returns the server's file revision. */
export function useRefreshAssetUrlSuccess(
  environmentId: EnvironmentId | null,
  resource: AssetResource | null,
) {
  const connection = usePreparedConnection(environmentId);
  const httpBaseUrl = connection._tag === "Some" ? connection.value.httpBaseUrl : null;
  const createUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    refresh: true,
    reportFailure: false,
  });
  return async () => {
    if (environmentId === null || resource === null) return null;
    const lookup = nativeMediaLookup(environmentId, resource);
    if (lookup) appAtomRegistry.refresh(cachedMediaAtom(lookup));
    if (httpBaseUrl === null) return null;
    const state = assetUrlStateFromResult(
      await createUrl({ environmentId, input: { resource } }),
      httpBaseUrl,
    );
    return state._tag === "Success" ? state : null;
  };
}

export function captureAssetRequest(environmentId: EnvironmentId, resource: AssetResource) {
  const session = currentSession(environmentId);
  const permission = mediaReadScope(resource);
  const granted = session && sessionGrantsScope(session, permission);
  const host = getMagpieSessionTransport()?.nativeSessionForEnvironment(environmentId)?.state;
  const readConnection = () =>
    appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId));
  const connection = readConnection();
  const current = () => {
    const active = getMagpieSessionTransport();
    const live = active?.nativeSessionForEnvironment(environmentId)?.state;
    const viewer = currentSession(environmentId);
    return (
      viewer?.sessionId === session?.sessionId &&
      (viewer && sessionGrantsScope(viewer, permission)) === granted &&
      readConnection() === connection &&
      live?.hostId === host?.hostId &&
      live?.generation === host?.generation &&
      (!active || active.isActive())
    );
  };
  return { connection, current };
}

/**
 * {@link useRefreshAssetUrl} for async tasks that resolve several resources at once. Resolves
 * null without a connection and rejects with the server's error when it refuses the URL.
 */
export async function refreshAssetUrl(
  environmentId: EnvironmentId,
  resource: AssetResource,
  signal?: AbortSignal,
  suggestedFilename?: string,
  onProgress?: (progress: FileTransferProgress) => void,
  reload = false,
): Promise<string | null> {
  const { connection, current } = captureAssetRequest(environmentId, resource);
  const cacheKey = reload ? undefined : immutableMediaKey(environmentId, resource);
  if (cacheKey) {
    const uri = await getCachedMedia(cacheKey, environmentId).catch(() => null);
    signal?.throwIfAborted();
    if (!current()) return null;
    if (uri) return uri;
  }
  if (connection._tag === "None") return null;
  const atom = assetEnvironment.createUrl({ environmentId, input: { resource } });
  const result = await executeAtomQuery(appAtomRegistry, atom, {
    label: atom.label?.[0] ?? "asset url",
    refresh: true,
    reportFailure: false,
    ...(signal ? { signal } : {}),
  });
  if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  if (!current()) return null;
  const state = assetUrlStateFromResult(result, connection.value.httpBaseUrl);
  if (state._tag !== "Success") return null;
  const uri = await localizeMagpieAssetUrl(
    state.url,
    signal,
    suggestedFilename,
    onProgress,
    reload
      ? undefined
      : resource._tag === "attachment" || resource._tag === "tool-output-image"
        ? cacheKey
        : nativeMediaKey(environmentId, resource, state.fileRevision),
    environmentId,
  );
  signal?.throwIfAborted();
  if (!current()) return null;
  if (reload || !suggestedFilename || uri.startsWith("file:")) return uri;
  const imagePath = "path" in resource && resource.path ? resource.path : suggestedFilename;
  if (
    resource._tag !== "tool-output-image" &&
    !(resource._tag === "attachment" && resource.mimeType?.startsWith("image/")) &&
    !mediaMimeType(imagePath)?.startsWith("image/")
  )
    return uri;
  const { cacheKey: imageKey } = assetImageSource(environmentId, resource, uri, state.fileRevision);
  if (!imageKey || state.expiresAt <= Date.now()) return uri;
  const original = await cachedImageOriginal(imageKey);
  signal?.throwIfAborted();
  if (
    !current() ||
    assetImageSource(environmentId, resource, uri, state.fileRevision).cacheKey !== imageKey
  )
    return null;
  return original ?? uri;
}

export interface AuthorizedAssetUrl {
  readonly url: string;
  readonly authorizedAt: number;
}

interface FreshAssetUrlKey {
  readonly environmentId: EnvironmentId | null;
  readonly resource: AssetResource;
  /** A reconnect changes the base URL, and any URL minted against the old one is unusable. */
  readonly httpBaseUrl: string | null;
  /** Bumped by Retry so a file replaced on disk is reauthorized. */
  readonly revision: number;
  readonly renderScope: string | null;
}

class AssetUrlUnavailableError extends Schema.TaggedError<AssetUrlUnavailableError>()(
  "AssetUrlUnavailableError",
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

// Plain-object keys compare structurally (Effect `Equal`/`Hash`).
const freshAssetUrlFamily = Atom.family((key: FreshAssetUrlKey) =>
  Atom.make(
    Effect.tryPromise({
      try: async (signal) =>
        key.environmentId === null
          ? null
          : await refreshAssetUrl(
              key.environmentId,
              key.resource,
              signal,
              undefined,
              undefined,
              key.renderScope !== null && key.revision > 0,
            ).catch(() => null),
      catch: (cause) =>
        new AssetUrlUnavailableError({
          message: errorDisplayMessage(cause, m) ?? m(msg("The attachment is unavailable.")),
          cause,
        }),
    }).pipe(
      Effect.flatMap((url) =>
        url
          ? Effect.map(Clock.currentTimeMillis, (authorizedAt): AuthorizedAssetUrl => ({
              url,
              authorizedAt,
            }))
          : Effect.fail(
              new AssetUrlUnavailableError({
                message: m(msg("Reconnect to this environment and try again.")),
              }),
            ),
      ),
    ),
  ).pipe(Atom.withLabel("fresh-asset-url")),
);

const noFreshAssetUrl = Atom.make(
  AsyncResult.initial<AuthorizedAssetUrl, AssetUrlUnavailableError>(),
).pipe(Atom.withLabel("fresh-asset-url:none"));
const noSessionGeneration = Atom.make(0);

/**
 * A signed URL minted when the reader mounts, not a cached one: cached links can
 * expire while the client is suspended.
 */
export function useFreshAssetUrl(
  environmentId: EnvironmentId | null,
  resource: AssetResource | null,
  revision: number,
  renderScope: string | null = null,
): AsyncResult.AsyncResult<AuthorizedAssetUrl, Error> {
  const connection = usePreparedConnection(environmentId);
  const httpBaseUrl = connection._tag === "Some" ? connection.value.httpBaseUrl : null;
  const atom =
    resource === null
      ? noFreshAssetUrl
      : freshAssetUrlFamily({ environmentId, resource, httpBaseUrl, revision, renderScope });
  // Minting fails at once while the environment is unreachable; mint again once a new session is
  // up instead of keeping the error until Retry.
  const sessionGeneration =
    environmentId === null
      ? noSessionGeneration
      : environmentCatalog.sessionGenerationAtom(environmentId);
  // A listener alone does not compute the atom, so nothing would follow the connection.
  useAtomMount(sessionGeneration);
  useAtomSubscribe(sessionGeneration, () => {
    if (!resource) return;
    const result = appAtomRegistry.get(atom);
    if (AsyncResult.isFailure(result) || (renderScope !== null && AsyncResult.isInitial(result))) {
      appAtomRegistry.refresh(atom);
    }
  });
  return useAtomValue(atom);
}
