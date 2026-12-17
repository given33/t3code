import { createContext, use, type ReactNode } from "react";

export interface MagpieDictationAdapter {
  start(request: { requestId: string; locale?: string }): Promise<void>;
  stop(requestId: string): Promise<void>;
  cancel(requestId: string): Promise<void>;
  subscribe(
    listener: (event: {
      requestId: string;
      type: "recording" | "level" | "partial" | "final" | "error" | "permissionReady";
      level?: number;
      text?: string;
      error?: string;
    }) => void,
  ): () => void;
}

export interface MagpieEmbedConfig {
  embeddedMode: "standalone" | "magpie-omni";
  hostId?: string;
  environmentId?: string;
  hostLabel?: string;
  generation?: number;
  bottomTabInset: number;
  permissions?: { readOnly: boolean; actions: boolean; terminal: boolean };
  pairedPermissions?: ReadonlyMap<
    string,
    { readOnly: boolean; actions: boolean; terminal: boolean }
  >;
  initialThreadId?: string | null;
  dictationAdapter?: MagpieDictationAdapter | null;
  onNotifyRouteChanged?: (payload: { threadId: string | null; route: string }) => void;
  onNotifyFirstPaint?: () => void;
}

export const MagpieBottomInsetHandledContext = createContext(false);
export const MagpieExternalKeyboardOverlayContext = createContext(false);

const standalone: MagpieEmbedConfig = { embeddedMode: "standalone", bottomTabInset: 0 };
const MagpieEmbedContext = createContext<MagpieEmbedConfig>(standalone);

export function MagpieEmbedProvider(props: {
  readonly value: MagpieEmbedConfig;
  readonly children: ReactNode;
}) {
  return <MagpieEmbedContext value={props.value}>{props.children}</MagpieEmbedContext>;
}

export function useMagpieEmbed(environmentId?: string | null): MagpieEmbedConfig {
  const embed = use(MagpieEmbedContext);
  if (!environmentId || !embed.environmentId || environmentId === embed.environmentId) return embed;
  const { permissions: _nativePermissions, ...remote } = embed;
  const permissions = embed.pairedPermissions?.get(environmentId);
  if (permissions) return { ...remote, permissions, dictationAdapter: null };
  return remote;
}
