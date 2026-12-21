import { describe, expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import {
  BearerConnectionProfile,
  BearerConnectionTarget,
} from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts";
import * as Socket from "effect/socket/Socket";
import { createMagpieNativeTransport, magpieHostState } from "./magpieNativeTransport";
import { createMagpieEmbedConfig } from "./magpieEmbedConfig";
import { magpieEmbedForEnvironment } from "../features/threads/MagpieEmbedContext";
import { attachMagpieSessionTransport, getCachedMedia } from "./magpieSession";
import { prepareThreadDetailsSurface } from "../features/threads/magpieThreadDetailsWebViewBridge";
import type {
  MagpieBridgeEvents,
  MagpieBridgeFetchRequest,
  MagpieBridgeFetchResponse,
  MagpieBridgeWSRequest,
  MagpieNativeRequestInit,
  MagpieHostInitialProps,
  MagpieOmniBridge,
} from "../native/magpieBridge";

const initial: MagpieHostInitialProps = {
  embeddedMode: "magpie-omni",
  hostId: "paired-host",
  environmentId: "native-env",
  hostLabel: "Native",
  httpBaseUrl: "https://host.invalid/t3-local/",
  wsUrl: "wss://host.invalid/t3-local/ws",
  generation: 1,
  permissions: { readOnly: false, actions: true, terminal: false },
  bottomTabInset: 0,
};
function deferred<A>() {
  let resolve!: (value: A) => void;
  const promise = new Promise<A>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function harness() {
  const listeners = new Map<keyof MagpieBridgeEvents, Set<(value: unknown) => void>>();
  const calls: MagpieBridgeFetchRequest[] = [];
  const response = deferred<MagpieBridgeFetchResponse>();
  const bridge = {
    prepareWebSurface: vi.fn(async () => ({ url: "http://127.0.0.1:1234/__magpie_enter/fixture" })),
    getHostState: vi.fn(async () => initial),
    fetch: vi.fn((request: MagpieBridgeFetchRequest) => {
      calls.push(request);
      return response.promise;
    }),
    cancelFetch: vi.fn(async () => undefined),
    downloadToTempFile: vi.fn(async (request) => ({
      ...request,
      fileUri: "file:///temporary/image",
      byteLength: 12,
    })),
    uploadFromFile: vi.fn(async (request) => ({
      ...request,
      status: 200,
      headers: {},
      bodyBase64: "",
    })),
    wsOpen: vi.fn(async (_request: MagpieBridgeWSRequest) => undefined),
    wsSend: vi.fn(async () => undefined),
    wsClose: vi.fn(async () => undefined),
    dictationStart: vi.fn(async () => undefined),
    dictationStop: vi.fn(async () => undefined),
    dictationCancel: vi.fn(async () => undefined),
    notifyRouteChanged: vi.fn(async () => undefined),
    notifyFirstPaint: vi.fn(async () => undefined),
    requestHostAction: vi.fn(async () => undefined),
    addListener(name, listener) {
      const set = listeners.get(name) ?? new Set();
      const wrapped = listener as (value: unknown) => void;
      set.add(wrapped);
      listeners.set(name, set);
      return {
        remove: () => {
          set.delete(wrapped);
        },
      };
    },
  } satisfies MagpieOmniBridge;
  const emit = <K extends keyof MagpieBridgeEvents>(name: K, value: MagpieBridgeEvents[K]) => {
    for (const listener of listeners.get(name) ?? []) listener(value);
  };
  return {
    bridge,
    calls,
    response,
    emit,
    listeners,
    transport: createMagpieNativeTransport(bridge, initial),
  };
}
const settle = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

describe("Magpie native transport", () => {
  const peer = {
    ...initial,
    hostId: "paired-cloud",
    environmentId: "cloud-env",
    hostLabel: "Cloud",
    httpBaseUrl: "https://cloud.invalid/t3-local/",
    wsUrl: "wss://cloud.invalid/t3-local/ws",
    generation: 3,
  };
  it("binds dictation to the selected verified host even during primary preview and role reversal", async () => {
    for (const [primary, secondary] of [
      [initial, peer],
      [peer, initial],
    ] as const) {
      const { bridge, emit } = harness();
      const host = {
        ...primary,
        generation: 1,
        permissions: { readOnly: true, actions: false, terminal: false },
        pairedHosts: [secondary],
        bottomTabInset: 49,
      };
      const transport = createMagpieNativeTransport(bridge, host, undefined, true);
      const config = createMagpieEmbedConfig(bridge, host, transport);
      expect(config.dictationAdapter).toBeFalsy();
      expect(config.hostId).toBeUndefined();
      const target = magpieEmbedForEnvironment(config, secondary.environmentId);
      const { hostId, environmentId, generation } = secondary;
      const request = { hostId, environmentId, generation, requestId: "speech" };
      expect(target).toMatchObject({ hostId, environmentId, generation, bottomTabInset: 49 });
      expect(target.onNotifyRouteChanged).toBeUndefined();
      const adapter = target.dictationAdapter!;
      const listener = vi.fn();
      const unsubscribe = adapter.subscribe(listener);
      await adapter.start({ requestId: request.requestId });
      expect(bridge.dictationStart).toHaveBeenCalledWith(request);
      emit("dictationEvent", { ...request, hostId: primary.hostId, type: "final" });
      emit("dictationEvent", { ...request, generation: generation + 1, type: "final" });
      emit("dictationEvent", { ...request, type: "partial", text: "draft" });
      expect(listener).toHaveBeenCalledOnce();
      const live = { ...primary, generation: 4, pairedHosts: [secondary] };
      transport.activateHost(live);
      const upgraded = createMagpieEmbedConfig(bridge, live, transport);
      expect(magpieEmbedForEnvironment(upgraded, environmentId).dictationAdapter).toBe(adapter);
      const direct = magpieEmbedForEnvironment(upgraded, "direct");
      expect(direct.hostId).toBeUndefined();
      expect(direct.dictationAdapter).toBeFalsy();
      expect(direct.permissions).toBeUndefined();
      const restricted = {
        ...live,
        pairedHosts: [{ ...secondary, generation: generation + 1, permissions: host.permissions }],
      };
      transport.activateHost(restricted);
      expect(bridge.dictationCancel).toHaveBeenCalledWith(request);
      const readOnly = createMagpieEmbedConfig(bridge, restricted, transport);
      expect(magpieEmbedForEnvironment(readOnly, environmentId).dictationAdapter).toBeFalsy();
      expect(readOnly.dictationAdapter).toBeTruthy();
      await expect(adapter.start({ requestId: "late" })).rejects.toThrow();
      emit("dictationEvent", { ...request, type: "final", text: "late" });
      expect(listener).toHaveBeenCalledOnce();
      unsubscribe();
      transport.dispose();
    }
  });
  it("pins a delegated details route to the peer and rejects late entries on removal", async () => {
    const { bridge, transport } = harness();
    transport.activateHost({ ...initial, pairedHosts: [peer] });
    const detach = attachMagpieSessionTransport(transport);
    try {
      const routePath = "/cloud-env/delegate%253Achild%3A1";
      const url = `http://127.0.0.1:4567/__magpie_enter/${"a".repeat(43)}?to=${encodeURIComponent(routePath)}`;
      bridge.prepareWebSurface.mockResolvedValueOnce({ url });
      const open = () =>
        prepareThreadDetailsSurface(peer.environmentId, "delegate%3Achild:1", peer);
      await expect(
        prepareThreadDetailsSurface(peer.environmentId, "other", initial),
      ).rejects.toThrow();
      await expect(open()).resolves.toBe(url);
      expect(bridge.prepareWebSurface).toHaveBeenCalledWith({
        hostId: peer.hostId,
        generation: peer.generation,
        routePath,
      });
      bridge.prepareWebSurface.mockResolvedValueOnce({
        url: url.replace("cloud-env", "native-env"),
      });
      await expect(open()).rejects.toThrow();
      const response = deferred<{ url: string }>();
      bridge.prepareWebSurface.mockReturnValueOnce(response.promise);
      const pending = open();
      transport.activateHost(initial);
      response.resolve({ url });
      await expect(pending).rejects.toThrow();
      await expect(open()).rejects.toThrow();
      expect(bridge.prepareWebSurface).toHaveBeenCalledTimes(3);
    } finally {
      detach();
      transport.dispose();
    }
  });
  it("keeps paired requests isolated from a primary preview and cancels them on removal", async () => {
    const { bridge, calls } = harness();
    const preview = {
      ...initial,
      permissions: { readOnly: true, actions: false, terminal: false },
      pairedHosts: [peer, peer, { ...peer, hostId: "duplicate" }],
    };
    const transport = createMagpieNativeTransport(bridge, preview, undefined, true);
    expect(transport.pairedTargets().map((target) => target.environmentId)).toEqual([
      peer.environmentId,
    ]);
    const url = peer.httpBaseUrl + "api/assets/sample";
    const wrongSession: MagpieNativeRequestInit = {
      magpieNativeSession: transport.primaryTarget().nativeSession!,
    };
    await expect(transport.fetchEnvironment(url, wrongSession)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(calls).toHaveLength(0);
    const pending = transport.fetchEnvironment(url);
    await settle();
    expect(calls[0]).toMatchObject({ hostId: peer.hostId, generation: peer.generation });
    transport.activateHost({ ...preview, pairedHosts: [] });
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await expect(transport.fetchEnvironment(url)).rejects.toMatchObject({ name: "AbortError" });
    expect(bridge.cancelFetch).toHaveBeenCalledOnce();
    transport.dispose();
  });
  it("routes only a live paired generation to the preview proxy", async () => {
    const { bridge, transport } = harness();
    transport.activateHost({ ...initial, pairedHosts: [peer] });
    const session = transport.pairedTargets()[0]!.nativeSession!;
    bridge.prepareWebSurface.mockResolvedValueOnce({
      url: `http://127.0.0.1:4567/__magpie_enter/${"a".repeat(43)}?to=/__magpie_preview_stream`,
    });
    await expect(transport.preparePreviewSurface(session)).resolves.toMatchObject({
      documentUrl: "http://127.0.0.1:4567/__magpie_preview_stream",
    });
    expect(bridge.prepareWebSurface).toHaveBeenCalledWith({
      ...session,
      routePath: "/__magpie_preview_stream",
    });
    transport.activateHost({ ...initial, pairedHosts: [{ ...peer, generation: 4 }] });
    await expect(transport.preparePreviewSurface(session)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(bridge.prepareWebSurface).toHaveBeenCalledOnce();
    transport.dispose();
  });
  it("passes stable media keys and discards lookups after a host change", async () => {
    const { transport, bridge } = harness();
    const cacheKey = "t3-attachment:fixture";
    expect(await transport.getCachedMedia(cacheKey)).toBeNull();
    const media = { fileUri: "file:///cache/image", byteLength: 12 };
    const lookup = vi.fn(async () => media);
    Object.assign(bridge, { getCachedMedia: lookup });
    expect(await transport.getCachedMedia(cacheKey)).toEqual(media);
    expect(lookup).toHaveBeenCalledWith({ hostId: initial.hostId, generation: 1, cacheKey });
    await transport.download(`${initial.httpBaseUrl}api/assets/image`, { cacheKey });
    expect(bridge.downloadToTempFile).toHaveBeenCalledWith(expect.objectContaining({ cacheKey }));
    const pending = transport.getCachedMedia(cacheKey);
    transport.activateHost({ ...initial, generation: 2 });
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
  it("looks up the selected peer's media and rejects a late hit after removal", async () => {
    const { transport, bridge } = harness();
    const detach = attachMagpieSessionTransport(transport);
    const lookup = vi.fn(async () => ({ fileUri: "file:///cache/peer.png", byteLength: 12 }));
    Object.assign(bridge, { getCachedMedia: lookup });
    const environment = EnvironmentId.make(peer.environmentId);
    try {
      transport.activateHost({ ...initial, pairedHosts: [peer] });
      expect(await getCachedMedia("fixture", environment)).toBe("file:///cache/peer.png");
      expect(lookup).toHaveBeenCalledWith({
        hostId: peer.hostId,
        generation: peer.generation,
        cacheKey: "fixture",
      });
      const pending = getCachedMedia("fixture", environment);
      transport.activateHost(initial);
      await expect(pending).rejects.toMatchObject({ name: "AbortError" });
      expect(await getCachedMedia("fixture", environment)).toBeNull();
      expect(lookup).toHaveBeenCalledTimes(2);
    } finally {
      detach();
      transport.dispose();
    }
  });
  it("only wakes the live surface for a matching host and generation", () => {
    const { transport, emit, listeners } = harness();
    const wake = vi.fn();
    const unsubscribe = transport.subscribeWakeups(wake);
    emit("hostStateChanged", { ...initial, hostId: "other" });
    expect(wake).not.toHaveBeenCalled();
    emit("hostStateChanged", initial);
    expect(wake).toHaveBeenCalledOnce();
    unsubscribe();
    emit("hostStateChanged", initial);
    expect(wake).toHaveBeenCalledOnce();
    expect(listeners.get("hostStateChanged")?.size).toBe(1);

    const stop = transport.subscribeWakeups(wake);
    emit("hostStateChanged", null);
    emit("hostStateChanged", initial);
    emit("hostStateChanged", { ...initial, generation: 2 });
    emit("hostStateChanged", initial);
    expect(wake).toHaveBeenCalledOnce();
    transport.dispose();
    expect(listeners.get("hostStateChanged")?.size).toBe(0);
    stop();
    emit("hostStateChanged", { ...initial, generation: 2 });
    expect(wake).toHaveBeenCalledOnce();
  });

  it("preserves explicit ranges and validators for the native file task", async () => {
    const { transport, bridge } = harness();
    await transport.download(`${initial.httpBaseUrl}api/assets/fixture`, {
      headers: { Range: "bytes=1-12", "If-Range": '"revision"' },
      suggestedFilename: "document.pdf",
    });
    expect(bridge.downloadToTempFile).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: { range: "bytes=1-12", "if-range": '"revision"' },
        suggestedFilename: "document.pdf",
      }),
    );
    transport.dispose();
  });

  it.each(["upload", "download"] as const)(
    "scopes %s progress to a live generation and operation",
    async (direction) => {
      const { transport, bridge, emit } = harness();
      const url = `${initial.httpBaseUrl}api/assets/fixture`;
      const onProgress = vi.fn();
      const controller = new AbortController();
      const options = { onProgress, signal: controller.signal, suggestedFilename: "archive.zip" };
      const pending =
        direction === "download"
          ? transport.download(url, options)
          : transport.upload(url, "file:///tmp/archive.zip", options);
      await Promise.resolve();
      const request =
        direction === "download"
          ? bridge.downloadToTempFile.mock.calls[0]![0]
          : bridge.uploadFromFile.mock.calls[0]![0];
      const counters = {
        bytesTransferred: 3 * 1024 ** 3,
        totalBytes: 5 * 1024 ** 3,
        bytesPerSecond: 12_000_000,
      };
      const event = { ...request, direction, ...counters };
      emit("transferProgress", { ...event, generation: initial.generation + 1 });
      emit("transferProgress", { ...event, requestId: "unrelated" });
      emit("transferProgress", {
        ...event,
        direction: direction === "upload" ? "download" : "upload",
      });
      emit("transferProgress", event);
      expect(onProgress).toHaveBeenCalledWith(counters);
      controller.abort();
      await expect(pending).rejects.toMatchObject({ name: "AbortError" });
      expect(bridge.cancelFetch).toHaveBeenCalledWith(request.requestId);
      emit("transferProgress", event);
      expect(onProgress).toHaveBeenCalledTimes(1);
      transport.dispose();
    },
  );
  it("uses a distinct environment identity until the server reports its name and opens host settings", async () => {
    const { bridge, transport } = harness();
    for (const hostLabel of ["", "  T3 Code  "]) {
      expect(magpieHostState({ ...initial, hostLabel }).hostLabel).toBe(initial.environmentId);
    }
    expect(transport.primaryTarget().label).toBe("Native");
    await transport.openHostSettings();
    expect(bridge.requestHostAction).toHaveBeenCalledWith({ kind: "openHostSettings" });
    transport.dispose();
  });
  it("prepares an isolated PreviewStreamWebView entry per viewer without forwarding native credentials", async () => {
    const { bridge, transport } = harness();
    const session = transport.primaryTarget().nativeSession!;
    const entry = (letter: string) =>
      `http://127.0.0.1:4567/__magpie_enter/${letter.repeat(43)}?to=/__magpie_preview_stream`;
    bridge.prepareWebSurface
      .mockResolvedValueOnce({ url: entry("a") })
      .mockResolvedValueOnce({ url: entry("b") });
    const player = await transport.preparePreviewSurface(session);
    const full = await transport.preparePreviewSurface(session);
    expect(player.uri).not.toBe(full.uri);
    expect(player.documentUrl).toBe("http://127.0.0.1:4567/__magpie_preview_stream");
    expect(player.access).toEqual({
      httpBase: "http://127.0.0.1:4567/api/preview-stream",
      wsBase: "ws://127.0.0.1:4567/api/preview-stream",
      credentials: true,
      query: {},
    });
    expect(bridge.prepareWebSurface).toHaveBeenCalledWith({
      ...session,
      routePath: "/__magpie_preview_stream",
    });
    const download = `${player.access.httpBase}/download?threadId=t&tabId=a&id=f`;
    expect(player.fileUrl(download, "download")).toBe(
      `${initial.httpBaseUrl}api/preview-stream/download?threadId=t&tabId=a&id=f`,
    );
    expect(() => player.fileUrl(download, "upload")).toThrow();
    expect(() => player.fileUrl(`${download}&id=other`, "download")).toThrow();
    expect(() => player.fileUrl(download.replace("id=f", "unknown=f"), "download")).toThrow();
    const upload = `${full.access.httpBase}/upload?threadId=t&tabId=a&chooser=f`;
    await transport.upload(full.fileUrl(upload, "upload"), "file:///temporary/chooser");
    expect(bridge.uploadFromFile).toHaveBeenCalledWith(
      expect.objectContaining({
        ...session,
        url: `${initial.httpBaseUrl}api/preview-stream/upload?threadId=t&tabId=a&chooser=f`,
      }),
    );
    expect(() =>
      player.fileUrl(download.replace("127.0.0.1", "foreign.invalid"), "download"),
    ).toThrow();
    for (const url of [
      entry("c") + "&extra=1",
      entry("d").replace("127.0.0.1", "foreign.invalid"),
      entry("e").replace("__magpie_preview_stream", "other"),
    ]) {
      bridge.prepareWebSurface.mockResolvedValueOnce({ url });
      await expect(transport.preparePreviewSurface(session)).rejects.toThrow();
    }
    const pending = deferred<{ url: string }>();
    bridge.prepareWebSurface.mockReturnValueOnce(pending.promise);
    const opening = transport.preparePreviewSurface(session);
    transport.updateHost({ ...initial, generation: 2 });
    pending.resolve({ url: entry("f") });
    await expect(opening).rejects.toThrow();
    await expect(transport.preparePreviewSurface(session)).rejects.toThrow();
    expect(() => player.fileUrl(download, "download")).toThrow();
    transport.dispose();
  });
  it("denies all pinned operations in the direct-only launch preview", async () => {
    const { bridge, transport: original } = harness();
    original.dispose();
    const transport = createMagpieNativeTransport(bridge, initial, undefined, true);
    const remote = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("direct"));
    try {
      await expect(
        transport.fetchEnvironment(initial.httpBaseUrl + "api/assets/a"),
      ).rejects.toThrow();
      expect(() => transport.createSocket(initial.wsUrl)).toThrow();
      await expect(transport.dictation.start("request")).rejects.toThrow();
      await expect(
        transport.fetchEnvironment("https://cloud.invalid/", { method: "POST" }),
      ).rejects.toThrow();
      expect(bridge.fetch).not.toHaveBeenCalled();
      expect(bridge.wsOpen).not.toHaveBeenCalled();
      expect(bridge.dictationStart).not.toHaveBeenCalled();
      expect(remote).not.toHaveBeenCalled();
      const wake = vi.fn(() => transport.primaryTarget());
      transport.subscribeWakeups(wake);
      const next = {
        ...initial,
        generation: 2,
        hostLabel: "Live",
        httpBaseUrl: "https://new.invalid/",
        wsUrl: "wss://new.invalid/ws",
      };
      transport.activateHost(next);
      expect(transport.directOnly).toBe(false);
      expect(wake).toHaveBeenCalledOnce();
      expect(wake.mock.results[0]?.value).toMatchObject({
        label: "Live",
        nativeSession: { generation: 2 },
      });
      expect(() => transport.activateHost(initial)).toThrow();
      expect(() => transport.activateHost({ ...next, environmentId: "different" })).toThrow();
      await expect(transport.fetchEnvironment(initial.httpBaseUrl)).rejects.toThrow();
      expect(remote).not.toHaveBeenCalled();
      transport.createSocket(next.wsUrl).close();
      expect(bridge.wsOpen).toHaveBeenCalledOnce();
    } finally {
      remote.mockRestore();
      transport.dispose();
    }
  });
  it("limits direct media to enabled bearer routes and their own environment", async () => {
    const { bridge, transport: original } = harness();
    original.dispose();
    const cloud = EnvironmentId.make("cloud");
    const native = EnvironmentId.make(initial.environmentId);
    const target = new BearerConnectionTarget({
      environmentId: cloud,
      connectionId: "direct",
      label: "Cloud",
    });
    const profile = Option.some(
      new BearerConnectionProfile({
        environmentId: cloud,
        connectionId: "direct",
        label: "Cloud",
        httpBaseUrl: "https://cloud.invalid/t3/",
        wsBaseUrl: "wss://cloud.invalid/t3/",
      }),
    );
    const entries = new Map([[cloud, { target, profile, enabled: true }]]);
    const transport = createMagpieNativeTransport(bridge, initial, () => ({
      entries,
      isReady: true,
    }));
    try {
      const remote = "https://cloud.invalid/t3/api/assets/image";
      expect(transport.usesNativeAssetTransport(remote, cloud)).toBe(false);
      expect(
        transport.usesNativeAssetTransport(initial.httpBaseUrl + "api/assets/image", native),
      ).toBe(true);
      expect(() => transport.usesNativeAssetTransport(remote, native)).toThrow();
      expect(() =>
        transport.usesNativeAssetTransport(initial.httpBaseUrl + "api/assets/image", cloud),
      ).toThrow();
      expect(() =>
        transport.usesNativeAssetTransport("https://cloud.invalid/t3-extra/api/assets/image"),
      ).toThrow();
      expect(() =>
        transport.usesNativeAssetTransport("https://unknown.invalid/t3/api/assets/image"),
      ).toThrow();
      entries.set(cloud, { target, profile, enabled: false });
      await expect(transport.fetchAsset(remote)).rejects.toThrow();
      expect(bridge.fetch).not.toHaveBeenCalled();
    } finally {
      transport.dispose();
    }
  });
  it.effect("isolates the pinned host from direct HTTPS and WSS across a generation change", () => {
    const { transport, bridge } = harness();
    const remote = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("remote"));
    const directSocket = vi.fn(() => ({}) as WebSocket);
    return Effect.gen(function* () {
      bridge.fetch.mockImplementation(async (request) => ({
        ...request,
        status: 200,
        headers: {},
        bodyBase64: btoa("native"),
      }));
      const handle: MagpieNativeRequestInit = {
        magpieNativeSession: transport.primaryTarget().nativeSession!,
      };
      const pinned = initial.httpBaseUrl + "api/assets/a";
      const cloud = "https://cloud.invalid/api/assets/a";
      const fetchEnvironment = transport.fetchEnvironment;
      yield* Effect.promise(async () => {
        expect(await (await fetchEnvironment(pinned, handle)).text()).toBe("native");
        expect(
          await (
            await fetchEnvironment(cloud, { headers: { authorization: "Bearer fixture" } })
          ).text(),
        ).toBe("remote");
        expect(remote).toHaveBeenCalledWith(
          cloud,
          expect.objectContaining({
            credentials: "omit",
            redirect: "error",
            headers: { authorization: "Bearer fixture" },
          }),
        );
        await expect(fetchEnvironment(cloud, handle)).rejects.toThrow();
        await expect(fetchEnvironment("https://host.invalid/outside")).rejects.toThrow();
        await expect(fetchEnvironment("http://cloud.invalid/")).rejects.toThrow();
        await expect(
          fetchEnvironment(pinned, { headers: { authorization: "Bearer fixture" } }),
        ).rejects.toThrow();
      });
      const open = yield* Socket.WebSocketConstructor.pipe(
        Effect.provide(
          transport.socketLayer.pipe(
            Layer.provide(Layer.succeed(Socket.WebSocketConstructor, directSocket)),
          ),
        ),
      );
      open(initial.wsUrl);
      open("wss://cloud.invalid/ws", ["rpc"]);
      expect(() => open("ws://cloud.invalid/ws")).toThrow();
      expect(() => open("wss://host.invalid/other/ws")).toThrow();
      expect(directSocket).toHaveBeenCalledExactlyOnceWith("wss://cloud.invalid/ws", ["rpc"]);
      expect(bridge.wsOpen).toHaveBeenCalledOnce();
      transport.updateHost({ ...initial, generation: 2 });
      expect(() => open("wss://cloud.invalid/ws")).toThrow();
      yield* Effect.promise(() =>
        expect(fetchEnvironment(cloud)).rejects.toMatchObject({ name: "AbortError" }),
      );
      expect(remote).toHaveBeenCalledOnce();
      expect(bridge.fetch).toHaveBeenCalledOnce();
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          transport.dispose();
          remote.mockRestore();
        }),
      ),
    );
  });
  it("passes only a handle, strips response cookies and never falls back to global fetch", async () => {
    const h = harness();
    const remote = vi.spyOn(globalThis, "fetch");
    const pending = h.transport.fetch(
      "https://host.invalid/t3-local/api/assets/image?signature=signed",
    );
    await settle();
    const request = h.calls[0]!;
    h.response.resolve({
      requestId: request.requestId,
      hostId: initial.hostId,
      generation: 1,
      status: 200,
      headers: {
        "content-type": "text/plain",
        "set-cookie": "synthetic-private=synthetic",
        location: "https://other.invalid/?token=synthetic",
      },
      bodyBase64: btoa("ok"),
    });
    const result = await pending;
    expect(await result.text()).toBe("ok");
    expect(result.headers.has("set-cookie")).toBe(false);
    expect(result.headers.has("location")).toBe(false);
    expect(request).toMatchObject({ hostId: initial.hostId, generation: 1, method: "GET" });
    expect(request.headers).not.toHaveProperty("authorization");
    expect(remote).not.toHaveBeenCalled();
    remote.mockRestore();
    h.transport.dispose();
  });
  it("cancels fetch on generation switch and drops a late successful response", async () => {
    const h = harness();
    const pending = h.transport.fetch("https://host.invalid/t3-local/api/assets/a");
    const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await settle();
    const request = h.calls[0]!;
    h.emit("hostStateChanged", {
      ...initial,
      generation: 2,
      httpBaseUrl: "https://host.invalid/t3-cloud/",
      wsUrl: "wss://host.invalid/t3-cloud/ws",
    });
    await rejected;
    expect(h.bridge.cancelFetch).toHaveBeenCalledWith(request.requestId);
    h.response.resolve({
      ...request,
      generation: 1,
      status: 200,
      headers: {},
      bodyBase64: btoa("old"),
    });
    await settle();
    expect(h.transport.getHostState().generation).toBe(2);
    expect(h.transport.primaryTarget().nativeSession).toEqual({
      hostId: initial.hostId,
      generation: 2,
    });
    h.transport.dispose();
  });
  it("propagates AbortSignal and sanitizes native errors", async () => {
    const h = harness();
    const signal = new AbortController();
    const pending = h.transport.fetch("https://host.invalid/t3-local/api/assets/a", {
      signal: signal.signal,
    });
    await settle();
    const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
    signal.abort();
    await rejected;
    expect(h.bridge.cancelFetch).toHaveBeenCalledTimes(1);
    h.transport.dispose();
    const other = harness();
    other.bridge.fetch.mockImplementation(() =>
      Promise.reject(new Error("secret-token-private-cookie")),
    );
    await expect(
      other.transport.fetch("https://host.invalid/t3-local/api/assets/a"),
    ).rejects.toThrow("Native session operation failed.");
    other.transport.dispose();
  });
  it("rejects stale fetch handles even for the same host and prefix", async () => {
    const h = harness();
    h.transport.updateHost({ ...initial, generation: 2 });
    const init: MagpieNativeRequestInit = {
      magpieNativeSession: { hostId: initial.hostId, generation: 1 },
    };
    await expect(
      h.transport.fetch("https://host.invalid/t3-local/api/assets/a", init),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(h.bridge.fetch).not.toHaveBeenCalled();
    h.transport.dispose();
  });
  it("rejects cross-host, prefix escapes and JS credentials before calling native", async () => {
    const h = harness();
    for (const url of [
      "https://other.invalid/t3-local/a",
      "https://host.invalid/t3-cloud/a",
      "https://host.invalid/t3-local/a?token=synthetic",
      "https://host.invalid/t3-local/a%2fb",
    ])
      await expect(h.transport.fetch(url)).rejects.toThrow();
    for (const name of ["authorization", "cookie", "dpop"])
      await expect(
        h.transport.fetch("https://host.invalid/t3-local/api/assets/a", {
          headers: { [name]: "synthetic-private" },
        }),
      ).rejects.toThrow();
    expect(h.bridge.fetch).not.toHaveBeenCalled();
    h.transport.dispose();
  });
  it("preserves delegated thread escapes on all four audited read routes with and without a prefix", async () => {
    for (const prefix of ["", "/t3-local"]) {
      const h = harness();
      h.transport.updateHost({
        ...initial,
        generation: 2,
        httpBaseUrl: "https://host.invalid" + prefix + "/",
        wsUrl: "wss://host.invalid" + prefix + "/ws",
      });
      h.bridge.fetch.mockImplementation(async (request) => ({
        ...request,
        status: 200,
        headers: {},
        bodyBase64: "",
      }));
      for (const suffix of ["", "/history", "/transcript", "/bounded"]) {
        for (const method of ["GET", "HEAD"]) {
          const url =
            "https://host.invalid" +
            prefix +
            "/api/orchestration/threads/thread%3Adelegated-task%3Acommand%253Amcp%253Aabc" +
            suffix;
          await h.transport.fetch(url, { method });
          expect(h.bridge.fetch).toHaveBeenLastCalledWith(expect.objectContaining({ url, method }));
        }
      }
      h.transport.dispose();
    }
  });
  it("rejects unsafe escape layers, invalid IDs, unaudited routes and websocket exceptions", async () => {
    const h = harness();
    h.bridge.fetch.mockImplementation(async (request) => ({
      ...request,
      status: 200,
      headers: {},
      bodyBase64: "",
    }));
    const root = "https://host.invalid/t3-local/api/orchestration/threads/";
    for (const segment of [
      "a%252f",
      "a%255C",
      "a%252e",
      "a%2500",
      "a%2525",
      "%",
      "%ZZ",
      "%25",
      "%25ZZ",
      "..",
      ".",
      "a%253F",
      "a%2523",
      "a%251f",
      "a%257f",
      "a%25C0%25AF",
      "a%2f",
      "a%5c",
      "a%00",
      "a%2e",
    ]) {
      await expect(h.transport.fetch(root + segment + "/history")).rejects.toThrow();
    }
    for (const path of [
      "/api/projects/a%253Ab",
      "/api/orchestration/threads/a%253Ab/other",
      "/api/orchestration/threads/a%253Ab/history?token=synthetic",
    ]) {
      await expect(h.transport.fetch("https://host.invalid/t3-local" + path)).rejects.toThrow();
    }
    expect(() =>
      h.transport.createSocket(
        "wss://host.invalid/t3-local/api/orchestration/threads/a%253Ab/history",
      ),
    ).toThrow();
    expect(h.bridge.fetch).not.toHaveBeenCalled();
    expect(h.bridge.wsOpen).not.toHaveBeenCalled();
    h.transport.dispose();
  });
  it("cancels WSS and dictation and discards old generation events", async () => {
    const h = harness();
    const messages: string[] = [];
    const words: string[] = [];
    const socket = h.transport.createSocket(initial.wsUrl);
    socket.addEventListener("message", (event) => messages.push(String(event.data)));
    const request = h.bridge.wsOpen.mock.calls[0]![0];
    h.emit("wsOpen", request);
    expect(socket.readyState).toBe(1);
    socket.send('{"_tag":"Ping"}');
    expect(h.bridge.wsSend).toHaveBeenCalledWith(request.socketId, '{"_tag":"Ping"}', false);
    socket.send(new Uint8Array([0, 1, 255]));
    expect(h.bridge.wsSend).toHaveBeenCalledWith(request.socketId, "AAH/", true);
    h.emit("wsMessage", { ...request, data: "current", isBinary: false });
    h.transport.dictation.subscribe((event) => words.push(event.text ?? ""));
    await h.transport.dictation.start("speech", "en-US");
    h.emit("dictationEvent", {
      requestId: "speech",
      hostId: initial.hostId,
      generation: 1,
      type: "partial",
      text: "current",
    });
    h.emit("hostStateChanged", { ...initial, generation: 2 });
    h.emit("wsMessage", { ...request, data: "late", isBinary: false });
    h.emit("dictationEvent", {
      requestId: "speech",
      hostId: initial.hostId,
      generation: 1,
      type: "final",
      text: "late",
    });
    expect(messages).toEqual(["current"]);
    expect(words).toEqual(["current"]);
    expect(socket.readyState).toBe(3);
    expect(h.bridge.wsClose).toHaveBeenCalled();
    expect(h.bridge.dictationCancel).toHaveBeenCalledWith({
      hostId: initial.hostId,
      environmentId: initial.environmentId,
      generation: initial.generation,
      requestId: "speech",
    });
    h.transport.dispose();
  });
  it("routes file operations through native and cancels downloads", async () => {
    const h = harness();
    expect(
      (await h.transport.download("https://host.invalid/t3-local/api/assets/a")).fileUri,
    ).toMatch(/^file:/);
    await h.transport.upload(
      "https://host.invalid/t3-local/api/attachments/a",
      "file:///temporary/upload",
      { mimeType: "image/png" },
    );
    expect(h.bridge.uploadFromFile).toHaveBeenCalled();
    const late = deferred<Awaited<ReturnType<MagpieOmniBridge["downloadToTempFile"]>>>();
    h.bridge.downloadToTempFile.mockImplementation(() => late.promise);
    const pending = h.transport.download("https://host.invalid/t3-local/api/assets/a");
    await settle();
    const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
    h.transport.dispose();
    await rejected;
    expect(h.bridge.cancelFetch).toHaveBeenCalled();
  });
  it("projects initial props onto the frozen allowlist", () => {
    const value = magpieHostState({
      ...initial,
      token: "synthetic-private",
      cookie: "synthetic-private",
    } as MagpieHostInitialProps);
    expect(JSON.stringify(value)).not.toMatch(/token|cookie|synthetic-private/);
    expect(value).toEqual(initial);
  });
});

