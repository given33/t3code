import {
  AuthFilesystemReadScope,
  AuthOrchestrationReadScope,
  EnvironmentId,
  TurnItemId,
  ThreadId,
  type AuthSessionState,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it } from "@effect/vitest";
import { beforeEach, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  session: null as Pick<AuthSessionState, "authenticated" | "scopes"> | null,
  phase: "connected" as "connected" | "offline",
  assetAtom: {},
  mint: vi.fn(),
  assetQuery: vi.fn(),
  executeQuery: vi.fn(),
  preparedConnectionAtom: null as unknown,
  sessionAtom: null as unknown,
  media: vi.fn(),
  localize: vi.fn(),
  imagePath: vi.fn(),
  fileSize: 100,
  fileAge: 0,
  readAtom: vi.fn(),
  embedded: false,
}));
vi.mock("../connection/magpieSession", () => ({
  getCachedMedia: state.media,
  localizeMagpieAssetUrl: state.localize,
  getMagpieSessionTransport: () =>
    state.embedded
      ? {
          isActive: () => true,
          nativeSessionForEnvironment: (id: string) =>
            id === "asset-environment" ? { state: { generation: 1, hostId: "host" } } : null,
          getHostState: () => ({
            environmentId: "asset-environment",
            generation: 1,
            hostId: "host",
          }),
        }
      : null,
}));
vi.mock("expo-image", () => ({ Image: { getCachePathAsync: state.imagePath } }));
vi.mock("expo-file-system", () => ({
  File: class {
    constructor(readonly uri: string) {}
    info() {
      return { exists: true, size: state.fileSize, modificationTime: Date.now() - state.fileAge };
    }
  },
}));

vi.mock("react", () => ({ useCallback: <A>(callback: A) => callback }));
vi.mock("@effect/atom-react", () => ({
  useAtomMount: () => undefined,
  useAtomSubscribe: () => undefined,
  useAtomValue: (atom: unknown) =>
    atom === state.assetAtom
      ? AsyncResult.success({ relativeUrl: "/api/assets/image.png", expiresAt: 1 })
      : (state.readAtom(atom) ?? AsyncResult.initial(false)),
}));
vi.mock("./session", () => ({
  environmentSession: {
    sessionStateAtom: () => state.sessionAtom,
    preparedConnectionValueAtom: () => state.preparedConnectionAtom,
  },
  usePreparedConnection: () => ({ _tag: "Some", value: { httpBaseUrl: "https://host.test" } }),
}));
vi.mock("./presentation", () => ({
  useEnvironmentPresentation: () => ({
    isReady: true,
    presentation: { connection: { phase: state.phase, error: null } },
  }),
}));
vi.mock("./query", () => ({
  useEnvironmentQuery: () => ({
    data: state.session ?? (state.embedded ? viewer : null),
    error: null,
  }),
}));
vi.mock("./projectClones", () => ({ environmentProjectCloneListAtom: () => null }));
vi.mock("../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../connection/catalog", () => ({
  environmentCatalog: { sessionGenerationAtom: () => null },
}));
vi.mock("@t3tools/client-runtime/state/assets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/state/assets")>()),
  createAssetEnvironmentAtoms: () => ({ createUrl: state.assetQuery }),
}));
vi.mock("@t3tools/client-runtime/state/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/state/runtime")>()),
  executeAtomQuery: state.executeQuery,
}));
vi.mock("./use-atom-query-runner", () => ({ useAtomQueryRunner: () => state.mint }));
vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  return { ...gt, useMessages: () => gt.mFallback };
});

import { nativeMediaKey, refreshAssetUrl, useAssetUrlState } from "./assets";
import { assetImageSource } from "../lib/assetImageSource";

const environmentId = EnvironmentId.make("asset-environment");
const threadId = ThreadId.make("asset-thread");
const resource = { _tag: "media-file", threadId, path: "/repo/image.png" } as const;
const viewer = {
  authenticated: true,
  sessionId: "viewer",
  permissions: [AuthOrchestrationReadScope, AuthFilesystemReadScope],
};

