import * as Layer from "effect/Layer";
import * as Effect from "effect/Effect";
import { layerRemoteHttpClient } from "@t3tools/client-runtime/rpc";
import { PREVIEW_STREAM_BASE_PATH } from "@t3tools/client-runtime/preview/server-browser-stream";
import { ClientCapabilities } from "@t3tools/client-runtime/platform";
import * as Socket from "effect/socket/Socket";
import { EnvironmentId } from "@t3tools/contracts";
import type { EnvironmentCatalogState } from "@t3tools/client-runtime/state/connections";
import {
  ConnectionBlockedError,
  PrimaryConnectionTarget,
  connectionRoutes,
  routeHttpBaseUrl,
} from "@t3tools/client-runtime/connection";
import type {
  FileTransferProgress,
  MagpieBridgeDownloadResponse,
  MagpieBridgeEvents,
  MagpieBridgeFetchResponse,
  MagpieDictationRequest,
  MagpieHostInitialProps,
  MagpieOmniBridge,
  MagpieSessionHandle,
  MagpieNativeRequestInit,
} from "../native/magpieBridge";

let nextId = 0;
const operationId = () => `magpie-${++nextId}`;
const failure = () => new Error("Native session operation failed.");
const cancelled = () =>
  Object.assign(new Error("Native session operation cancelled."), { name: "AbortError" });
const forbiddenHeader =
  /^(authorization|proxy-authorization|cookie|set-cookie|host|origin|referer|dpop|x-.*(?:token|secret|key))$/i;
const responseHeaders = new Set([
  "content-type",
  "content-length",
  "accept-ranges",
  "content-range",
  "content-disposition",
  "etag",
  "last-modified",
  "cache-control",
]);

export function magpieHostState(value: MagpieHostInitialProps): MagpieHostInitialProps {
  if (
    value.embeddedMode !== "magpie-omni" ||
    !value.hostId ||
    !value.environmentId ||
    !Number.isSafeInteger(value.generation) ||
    value.generation < 1
  )
    throw failure();
  const http = new URL(value.httpBaseUrl);
  const ws = new URL(value.wsUrl);
  if (
    http.protocol !== "https:" ||
    ws.protocol !== "wss:" ||
    http.host !== ws.host ||
    [http, ws].some((url) => url.username || url.password || url.search || url.hash)
  )
    throw failure();
  return {
    embeddedMode: "magpie-omni",
    ...(value.pairedHosts?.length
      ? {
          pairedHosts: value.pairedHosts.map((peer) =>
            magpieHostState({ ...peer, pairedHosts: [] }),
          ),
        }
      : {}),
    hostId: value.hostId,
    environmentId: value.environmentId,
    hostLabel:
      !value.hostLabel.trim() || value.hostLabel.trim().toLowerCase() === "t3 code"
        ? value.environmentId
        : value.hostLabel.trim(),
    httpBaseUrl: http.toString(),
    wsUrl: ws.toString(),
    generation: value.generation,
    permissions: {
      readOnly: value.permissions.readOnly,
      actions: value.permissions.actions,
      terminal: value.permissions.terminal,
    },
    bottomTabInset: value.bottomTabInset,
    ...(value.initialThreadId === undefined ? {} : { initialThreadId: value.initialThreadId }),
    ...(value.colorScheme === undefined ? {} : { colorScheme: value.colorScheme }),
  };
}

