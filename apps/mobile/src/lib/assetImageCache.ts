import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import {
  SOURCE_CONTROL_MEDIA_ASSET,
  type AssetResource,
  type EnvironmentId,
} from "@t3tools/contracts";
import type { ImageSource } from "expo-image";

/**
 * Signed URLs change on each mint and reconnect, so a URL-keyed cache misses every time.
 * Content that cannot change caches under its identity, and host files under the revision the
 * server read. Anything else stays keyed by URL.
 */
export function assetImageCacheKey(
  environmentId: EnvironmentId,
  resource: AssetResource,
  fileRevision?: string,
): string | undefined {
  switch (resource._tag) {
    case "attachment":
      return `t3-attachment:${JSON.stringify([environmentId, resource.attachmentId])}`;
    case "tool-output-image":
      return `t3-tool-output:${JSON.stringify([environmentId, resource.threadId, resource.itemId, resource.index])}`;
    case SOURCE_CONTROL_MEDIA_ASSET: {
      const media = sourceControlClients.mediaUrl(resource.url);
      return media?.immutable
        ? `t3-media:${JSON.stringify([environmentId, media.fetchUrl])}`
        : undefined;
    }
    case "media-file":
    case "workspace-file":
    case "draft-workspace-file":
      return fileRevision === undefined
        ? undefined
        : `t3-file:${JSON.stringify([
            environmentId,
            resource._tag === "draft-workspace-file" ? resource.cwd : resource.threadId,
            resource.path,
            fileRevision,
          ])}`;
    default:
      return undefined;
  }
}

export function scopedAssetImageSource(
  readSessionId: (environmentId: EnvironmentId) => string | undefined,
  environmentId: EnvironmentId,
  resource: AssetResource,
  uri: string,
  fileRevision?: string,
): ImageSource {
  if (!/^https?:\/\//i.test(uri)) return { uri };
  const key = assetImageCacheKey(environmentId, resource, fileRevision);
  if (key === undefined) return { uri };
  const sessionId = readSessionId(environmentId);
  if (!sessionId) return { uri };
  const cacheKey = JSON.stringify([new URL(uri).origin, sessionId, key]);
  return { uri, cacheKey };
}

export async function cachedImageOriginal(cacheKey: string): Promise<string | null> {
  try {
    const { Image } = await import("expo-image");
    const path = await Image.getCachePathAsync(cacheKey);
    if (!path || (!path.startsWith("/") && !path.startsWith("file:///"))) return null;
    const { File } = await import("expo-file-system");
    const file = new File(path.startsWith("/") ? `file://${path}` : path);
    const info = file.info();
    if (!info.exists || !info.size || !info.modificationTime) return null;
    const age = Date.now() - info.modificationTime;
    return age >= 0 && age < 60 * 60_000 && info.size <= 32 * 1024 * 1024 ? file.uri : null;
  } catch {
    return null;
  }
}
