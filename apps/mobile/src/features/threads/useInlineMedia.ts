import {
  AuthFilesystemReadScope,
  SOURCE_CONTROL_MEDIA_ASSET,
  sessionGrantsScope,
  type AssetResource,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useEffect, useLayoutEffect, useState } from "react";
import { subscribeAppActive } from "../../lib/appState";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  assetEnvironment,
  mediaReadScope,
  useAssetUrlState,
  type AssetUrlState,
} from "../../state/assets";
import { useEnvironmentQuery } from "../../state/query";
import { environmentSession, usePreparedConnection } from "../../state/session";
import { useMagpieEmbed } from "./MagpieEmbedContext";

type Preview = Extract<AssetUrlState, { _tag: "Success" }>;

// Only local paths bridge row recycling. The native cache owns the bytes and checks each remount.
const localPreviews = new Map<
  string,
  { preview: Preview; savedAt: number; revision: string | null | undefined }
>();
const MAX_PREVIEWS = 64;
const PREVIEW_TTL = 5 * 60_000;

function localPreview(key: string, revision: string | null | undefined) {
  const entry = localPreviews.get(key);
  if (!entry || entry.revision !== revision) return null;
  const age = Date.now() - entry.savedAt;
  return age >= 0 && age < PREVIEW_TTL ? entry.preview : null;
}

export function useInlineMediaScope(
  environmentId: EnvironmentId | null,
  resource: AssetResource | null,
) {
  const embed = useMagpieEmbed(environmentId);
  const connection = usePreparedConnection(environmentId);
  const session = useEnvironmentQuery(
    environmentId === null ? null : environmentSession.sessionStateAtom(environmentId),
  );
  const prepared = connection._tag === "Some" ? connection.value : null;
  const target = prepared?.target;
  const native = target?._tag === "PrimaryConnectionTarget" ? target.nativeSession : null;
  const denied =
    (native != null &&
      (native.hostId !== embed.hostId || native.generation !== embed.generation)) ||
    session.error !== null ||
    (session.data !== null && !sessionGrantsScope(session.data, mediaReadScope(resource)));
  const endpoint = embed.hostId
    ? [embed.hostId, embed.generation, embed.permissions]
    : prepared?.httpBaseUrl;
  const scope =
    !denied && environmentId && session.data?.sessionId && endpoint
      ? JSON.stringify([environmentId, session.data.sessionId, endpoint])
      : null;
  return { scope, denied, pending: session.data === null };
}

export function useInlineMedia(
  environmentId: EnvironmentId | null,
  resource: AssetResource | null,
  revision?: string | null,
) {
  const { scope, denied, pending } = useInlineMediaScope(environmentId, resource);
  const resolved = useAssetUrlState(environmentId, denied || pending ? null : resource, revision);
  const asset: AssetUrlState =
    denied && resource
      ? {
          _tag: "Failure",
          reason:
            mediaReadScope(resource) === AuthFilesystemReadScope ? "missing-file-access" : "failed",
        }
      : resolved;
  const key =
    scope && resource && resource._tag !== SOURCE_CONTROL_MEDIA_ASSET
      ? JSON.stringify([scope, resource])
      : null;
  const transient =
    asset._tag === "Loading" || (asset._tag === "Failure" && asset.reason === "disconnected");
  const [shown, setShown] = useState<{ key: string; preview: Preview } | null>(null);
  const previous =
    key && transient ? (shown?.key === key ? shown.preview : localPreview(key, revision)) : null;
  const preview = asset._tag === "Success" ? asset : previous;
  if (key && preview) {
    if (
      shown?.key !== key ||
      shown.preview.url !== preview.url ||
      shown.preview.fileRevision !== preview.fileRevision
    )
      setShown({ key, preview });
  } else if (shown) setShown(null);

  // An evicted path can be re-created under exactly the same URI by the in-flight lookup.
  const discardPreview =
    key && previous
      ? () => {
          if (localPreviews.get(key)?.preview.url === previous.url) localPreviews.delete(key);
          setShown((current) => (current?.preview === previous ? null : current));
        }
      : undefined;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publish committed local previews to remounted feed rows
  useLayoutEffect(() => {
    if (!key || transient) return;
    localPreviews.delete(key);
    if (asset._tag !== "Success" || !asset.url.startsWith("file:///") || /[?#]/.test(asset.url))
      return;
    localPreviews.set(key, {
      preview: {
        _tag: "Success",
        url: asset.url,
        expiresAt: asset.expiresAt,
        fileRevision: asset.fileRevision,
        imageDimensions: asset.imageDimensions,
      },
      savedAt: Date.now(),
      revision,
    });
    if (localPreviews.size > MAX_PREVIEWS) localPreviews.delete(localPreviews.keys().next().value!);
  }, [asset, key, revision, transient]);

  const expiresAt =
    asset._tag === "Success" && asset.expiresAt !== Number.MAX_SAFE_INTEGER
      ? asset.expiresAt
      : null;
  const retryViewedImage =
    scope !== null &&
    resource?._tag === "media-file" &&
    !!resource.viewedItemId &&
    asset._tag === "Failure" &&
    asset.reason === "failed";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- suspended apps can miss the shared URL refresh timer
  useEffect(() => {
    if (!environmentId || !resource) return;
    if (retryViewedImage) {
      return subscribeAppActive(() => {
        const atom = assetEnvironment.createUrl({ environmentId, input: { resource } });
        if (!appAtomRegistry.get(atom).waiting) appAtomRegistry.refresh(atom);
      });
    }
    if (expiresAt === null) return;
    const renew = () => {
      if (expiresAt > Date.now()) return;
      const atom = assetEnvironment.createUrl({ environmentId, input: { resource } });
      const current = appAtomRegistry.get(atom);
      if (current._tag === "Success" && !current.waiting && current.value.expiresAt === expiresAt)
        appAtomRegistry.refresh(atom);
    };
    renew();
    return subscribeAppActive(renew);
  }, [environmentId, resource, expiresAt, retryViewedImage]);

  return { asset, preview, scope, denied, discardPreview };
}