beforeEach(() => {
  state.embedded = false;
  state.media.mockReset();
  state.localize.mockReset().mockImplementation(async (url: string) => url);
  state.imagePath.mockReset().mockResolvedValue(null);
  state.fileSize = 100;
  state.fileAge = 0;
  state.sessionAtom = Atom.make(AsyncResult.success(viewer));
  state.preparedConnectionAtom = Atom.make({
    _tag: "Some",
    value: { httpBaseUrl: "https://host.test" },
  });
  state.executeQuery.mockReset().mockResolvedValue(
    AsyncResult.success({
      relativeUrl: "/api/assets/fresh/photo.png",
      expiresAt: Date.now() + 60_000,
    }),
  );
  state.readAtom.mockReset();
  state.session = null;
  state.phase = "connected";
  state.assetQuery.mockReset().mockReturnValue(state.assetAtom);
  state.mint
    .mockReset()
    .mockResolvedValue(AsyncResult.success({ relativeUrl: "/api/assets/image.png", expiresAt: 1 }));
});

it("reuses the authorized inline original for full-screen images and refetches an evicted file", async () => {
  const attachment = {
    _tag: "attachment",
    attachmentId: "saved",
    mimeType: "image/png",
    fileName: "photo.png",
  } as const;
  const inline = assetImageSource(
    environmentId,
    attachment,
    "https://host.test/api/assets/old/photo.png",
  );
  state.imagePath.mockResolvedValue("/cache/inline-original");
  expect(await refreshAssetUrl(environmentId, attachment, undefined, "photo.png")).toBe(
    "file:///cache/inline-original",
  );
  expect(state.imagePath).toHaveBeenCalledWith(inline.cacheKey);
  expect(state.executeQuery).toHaveBeenCalledOnce();
  state.fileSize = 0;
  expect(await refreshAssetUrl(environmentId, attachment, undefined, "photo.png")).toBe(
    "https://host.test/api/assets/fresh/photo.png",
  );
  state.fileSize = 1024;
  state.fileAge = 3_600_001;
  expect(await refreshAssetUrl(environmentId, attachment, undefined, "photo.png")).toBe(
    "https://host.test/api/assets/fresh/photo.png",
  );
});

it("never returns an original from a previous session or after cancellation", async () => {
  const asset = { _tag: "attachment", attachmentId: "saved" } as const;
  state.imagePath.mockImplementationOnce(async () => {
    state.sessionAtom = Atom.make(AsyncResult.success({ authenticated: true, sessionId: "other" }));
    return "file:///cache/previous";
  });
  expect(await refreshAssetUrl(environmentId, asset, undefined, "photo.png")).toBeNull();
  const controller = new AbortController();
  state.imagePath.mockImplementationOnce(async () => {
    controller.abort();
    return "file:///cache/other";
  });
  await expect(
    refreshAssetUrl(environmentId, asset, controller.signal, "photo.png"),
  ).rejects.toMatchObject({ name: "AbortError" });
});

it("requires a current revision and fresh authorization for a workspace image even with a cached original", async () => {
  state.imagePath.mockResolvedValue("/cache/revision");
  expect(await refreshAssetUrl(environmentId, resource, undefined, "Photo")).toBe(
    "https://host.test/api/assets/fresh/photo.png",
  );
  expect(state.imagePath).not.toHaveBeenCalled();
  state.executeQuery.mockResolvedValueOnce(
    AsyncResult.success({
      relativeUrl: "/api/assets/new/photo.png",
      expiresAt: Date.now() + 60_000,
      fileRevision: "1:2:100",
    }),
  );
  expect(await refreshAssetUrl(environmentId, resource, undefined, "Photo")).toBe(
    "file:///cache/revision",
  );
  state.executeQuery.mockRejectedValueOnce(new Error("revoked"));
  await expect(refreshAssetUrl(environmentId, resource, undefined, "Photo")).rejects.toThrow(
    "revoked",
  );
  expect(state.imagePath).toHaveBeenCalledOnce();
});

