import type { createMagpieNativeTransport } from "./magpieNativeTransport";
import type { EnvironmentId } from "@t3tools/contracts";
import type { FileTransferProgress } from "../native/magpieBridge";
export type MagpieNativeTransport = ReturnType<typeof createMagpieNativeTransport>;
let current: MagpieNativeTransport | null = null;
let embedded = false;
export function getMagpieSessionTransport(): MagpieNativeTransport | null {
  return current;
}
export function isMagpiePreviewUrl(uri: string): boolean {
  if (!current || !/^https:\/\//i.test(uri)) return false;
  try {
    return new URL(uri).origin === new URL(current.getHostState().httpBaseUrl).origin;
  } catch {
    return false;
  }
}
export function attachMagpieSessionTransport(transport: MagpieNativeTransport): () => void {
  embedded = true;
  current = transport;
  return () => {
    if (current === transport) current = null;
  };
}
export function requireMagpieSessionTransport(): MagpieNativeTransport {
  if (!current?.isActive()) throw new Error("Magpie host is unavailable.");
  return current;
}
export async function getCachedMedia(
  cacheKey: string,
  environmentId?: EnvironmentId,
): Promise<string | null> {
  const transport = current;
  if (!transport) return null;
  const target = environmentId ?? transport.getHostState().environmentId;
  const session = transport.nativeSessionForEnvironment(target);
  if (!session) return null;
  const media = await session.getCachedMedia(cacheKey);
  if (
    current !== transport ||
    transport.nativeSessionForEnvironment(target)?.getCachedMedia !== session.getCachedMedia
  )
    throw new Error("Magpie host changed.");
  return media?.fileUri ?? null;
}
export async function localizeMagpieAssetUrl(
  url: string,
  signal?: AbortSignal,
  suggestedFilename?: string,
  onProgress?: (progress: FileTransferProgress) => void,
  cacheKey?: string,
  environmentId?: EnvironmentId,
): Promise<string> {
  const transport = current;
  if (/^(file|content|data):/.test(url)) return url;
  if (!transport) {
    if (embedded) throw new Error("Magpie host is unavailable.");
    return url;
  }
  if (!transport.usesNativeAssetTransport(url, environmentId)) return url;
  const result = await transport.download(
    url,
    signal || suggestedFilename || onProgress || cacheKey
      ? {
          ...(cacheKey ? { cacheKey } : {}),
          ...(signal ? { signal } : {}),
          ...(suggestedFilename ? { suggestedFilename } : {}),
          ...(onProgress ? { onProgress } : {}),
        }
      : undefined,
  );
  if (current !== transport || !transport.isActive()) throw new Error("Magpie host changed.");
  return result.fileUri;
}
