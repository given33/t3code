import { ThreadId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type {
  MagpieDictationAdapter,
  MagpieEmbedConfig,
} from "../features/threads/MagpieEmbedContext";
import type { MagpieHostInitialProps, MagpieOmniBridge } from "../native/magpieBridge";
import type { MagpieNativeTransport } from "./magpieSession";

const isThreadId = Schema.is(ThreadId);
const adapters = new WeakMap<MagpieNativeTransport["dictation"], MagpieDictationAdapter>();

function dictationAdapter(dictation: MagpieNativeTransport["dictation"]) {
  const existing = adapters.get(dictation);
  if (existing) return existing;
  const adapter: MagpieDictationAdapter = {
    start: ({ requestId, locale }) => dictation.start(requestId, locale),
    stop: (requestId) => dictation.stop(requestId),
    cancel: (requestId) => dictation.cancel(requestId),
    subscribe: (listener) => {
      const subscription = dictation.subscribe(({ code, ...event }) =>
        listener({ ...event, ...(code === undefined ? {} : { error: code }) }),
      );
      return () => subscription.remove();
    },
  };
  adapters.set(dictation, adapter);
  return adapter;
}

function hostConfig(
  host: MagpieHostInitialProps,
  dictation: MagpieNativeTransport["dictation"],
): MagpieEmbedConfig {
  return {
    embeddedMode: "magpie-omni",
    hostId: host.hostId,
    environmentId: host.environmentId,
    hostLabel: host.hostLabel,
    generation: host.generation,
    bottomTabInset: host.bottomTabInset,
    permissions: host.permissions,
    dictationAdapter:
      host.permissions.actions && !host.permissions.readOnly ? dictationAdapter(dictation) : null,
  };
}

export function createMagpieEmbedConfig(
  bridge: MagpieOmniBridge,
  host: MagpieHostInitialProps,
  transport: MagpieNativeTransport,
): MagpieEmbedConfig {
  let paintRequested = false;
  const handle = { hostId: host.hostId, generation: host.generation };
  const sendPaint = (attempt: number) => {
    if (!transport.isActive() || transport.getHostState().generation !== handle.generation) return;
    void bridge.notifyFirstPaint(handle).catch(() => {
      if (attempt < 4) setTimeout(() => sendPaint(attempt + 1), 150 * 2 ** attempt);
    });
  };
  const pairedHosts = new Map<string, MagpieEmbedConfig>();
  for (const peer of host.pairedHosts ?? []) {
    const session = transport.nativeSessionForEnvironment(peer.environmentId);
    if (
      session &&
      session.state.hostId === peer.hostId &&
      session.state.generation === peer.generation
    )
      pairedHosts.set(peer.environmentId, hostConfig(session.state, session.dictation));
  }
  const shared = {
    pairedHosts,
    initialThreadId: host.initialThreadId ?? null,
    onNotifyFirstPaint: () => {
      if (paintRequested || !transport.isActive()) return;
      paintRequested = true;
      sendPaint(0);
    },
  };
  if (transport.directOnly) {
    return {
      ...shared,
      embeddedMode: "magpie-omni",
      environmentId: host.environmentId,
      bottomTabInset: host.bottomTabInset,
      permissions: { readOnly: true, actions: false, terminal: false },
    };
  }
  return {
    ...shared,
    ...hostConfig(host, transport.dictation),
    onNotifyRouteChanged: ({ threadId, route }) => {
      if (!transport.isActive() || !isThreadId(threadId)) return;
      const match = /^\/threads\/([^/?#]+)\/([^/?#]+)(?:\/[^?#]*)?$/.exec(route);
      if (!match) return;
      try {
        if (
          decodeURIComponent(match[1]!) !== host.environmentId ||
          decodeURIComponent(match[2]!) !== threadId
        )
          return;
      } catch {
        return;
      }
      void bridge.notifyRouteChanged({ ...handle, threadId, route }).catch(() => undefined);
    },
  };
}