it("returns persistent immutable media before preparing a connection or minting a URL", async () => {
  state.embedded = true;
  state.media.mockResolvedValue("file:///cache/media");
  for (const asset of [
    { _tag: "attachment", attachmentId: "upload" },
    { _tag: "tool-output-image", threadId, itemId: TurnItemId.make("tool"), index: 0 },
  ] as const) {
    expect(await refreshAssetUrl(environmentId, asset)).toBe("file:///cache/media");
  }
  expect(state.media).toHaveBeenCalledTimes(2);
  expect(state.media.mock.calls[0]?.[0]).not.toBe(state.media.mock.calls[1]?.[0]);
  expect(state.assetQuery).not.toHaveBeenCalled();
});

it("recovers from a native cache read error without accepting a late download after reconnect", async () => {
  state.embedded = true;
  state.media.mockRejectedValue(new Error("cache unavailable"));
  state.localize.mockResolvedValueOnce("file:///tmp/fresh.png").mockImplementationOnce(async () => {
    state.preparedConnectionAtom = Atom.make({
      _tag: "Some",
      value: { httpBaseUrl: "https://new.test" },
    });
    return "file:///tmp/previous.png";
  });
  const asset = { _tag: "attachment", attachmentId: "saved" } as const;
  expect(await refreshAssetUrl(environmentId, asset)).toBe("file:///tmp/fresh.png");
  expect(await refreshAssetUrl(environmentId, asset)).toBeNull();
  expect(state.executeQuery).toHaveBeenCalledTimes(2);
});

it("reauthorizes a failed original and bypasses both native and Expo caches on retry", async () => {
  state.embedded = true;
  state.media.mockResolvedValue("file:///cache/invalid.png");
  state.localize.mockResolvedValue("file:///tmp/recovered.png");
  const attachment = { _tag: "attachment", attachmentId: "saved", mimeType: "image/png" } as const;
  expect(
    await refreshAssetUrl(environmentId, attachment, undefined, "old.png", undefined, true),
  ).toBe("file:///tmp/recovered.png");
  expect(state.media).not.toHaveBeenCalled();
  expect(state.executeQuery).toHaveBeenCalledOnce();
  expect(state.localize).toHaveBeenCalledWith(
    "https://host.test/api/assets/fresh/photo.png",
    undefined,
    "old.png",
    undefined,
    undefined,
    environmentId,
  );
  expect(state.imagePath).not.toHaveBeenCalled();
});

it("isolates native attachments by session and rejects a previous login's late cache hit", async () => {
  state.embedded = true;
  const attachment = { _tag: "attachment", attachmentId: "saved" } as const;
  state.media
    .mockImplementationOnce(async () => {
      state.sessionAtom = Atom.make(AsyncResult.success({ ...viewer, sessionId: "other" }));
      return "file:///cache/previous.png";
    })
    .mockResolvedValue("file:///cache/current.png");
  expect(await refreshAssetUrl(environmentId, attachment)).toBeNull();
  expect(await refreshAssetUrl(environmentId, attachment)).toBe("file:///cache/current.png");
  expect(state.media.mock.calls[0]?.[0]).not.toBe(state.media.mock.calls[1]?.[0]);
});

it("isolates native media by grant, environment and revision including late revocation", async () => {
  state.embedded = true;
  const attachment = { _tag: "attachment", attachmentId: "saved" } as const;
  const first = nativeMediaKey(environmentId, resource, "revision-1");
  expect(first).toBeDefined();
  expect(nativeMediaKey(environmentId, resource)).toBeUndefined();
  expect(
    nativeMediaKey(environmentId, { ...resource, path: "图".repeat(1500) }, "rev"),
  ).toBeUndefined();
  expect(nativeMediaKey(environmentId, resource, "revision-2")).not.toBe(first);
  expect(nativeMediaKey(EnvironmentId.make("unpaired"), attachment)).toBeUndefined();
  state.sessionAtom = Atom.make(AsyncResult.success({ ...viewer, sessionId: "another" }));
  expect(nativeMediaKey(environmentId, resource, "revision-1")).not.toBe(first);
  state.media.mockImplementationOnce(async () => {
    state.sessionAtom = Atom.make(
      AsyncResult.success({ ...viewer, sessionId: "another", permissions: [] }),
    );
    return "file:///cache/denied.png";
  });
  expect(await refreshAssetUrl(environmentId, attachment)).toBeNull();
  expect(nativeMediaKey(environmentId, attachment)).toBeUndefined();
  expect(nativeMediaKey(environmentId, resource, "revision-1")).toBeUndefined();
});