it("invalidates immediately while a new host is being verified", async () => {
  const h = harness();
  const pending = h.transport.fetch("https://host.invalid/t3-local/api/assets/a");
  const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
  await settle();
  h.emit("hostStateChanged", null);
  await rejected;
  expect(h.transport.isActive()).toBe(false);
  await expect(
    h.transport.fetch("https://host.invalid/t3-local/api/assets/b"),
  ).rejects.toMatchObject({ name: "AbortError" });
  h.emit("hostStateChanged", { ...initial, generation: 2 });
  expect(h.transport.isActive()).toBe(true);
  h.transport.dispose();
});

it("drops a native response with a stale generation even before any host event", async () => {
  const h = harness();
  const pending = h.transport.fetch("https://host.invalid/t3-local/api/assets/a");
  const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
  await settle();
  const request = h.calls[0]!;
  h.response.resolve({
    requestId: request.requestId,
    hostId: initial.hostId,
    generation: 0,
    status: 200,
    headers: {},
    bodyBase64: btoa("stale"),
  });
  await rejected;
  h.transport.dispose();
});
it("cancels an upload when its host is invalidated", async () => {
  const h = harness();
  const late = deferred<Awaited<ReturnType<typeof h.bridge.uploadFromFile>>>();
  h.bridge.uploadFromFile.mockImplementation(() => late.promise);
  const pending = h.transport.upload(
    "https://host.invalid/t3-local/api/attachments/a",
    "file:///temporary/a",
  );
  const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
  await settle();
  h.emit("hostStateChanged", null);
  await rejected;
  expect(h.bridge.cancelFetch).toHaveBeenCalled();
  h.transport.dispose();
});

it("passes UTF-8 bodyText without base64 decoding and retains binary fallback", async () => {
  for (const body of [
    { bodyBase64: "not valid base64!", bodyText: '{"text":"\u4f60\u597d"}' },
    { bodyBase64: btoa(String.fromCharCode(0, 128, 255)) },
  ]) {
    const h = harness();
    const pending = h.transport.fetch("https://host.invalid/t3-local/api/orchestration/threads");
    await settle();
    h.response.resolve({ ...h.calls[0]!, status: 200, headers: {}, ...body });
    const response = await pending;
    if ("bodyText" in body) expect(await response.text()).toBe(body.bodyText);
    else expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([0, 128, 255]);
    h.transport.dispose();
  }
});
