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
  pairedHosts?: ReadonlyMap<string, MagpieEmbedConfig>;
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

export function magpieEmbedForEnvironment(
  embed: MagpieEmbedConfig,
  environmentId?: string | null,
): MagpieEmbedConfig {
  if (environmentId == null || !embed.environmentId || environmentId === embed.environmentId)
    return embed;
  const peer = embed.pairedHosts?.get(environmentId);
  return { embeddedMode: embed.embeddedMode, ...peer, bottomTabInset: embed.bottomTabInset };
}

export function useMagpieEmbed(environmentId?: string | null): MagpieEmbedConfig {
  return magpieEmbedForEnvironment(use(MagpieEmbedContext), environmentId);
}