it.effect("keeps a newly downloaded immutable original available across a disconnect", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    state.readAtom.mockImplementation((atom: Atom.Atom<unknown>) => registry.get(atom));
    state.embedded = true;
    const uri = "file:///cache/persisted.png";
    state.media.mockResolvedValueOnce(null).mockResolvedValue(uri);
    state.localize.mockResolvedValue(uri);
    const attachment = { _tag: "attachment", attachmentId: "downloaded" } as const;
    try {
      expect(useAssetUrlState(environmentId, attachment)).toMatchObject({ _tag: "Loading" });
      const lookup = state.readAtom.mock.calls[0]![0] as Atom.Atom<
        AsyncResult.AsyncResult<string | null>
      >;
      const release = registry.mount(lookup);
      yield* AtomRegistry.getResult(registry, lookup);
      expect(useAssetUrlState(environmentId, attachment)).toMatchObject({ _tag: "Loading" });
      const download = state.readAtom.mock.calls.at(-1)![0] as Atom.Atom<
        AsyncResult.AsyncResult<string>
      >;
      yield* AtomRegistry.getResult(registry, download);
      yield* AtomRegistry.getResult(registry, lookup, { suspendOnWaiting: true });
      state.phase = "offline";
      expect(useAssetUrlState(environmentId, attachment)).toMatchObject({
        _tag: "Success",
        url: uri,
      });
      expect(state.localize).toHaveBeenCalledOnce();
      release();
    } finally {
      registry.dispose();
    }
  }),
);

it.effect(
  "waits for the native cache and renders an offline hit without creating an asset URL",
  () =>
    Effect.gen(function* () {
      const registry = AtomRegistry.make();
      state.readAtom.mockImplementation((atom: Atom.Atom<unknown>) => registry.get(atom));
      state.embedded = true;
      state.phase = "offline";
      state.media.mockResolvedValue("file:///cache/persisted.png");
      const attachment = { _tag: "attachment", attachmentId: "saved" } as const;
      try {
        expect(useAssetUrlState(environmentId, attachment)).toEqual({ _tag: "Loading" });
        const lookup = state.readAtom.mock.calls[0]![0] as Atom.Atom<
          AsyncResult.AsyncResult<string | null>
        >;
        yield* AtomRegistry.getResult(registry, lookup);
        expect(useAssetUrlState(environmentId, attachment)).toMatchObject({
          _tag: "Success",
          url: "file:///cache/persisted.png",
        });
        expect(state.media).toHaveBeenCalledTimes(1);
        expect(state.assetQuery).not.toHaveBeenCalled();
        state.session = { authenticated: true, scopes: [] };
        expect(useAssetUrlState(environmentId, attachment)).toMatchObject({ _tag: "Failure" });
      } finally {
        registry.dispose();
      }
    }),
);

it.each(["workspace-file"] as const)("keeps %s loading until its file grant resolves", (_tag) => {
  expect(useAssetUrlState(environmentId, { ...resource, _tag })).toEqual({ _tag: "Loading" });
  expect(state.assetQuery).not.toHaveBeenCalled();

  state.session = { authenticated: true, scopes: [AuthFilesystemReadScope] };
  expect(useAssetUrlState(environmentId, { ...resource, _tag })).toEqual({
    _tag: "Success",
    expiresAt: 1,
    url: "https://host.test/api/assets/image.png",
  });
});

it("hides host assets with a denied grant while preserving attachments", () => {
  state.session = { authenticated: true, scopes: [] };
  expect(useAssetUrlState(environmentId, resource)).toEqual({
    _tag: "Failure",
    reason: "missing-file-access",
  });
  expect(state.assetQuery).not.toHaveBeenCalled();
  expect(useAssetUrlState(environmentId, { _tag: "attachment", attachmentId: "upload" })).toEqual({
    _tag: "Success",
    expiresAt: 1,
    url: "https://host.test/api/assets/image.png",
  });
});
