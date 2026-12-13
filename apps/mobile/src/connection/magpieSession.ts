import type { createMagpieNativeTransport } from "./magpieNativeTransport";
export type MagpieNativeTransport = ReturnType<typeof createMagpieNativeTransport>;
let current: MagpieNativeTransport | null = null;
let embedded = false;
export function getMagpieSessionTransport(): MagpieNativeTransport | null {
  return current;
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
export async function localizeMagpieAssetUrl(url: string, signal?: AbortSignal): Promise<string> {
  const transport = current;
  if (/^(file|content|data):/.test(url)) return url;
  if (!transport) {
    if (embedded) throw new Error("Magpie host is unavailable.");
    return url;
  }
  if (!transport.usesNativeAssetTransport(url)) return url;
  const result = await transport.download(url, signal ? { signal } : undefined);
  if (current !== transport || !transport.isActive()) throw new Error("Magpie host changed.");
  return result.fileUri;
}
