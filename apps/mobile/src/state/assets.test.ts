import {
  AuthFilesystemReadScope,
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
  media: vi.fn(),
  readAtom: vi.fn(),
  embedded: false,
}));
vi.mock("../connection/magpieSession", () => ({
  getCachedMedia: state.media,
  getMagpieSessionTransport: () =>
    state.embedded
      ? {
          isActive: () => true,
          getHostState: () => ({
            environmentId: "asset-environment",
            generation: 1,
            hostId: "host",
          }),
        }
      : null,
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
    sessionStateAtom: () => ({}),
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
  useEnvironmentQuery: () => ({ data: state.session, error: null }),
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

import { refreshAssetUrl, useAssetUrlState } from "./assets";

const environmentId = EnvironmentId.make("asset-environment");
const threadId = ThreadId.make("asset-thread");
const resource = { _tag: "media-file", threadId, path: "/repo/image.png" } as const;

beforeEach(() => {
  state.embedded = false;
  state.media.mockReset();
  state.readAtom.mockReset();
  state.session = null;
  state.phase = "connected";
  state.assetQuery.mockReset().mockReturnValue(state.assetAtom);
  state.mint
    .mockReset()
    .mockResolvedValue(AsyncResult.success({ relativeUrl: "/api/assets/image.png", expiresAt: 1 }));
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