function safeHeaders(input?: HeadersInit): Record<string, string> {
  const result: Record<string, string> = {};
  new Headers(input).forEach((value, key) => {
    if (forbiddenHeader.test(key)) throw failure();
    if (
      [
        "accept",
        "accept-language",
        "content-type",
        "range",
        "if-range",
        "if-none-match",
        "if-modified-since",
        "x-t3-orchestration-protocol",
      ].includes(key.toLowerCase())
    )
      result[key] = value;
  });
  return result;
}
function base64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
function unbase64(value: string): Uint8Array<ArrayBuffer> {
  const text = atob(value);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

function canonicalRequestPath(path: string, websocket: boolean): boolean {
  const threadRoute =
    !websocket &&
    /^\/api\/orchestration\/threads\/([^/]+)(?:\/(?:transcript|bounded|history))?$/.exec(path);
  try {
    if (threadRoute) {
      const segment = threadRoute[1]!;
      if (/%(?:2f|5c|00|2e)|%25(?:2f|5c|00|2e|25)/i.test(segment)) return false;
      const decoded = decodeURIComponent(segment);
      if (!decoded || decoded === "." || decoded === ".." || /[/\\?#\x00-\x1f\x7f]/.test(decoded))
        return false;
      if (decoded.includes("%")) {
        if (/%(?![\da-f]{2})/i.test(decoded)) return false;
        decodeURIComponent(decoded);
        for (const escape of decoded.matchAll(/%([\da-f]{2})/gi)) {
          if (/[/\\.?#%\x00-\x1f\x7f]/.test(String.fromCharCode(parseInt(escape[1]!, 16))))
            return false;
        }
      }
      return true;
    }
    const decoded = decodeURIComponent(path);
    return (
      !/%(?:2f|5c|25)/i.test(path) &&
      !/[\\\x00-\x1f\x7f]/.test(decoded) &&
      !decoded.includes("//") &&
      !decoded.split("/").some((part) => part === "." || part === "..")
    );
  } catch {
    return false;
  }
}

function isLaunchPreview(host: MagpieHostInitialProps) {
  return (
    host.generation === 1 &&
    host.permissions.readOnly &&
    !host.permissions.actions &&
    !host.permissions.terminal
  );
}

export function createMagpieNativeTransport(
  bridge: MagpieOmniBridge,
  initial: MagpieHostInitialProps,
  catalog?: () => EnvironmentCatalogState,
  directOnly = false,
  listenForHostChanges = true,
) {
  let state = magpieHostState(initial);
  directOnly ||= isLaunchPreview(state);
  let disposed = false;
  let suspended = false;
  const pending = new Map<string, () => void>();
  const sockets = new Map<string, { cancel(): void }>();
  const dictations = new Map<string, MagpieDictationRequest>();
  const subscriptions = new Set<{ remove(): void }>();
  const wakeups = new Set<() => void>();
  const current = (handle: MagpieSessionHandle) =>
    !disposed &&
    !suspended &&
    handle.hostId === state.hostId &&
    handle.generation === state.generation;
  const prepareSurface = async (session: MagpieSessionHandle, routePath: string) => {
    if (directOnly || !current(session)) throw cancelled();
    const base = state.httpBaseUrl;
    const result = await bridge.prepareWebSurface({ ...session, routePath });
    if (!current(session) || base !== state.httpBaseUrl) throw cancelled();
    const entry = new URL(result.url);
    if (
      entry.protocol !== "http:" ||
      entry.hostname !== "127.0.0.1" ||
      !entry.port ||
      entry.username ||
      entry.password ||
      entry.hash ||
      !/^\/__magpie_enter\/[A-Za-z0-9_-]{43}$/.test(entry.pathname) ||
      [...entry.searchParams].length !== 1 ||
      entry.searchParams.get("to") !== routePath
    )
      throw failure();
    return entry;
  };
  const preparePreviewSurface = async (session: MagpieSessionHandle) => {
    const routePath = "/__magpie_preview_stream";
    const entry = await prepareSurface(session, routePath);
    const httpBase = entry.origin + PREVIEW_STREAM_BASE_PATH;
    return {
      uri: entry.href,
      documentUrl: entry.origin + routePath,
      access: {
        httpBase,
        wsBase: `ws://${entry.host}${PREVIEW_STREAM_BASE_PATH}`,
        credentials: true,
        query: {},
      },
      fileUrl: (raw: string, operation: "upload" | "download") => {
        if (!current(session)) throw cancelled();
        const url = new URL(raw);
        const required = ["threadId", "tabId", operation === "upload" ? "chooser" : "id"];
        if (
          url.origin !== entry.origin ||
          url.username ||
          url.password ||
          url.hash ||
          url.pathname !== `${PREVIEW_STREAM_BASE_PATH}/${operation}` ||
          [...url.searchParams].length !== required.length ||
          required.some((key) => !url.searchParams.get(key)?.trim())
        )
          throw failure();
        return new URL(url.pathname.slice(1) + url.search, state.httpBaseUrl).href;
      },
    };
  };
  const handle = (): MagpieSessionHandle => ({
    hostId: state.hostId,
    generation: state.generation,
  });
  const boundUrl = (raw: string, websocket = false): string => {
    if (directOnly) throw cancelled();
    const base = new URL(state.httpBaseUrl);
    const url = new URL(raw, base);
    const prefix = base.pathname.replace(/\/+$/, "");
    const path = url.pathname;
    const relativePath = path.slice(prefix.length);
    if (
      url.protocol !== (websocket ? "wss:" : "https:") ||
      url.host !== base.host ||
      url.username ||
      url.password ||
      url.hash ||
      !canonicalRequestPath(relativePath, websocket) ||
      /%(?:2f|5c|25)/i.test(url.search) ||
      /(?:^|\/)(?:\.|%2e){1,2}(?:\/|[?#]|$)/i.test(raw) ||
      raw.includes("\\") ||
      (prefix && path !== prefix && !path.startsWith(`${prefix}/`)) ||
      [...url.searchParams.keys()].some((key) =>
        /^(token|access_token|cookie|authorization|dpop|bearer)$/i.test(key),
      )
    )
      throw failure();
    return url.toString();
  };
  const cancelAll = () => {
    for (const cancel of pending.values()) cancel();
    pending.clear();
    for (const socket of sockets.values()) socket.cancel();
    sockets.clear();
    for (const request of dictations.values())
      void bridge.dictationCancel(request).catch(() => undefined);
    dictations.clear();
  };
  const updateHost = (next: MagpieHostInitialProps | null) => {
    if (disposed) return;
    if (next === null) {
      suspended = true;
      cancelAll();
      syncPeers({ ...state, pairedHosts: [] });
      return;
    }
    const safe = magpieHostState(next);
    if (disposed || safe.generation <= state.generation) return;
    cancelAll();
    syncPeers({ ...state, pairedHosts: [] });
    state = safe;
    suspended = false;
  };
  if (listenForHostChanges)
    subscriptions.add(
      bridge.addListener("hostStateChanged", (next) => {
        if (
          next &&
          !suspended &&
          (directOnly || next.generation === state.generation) &&
          next.hostId === state.hostId &&
          next.environmentId === state.environmentId
        ) {
          if (next.generation >= state.generation) activateHost(next);
          return;
        }
        updateHost(next);
        if (next && current(layerHandle) && current(next)) for (const wake of wakeups) wake();
      }),
    );

  const operation = <A extends MagpieSessionHandle>(
    run: (requestId: string, session: MagpieSessionHandle) => Promise<A>,
    signal?: AbortSignal | null,
    direction?: "upload" | "download",
    onProgress?: (progress: FileTransferProgress) => void,
  ): Promise<A> => {
    if (disposed || suspended || signal?.aborted) return Promise.reject(cancelled());
    const session = handle();
    const requestId = operationId();
    return new Promise<A>((resolve, reject) => {
      let settled = false;
      const progress =
        onProgress &&
        bridge.addListener("transferProgress", (event) => {
          if (
            settled ||
            event.requestId !== requestId ||
            event.direction !== direction ||
            !current(event) ||
            !current(session)
          )
            return;
          const bytesTransferred = Number(event.bytesTransferred);
          const totalBytes = Number(event.totalBytes);
          const bytesPerSecond = Number(event.bytesPerSecond);
          if (
            ![bytesTransferred, totalBytes, bytesPerSecond].every(
              (value) => Number.isFinite(value) && value >= 0,
            )
          )
            return;
          onProgress({ bytesTransferred, totalBytes, bytesPerSecond });
        });
      const cleanup = () => {
        progress?.remove();
        pending.delete(requestId);
        signal?.removeEventListener("abort", abort);
      };
      const abort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        void bridge.cancelFetch(requestId).catch(() => undefined);
        reject(cancelled());
      };
      pending.set(requestId, abort);
      signal?.addEventListener("abort", abort, { once: true });
      Promise.resolve()
        .then(() => {
          if (settled || !current(session)) throw cancelled();
          return run(requestId, session);
        })
        .then(
          (result) => {
            if (settled) return;
            settled = true;
            cleanup();
            if (
              !current(session) ||
              !current(result) ||
              ("requestId" in result && result.requestId !== requestId)
            )
              reject(cancelled());
            else resolve(result);
          },
          () => {
            if (!settled) {
              settled = true;
              cleanup();
              reject(failure());
            }
          },
        );
    });
  };
  const fetchNative: typeof globalThis.fetch = async (input, init) => {
    const session = (init as MagpieNativeRequestInit | undefined)?.magpieNativeSession ?? handle();
    if (!current(session)) throw cancelled();
    const url = boundUrl(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    );
    const request = new Request(input, { ...init, credentials: "omit", redirect: "error" });
    const headers = safeHeaders(request.headers);
    const bytes = ["GET", "HEAD"].includes(request.method)
      ? undefined
      : new Uint8Array(await request.arrayBuffer());
    if (!current(session)) throw cancelled();
    const result = await operation(
      (requestId, active) =>
        bridge.fetch({
          requestId,
          ...active,
          url,
          method: request.method,
          headers,
          ...(bytes === undefined ? {} : { bodyBase64: base64(bytes) }),
        }),
      request.signal,
    );
    const safeResponseHeaders: Record<string, string> = {};
    for (const [key, value] of Object.entries(result.headers)) {
      if (responseHeaders.has(key.toLowerCase())) safeResponseHeaders[key] = value;
    }
    return new Response(
      [101, 204, 205, 304].includes(result.status)
        ? null
        : typeof result.bodyText === "string"
          ? result.bodyText
          : unbase64(result.bodyBase64),
      {
        status: result.status,
        headers: safeResponseHeaders,
      },
    );
  };
  const getCachedMedia = async (cacheKey: string) => {
    const session = handle();
    if (!current(session)) throw cancelled();
    if (directOnly || !bridge.getCachedMedia) return null;
    const media = await bridge.getCachedMedia({ ...session, cacheKey }).catch(() => null);
    if (!current(session)) throw cancelled();
    return media?.fileUri.startsWith("file://") && media.byteLength > 0 ? media : null;
  };
  const download = (
    url: string,
    options?: {
      signal?: AbortSignal;
      headers?: HeadersInit;
      suggestedFilename?: string;
      cacheKey?: string;
      onProgress?: (progress: FileTransferProgress) => void;
    },
  ): Promise<MagpieBridgeDownloadResponse> => {
    const safeUrl = boundUrl(url);
    const headers = options?.headers ? safeHeaders(options.headers) : undefined;
    return operation(
      (requestId, session) =>
        bridge.downloadToTempFile({
          requestId,
          ...session,
          url: safeUrl,
          ...(options?.cacheKey ? { cacheKey: options.cacheKey } : {}),
          ...(headers ? { headers } : {}),
          ...(options?.suggestedFilename === undefined
            ? {}
            : { suggestedFilename: options.suggestedFilename }),
        }),
      options?.signal,
      "download",
      options?.onProgress,
    ).then((result) => {
      if (!result.fileUri.startsWith("file://")) throw failure();
      return result;
    });
  };
  const upload = (
    url: string,
    fileUri: string,
    options?: {
      method?: string;
      mimeType?: string;
      headers?: HeadersInit;
      signal?: AbortSignal;
      onProgress?: (progress: FileTransferProgress) => void;
    },
  ): Promise<MagpieBridgeFetchResponse> => {
    const safeUrl = boundUrl(url);
    const headers = safeHeaders(options?.headers);
    if (!fileUri.startsWith("file://")) return Promise.reject(failure());
    return operation(
      (requestId, session) =>
        bridge.uploadFromFile({
          requestId,
          ...session,
          url: safeUrl,
          fileUri,
          headers,
          ...(options?.method === undefined ? {} : { method: options.method }),
          ...(options?.mimeType === undefined ? {} : { mimeType: options.mimeType }),
        }),
      options?.signal,
      "upload",
      options?.onProgress,
    );
  };

  const createSocket = (url: string, protocols?: string | string[]): WebSocket => {
    if (disposed || suspended) throw cancelled();
    const wsUrl = boundUrl(url, true);
    const session = handle();
    const socketId = operationId();
    const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
    const eventSubscriptions: { remove(): void }[] = [];
    let readyState = 0;
    const emit = (type: string, data: Record<string, unknown> = {}) => {
      const event = { type, target: socket, ...data } as unknown as Event;
      const property = socket[`on${type}` as "onopen" | "onmessage" | "onclose" | "onerror"];
      if (property !== null) Reflect.apply(property, socket, [event]);
      for (const listener of listeners.get(type) ?? []) {
        if (typeof listener === "function") listener.call(socket, event);
        else listener.handleEvent(event);
      }
    };
    const cleanup = () => {
      for (const sub of eventSubscriptions) sub.remove();
      sockets.delete(socketId);
    };
    const close = (code = 1000) => {
      if (readyState >= 2) return;
      readyState = 3;
      cleanup();
      void bridge.wsClose(socketId, code).catch(() => undefined);
      emit("close", { code, reason: "", wasClean: code === 1000 });
    };
    const socket = {
      CONNECTING: 0,
      OPEN: 1,
      CLOSING: 2,
      CLOSED: 3,
      get readyState() {
        return readyState;
      },
      bufferedAmount: 0,
      extensions: "",
      protocol: "",
      url: wsUrl,
      binaryType: "arraybuffer",
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
      addEventListener(type: string, listener: EventListenerOrEventListenerObject | null) {
        if (listener === null) return;
        const set = listeners.get(type) ?? new Set();
        set.add(listener);
        listeners.set(type, set);
      },
      removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null) {
        if (listener !== null) listeners.get(type)?.delete(listener);
      },
      dispatchEvent(event: Event) {
        emit(event.type);
        return true;
      },
      send(data: string | ArrayBufferLike | Blob | ArrayBufferView) {
        if (readyState !== 1 || !current(session)) throw cancelled();
        let value: string;
        if (typeof data === "string") value = data;
        else if (data instanceof Blob) throw failure();
        else
          value = base64(
            ArrayBuffer.isView(data)
              ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
              : new Uint8Array(data),
          );
        void bridge.wsSend(socketId, value, typeof data !== "string").catch(() => {
          emit("error");
          close(1011);
        });
      },
      close,
    } as unknown as WebSocket;
    const subscribe = <K extends "wsOpen" | "wsMessage" | "wsClose" | "wsError">(
      name: K,
      callback: (event: MagpieBridgeEvents[K]) => void,
    ) => {
      eventSubscriptions.push(
        bridge.addListener(name, (event) => {
          if (readyState < 2 && event.socketId === socketId && current(session) && current(event))
            callback(event);
        }),
      );
    };
    subscribe("wsOpen", () => {
      readyState = 1;
      emit("open");
    });
    subscribe("wsMessage", (event) =>
      emit("message", { data: event.isBinary ? unbase64(event.data).buffer : event.data }),
    );
    subscribe("wsClose", (event) => {
      readyState = 3;
      cleanup();
      emit("close", { code: event.code, reason: "", wasClean: event.code === 1000 });
    });
    subscribe("wsError", () => {
      emit("error");
      close(1011);
    });
    sockets.set(socketId, { cancel: () => close(1001) });
    void bridge
      .wsOpen({
        socketId,
        ...session,
        wsUrl,
        ...(protocols === undefined
          ? {}
          : { protocols: typeof protocols === "string" ? [protocols] : protocols }),
      })
      .catch(() => {
        if (current(session) && readyState < 2) {
          emit("error");
          close(1011);
        }
      });
    return socket;
  };
  let layerHandle = handle();
  let authority = new URL(state.httpBaseUrl).host;
  const previousAuthorities = new Set<string>();
  function createDictation() {
    const owner = { ...handle(), environmentId: state.environmentId };
    const epoch = layerHandle;
    const active = () =>
      !directOnly &&
      epoch === layerHandle &&
      current(owner) &&
      state.permissions.actions &&
      !state.permissions.readOnly;
    return {
      async start(requestId: string, locale?: string) {
        if (!active() || dictations.has(requestId)) throw cancelled();
        const request = { ...owner, requestId };
        dictations.set(requestId, request);
        try {
          await bridge.dictationStart({ ...request, ...(locale === undefined ? {} : { locale }) });
        } catch {
          if (dictations.get(requestId) === request) dictations.delete(requestId);
          throw failure();
        }
        if (!active()) throw cancelled();
      },
      async stop(requestId: string) {
        if (!active() || !dictations.has(requestId)) return;
        await bridge.dictationStop({ ...owner, requestId }).catch(() => {
          throw failure();
        });
      },
      async cancel(requestId: string) {
        if (!active() || !dictations.delete(requestId)) return;
        await bridge.dictationCancel({ ...owner, requestId }).catch(() => {
          throw failure();
        });
      },
      subscribe(listener: (event: MagpieBridgeEvents["dictationEvent"]) => void) {
        if (!active()) return { remove() {} };
        const subscription = bridge.addListener("dictationEvent", (event) => {
          if (!active() || !current(event) || !dictations.has(event.requestId)) return;
          if (event.type === "final" || event.type === "error" || event.type === "permissionReady")
            dictations.delete(event.requestId);
          listener(event);
        });
        subscriptions.add(subscription);
        return {
          remove() {
            if (subscriptions.delete(subscription)) subscription.remove();
          },
        };
      },
    };
  }
  let dictation = createDictation();
  type Peer = {
    dictation: typeof dictation;
    prepareSurface: typeof prepareSurface;
    preparePreviewSurface: typeof preparePreviewSurface;
    fetch: typeof fetchNative;
    createSocket: typeof createSocket;
    getCachedMedia: typeof getCachedMedia;
    download: typeof download;
    upload: typeof upload;
    getHostState: () => MagpieHostInitialProps;
    primaryTarget: () => PrimaryConnectionTarget;
    dispose: () => void;
  };
  const peers = new Map<string, Peer>();
  function syncPeers(next: MagpieHostInitialProps): boolean {
    const desired = new Map<string, MagpieHostInitialProps>();
    const environments = new Set([next.environmentId]);
    const hosts = new Set([next.hostId]);
    for (const candidate of next.pairedHosts ?? []) {
      const key = new URL(candidate.httpBaseUrl).host;
      if (
        key === authority ||
        desired.has(key) ||
        environments.has(candidate.environmentId) ||
        hosts.has(candidate.hostId)
      )
        continue;
      desired.set(key, candidate);
      environments.add(candidate.environmentId);
      hosts.add(candidate.hostId);
    }
    let changed = false;
    for (const [key, peer] of peers) {
      if (JSON.stringify(desired.get(key)) === JSON.stringify(peer.getHostState())) continue;
      peers.delete(key);
      previousAuthorities.add(key);
      peer.dispose();
      changed = true;
    }
    for (const [key, candidate] of desired) {
      if (peers.has(key)) continue;
      peers.set(key, createMagpieNativeTransport(bridge, candidate, undefined, false, false));
      changed = true;
    }
    return changed;
  }
  syncPeers(state);
  function nativeSessionForEnvironment(environmentId: string) {
    if (!current(layerHandle)) return null;
    if (state.environmentId === environmentId)
      return directOnly ? null : { state, dictation, prepareSurface, getCachedMedia };
    for (const peer of peers.values()) {
      const target = peer.getHostState();
      if (target.environmentId === environmentId)
        return {
          state: target,
          dictation: peer.dictation,
          prepareSurface: peer.prepareSurface,
          getCachedMedia: peer.getCachedMedia,
        };
    }
    return null;
  }
  function peerFor(raw: string): Peer | undefined {
    if (!current(layerHandle)) throw cancelled();
    return peers.get(new URL(raw).host);
  }
  function activateHost(next: MagpieHostInitialProps) {
    const safe = magpieHostState(next);
    if (
      disposed ||
      suspended ||
      safe.hostId !== state.hostId ||
      safe.environmentId !== state.environmentId ||
      safe.generation < state.generation
    )
      throw cancelled();
    const preview = isLaunchPreview(safe);
    const replace =
      directOnly !== preview ||
      safe.generation !== state.generation ||
      safe.httpBaseUrl !== state.httpBaseUrl ||
      safe.wsUrl !== state.wsUrl ||
      safe.permissions.readOnly !== state.permissions.readOnly ||
      safe.permissions.actions !== state.permissions.actions;
    const changed =
      replace ||
      safe.hostLabel !== state.hostLabel ||
      safe.permissions.terminal !== state.permissions.terminal;
    if (replace) {
      previousAuthorities.add(authority);
      cancelAll();
    }
    state = safe;
    directOnly = preview;
    if (replace) {
      layerHandle = handle();
      dictation = createDictation();
    }
    authority = new URL(state.httpBaseUrl).host;
    const pairedChanged = syncPeers(state);
    for (const wake of wakeups) wake();
    return changed || pairedChanged;
  }
  const isNativeUrl = (raw: string, websocket = false) => {
    if (!current(layerHandle)) throw cancelled();
    const url = new URL(raw);
    if (
      url.protocol !== (websocket ? "wss:" : "https:") ||
      url.username ||
      url.password ||
      url.hash
    )
      throw failure();
    if (url.host !== authority && previousAuthorities.has(url.host)) throw cancelled();
    return url.host === authority;
  };
  const fetchEnvironment: typeof globalThis.fetch = async (input, init) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const peer = peerFor(raw);
    if (peer) return peer.fetch(input, init);
    if (isNativeUrl(raw) || (init as MagpieNativeRequestInit | undefined)?.magpieNativeSession)
      return fetchNative(input, init);
    if (directOnly) throw cancelled();
    const started = layerHandle;
    const response = await globalThis.fetch(input, {
      ...init,
      credentials: "omit",
      redirect: "error",
    });
    if (!current(started)) throw cancelled();
    return response;
  };
  const usesNativeAssetTransport = (raw: string, environmentId?: EnvironmentId) => {
    const peer = peerFor(raw);
    if (peer) {
      if (environmentId && environmentId !== peer.getHostState().environmentId) throw failure();
      return true;
    }
    if (isNativeUrl(raw)) {
      if (environmentId && environmentId !== state.environmentId) throw failure();
      return true;
    }
    const url = new URL(raw);
    if (raw.includes("\\") || /%(?:2f|5c|25)/i.test(url.pathname)) throw failure();
    for (const [id, entry] of catalog?.().entries ?? []) {
      if (
        !entry.enabled ||
        entry.unsupportedReason !== undefined ||
        id === state.environmentId ||
        (environmentId && id !== environmentId)
      )
        continue;
      for (const route of connectionRoutes(entry)) {
        if (route.target._tag !== "BearerConnectionTarget") continue;
        const base = routeHttpBaseUrl(route);
        if (!base) continue;
        const endpoint = new URL(base);
        if (
          url.origin === endpoint.origin &&
          url.pathname.startsWith(`${endpoint.pathname.replace(/\/+$/, "")}/`)
        )
          return false;
      }
    }
    throw failure();
  };
  const fetchAsset: typeof globalThis.fetch = async (input, init) => {
    usesNativeAssetTransport(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    );
    return fetchEnvironment(input, init);
  };
  return {
    get directOnly() {
      return directOnly;
    },
    activateHost,
    fetch: fetchNative,
    fetchEnvironment,
    usesNativeAssetTransport,
    fetchAsset,
    httpLayer: layerRemoteHttpClient(fetchEnvironment),
    createSocket,
    getCachedMedia,
    download: ((url, options) =>
      (peerFor(url)?.download ?? download)(url, options)) as typeof download,
    upload: ((url, file, options) =>
      (peerFor(url)?.upload ?? upload)(url, file, options)) as typeof upload,
    pairedTargets: (): ReadonlyArray<PrimaryConnectionTarget> =>
      Array.from(peers.values(), (peer) => peer.primaryTarget()),
    updateHost,
    subscribeWakeups(listener: () => void): () => void {
      if (disposed) return () => undefined;
      wakeups.add(listener);
      return () => {
        wakeups.delete(listener);
      };
    },
    getHostState: () => state,
    nativeSessionForEnvironment,
    prepareSurface,
    preparePreviewSurface: async (session: MagpieSessionHandle) => {
      if (!current(layerHandle)) throw cancelled();
      if (current(session)) return preparePreviewSurface(session);
      for (const peer of peers.values()) {
        const target = peer.getHostState();
        if (target.hostId === session.hostId && target.generation === session.generation) {
          return peer.preparePreviewSurface(session);
        }
      }
      throw cancelled();
    },
    openHostSettings: async () => {
      if (directOnly || disposed || suspended) throw cancelled();
      await bridge.requestHostAction({ kind: "openHostSettings" });
    },
    isActive: () => !disposed && !suspended,
    primaryTarget: () =>
      new PrimaryConnectionTarget({
        environmentId: EnvironmentId.make(state.environmentId),
        label: state.hostLabel,
        httpBaseUrl: state.httpBaseUrl,
        wsBaseUrl: state.wsUrl,
        nativeSession: handle(),
      }),
    capabilitiesLayer: Layer.mergeAll(
      Layer.succeed(ClientCapabilities.PrimaryEnvironmentAuth, { bearerToken: Effect.succeedNone }),
      Layer.succeed(ClientCapabilities.CloudSession, {
        identity: Effect.succeedNone,
        clerkToken: Effect.fail(
          new ConnectionBlockedError({
            reason: "unsupported",
            detail: "Native sessions use the paired Magpie host.",
          }),
        ),
      }),
      Layer.succeed(ClientCapabilities.RelayDeviceIdentity, { deviceId: Effect.succeedNone }),
    ),
    socketLayer: Layer.effect(
      Socket.WebSocketConstructor,
      Effect.map(Socket.WebSocketConstructor, (openDirect) => (url, options) => {
        const peer = peerFor(url);
        if (peer) {
          if (options !== undefined && !Array.isArray(options) && typeof options !== "string")
            throw failure();
          return peer.createSocket(url, options);
        }
        if (directOnly) throw cancelled();
        if (!isNativeUrl(url, true)) return openDirect(url, options);
        if (options !== undefined && !Array.isArray(options) && typeof options !== "string")
          throw failure();
        return createSocket(url, options);
      }),
    ),
    get dictation() {
      return dictation;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const peer of peers.values()) peer.dispose();
      peers.clear();
      cancelAll();
      for (const sub of subscriptions) sub.remove();
      subscriptions.clear();
      wakeups.clear();
    },
  };
}
