import { ThreadId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { MagpieEmbedConfig } from "../features/threads/MagpieEmbedContext";
import type { MagpieHostInitialProps, MagpieOmniBridge } from "../native/magpieBridge";
import type { MagpieNativeTransport } from "./magpieSession";

const isThreadId = Schema.is(ThreadId);

export function createMagpieEmbedConfig(
  bridge: MagpieOmniBridge,
  host: MagpieHostInitialProps,
  transport: MagpieNativeTransport,
): MagpieEmbedConfig {
  let painted = false;
  const handle = { hostId: host.hostId, generation: host.generation };
  return {
    embeddedMode: "magpie-omni",
    hostId: host.hostId,
    environmentId: host.environmentId,
    hostLabel: host.hostLabel,
    generation: host.generation,
    bottomTabInset: host.bottomTabInset,
    permissions: host.permissions,
    pairedPermissions: new Map(
      host.pairedHosts?.map((peer) => [peer.environmentId, peer.permissions]),
    ),
    initialThreadId: host.initialThreadId ?? null,
    dictationAdapter: {
      start: ({ requestId, locale }) => transport.dictation.start(requestId, locale),
      stop: (requestId) => transport.dictation.stop(requestId),
      cancel: (requestId) => transport.dictation.cancel(requestId),
      subscribe: (listener) => {
        const subscription = transport.dictation.subscribe(({ code, ...event }) =>
          listener({ ...event, ...(code === undefined ? {} : { error: code }) }),
        );
        return () => subscription.remove();
      },
    },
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
    onNotifyFirstPaint: () => {
      if (painted || !transport.isActive()) return;
      painted = true;
      void bridge.notifyFirstPaint(handle).catch(() => undefined);
    },
  };
}
