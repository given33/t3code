import * as NodeModule from "node:module";
import type { NavigationState } from "@react-navigation/native";
import { afterAll, expect, it, vi } from "vite-plus/test";

const requireFromNative = NodeModule.createRequire(
  NodeModule.createRequire(import.meta.url).resolve("@react-navigation/native/package.json"),
);
const { getStateFromPath } = requireFromNative("@react-navigation/core") as {
  readonly getStateFromPath: typeof import("@react-navigation/native").getStateFromPath;
};

const expoConfig = vi.hoisted(() => ({
  scheme: "t3code-dev" as string | undefined,
  ios: { bundleIdentifier: "app.magpieomni.remote" },
}));

vi.stubGlobal("__DEV__", true);
afterAll(() => vi.unstubAllGlobals());

const ENVIRONMENT_ID = "environment-1";
const MCP_THREAD_ID = "mcp:7b5c0f3e-2a41-4c8e-9d6b-1f2e3a4b5c6d";

vi.mock("react-native", () => ({
  AppState: { addEventListener: vi.fn() },
  Dimensions: { get: () => ({ width: 1180, height: 820 }) },
  Platform: { OS: "ios" },
}));
// The real createURL, configured as a development build with the dev scheme.
const expoLinking = await vi.hoisted(async () => {
  const { createRequire } = await import("node:module");
  const packageJson = createRequire(import.meta.url).resolve("expo-linking/package.json");
  return {
    createURL: packageJson.replace(/package\.json$/, "build/createURL.js"),
    modulesCore: createRequire(packageJson).resolve("expo-modules-core"),
  };
});
vi.mock(expoLinking.modulesCore, () => ({
  Platform: { select: (options: { readonly ios?: unknown }) => options.ios },
}));
vi.mock("expo-constants", () => ({
  default: {
    executionEnvironment: "bare",
    expoConfig,
  },
  ExecutionEnvironment: { Bare: "bare", Standalone: "standalone", StoreClient: "storeClient" },
}));
vi.mock("expo/internal/bundle-origin", () => ({ getBundleOrigin: () => null }));
vi.mock("expo-linking", () => import(expoLinking.createURL));
const savePatch = vi.hoisted(() => vi.fn(async (_patch: unknown) => undefined));
vi.mock("../../../persistence/imperative", () => ({
  loadPreferences: async () => ({
    workspaceSelections: { threads: { environmentId: ENVIRONMENT_ID, threadId: MCP_THREAD_ID } },
  }),
  savePreferencesPatch: savePatch,
}));
const nativeMetrics = vi.hoisted(() => ({ first: vi.fn(async () => null) }));
vi.mock("../../../native/native-layout-metrics", () => ({
  currentNativeLayoutMetrics: () => null,
  firstNativeLayoutMetrics: nativeMetrics.first,
}));
vi.mock("../../../native/NativeWorkspaceColumns", () => ({
  NATIVE_METRICS_TIMEOUT_MS: 0,
  nativeWorkspaceColumnsSupportedFor: () => true,
}));
const windowLayout = vi.hoisted(() => ({ usesSplitView: true }));
vi.mock("../../../lib/layout", () => ({ deriveLayout: () => windowLayout }));
// The environment catalog and the chat's snapshot have not loaded yet, as on a cold start.
vi.mock("../../../connection/catalog", () => ({
  environmentCatalog: { catalogValueAtom: { isReady: false } },
}));
vi.mock("../../../state/presentation", () => ({ environmentPresentations: {} }));
vi.mock("../../../state/atom-registry", () => ({
  appAtomRegistry: { get: (atom: unknown) => atom },
}));
// The shell has loaded without a row for the chat: it leaves an idle subagent out.
vi.mock("../../../state/shell", () => ({
  environmentShell: { stateValueAtom: () => ({ removedAt: new Map() }) },
}));
vi.mock("../../../state/threads", () => ({
  environmentThreadShells: { environmentThreadIndexAtom: () => new Map() },
  startOpeningEnvironmentThread: vi.fn(),
}));

import { launchWorkspaceURL } from "./workspace-selection-store";

it("reopens a remembered chat whose id has reserved characters at that same chat", async () => {
  const url = await launchWorkspaceURL();
  expect(url).not.toBeNull();

  const state = getStateFromPath(url!.replace(/^t3code-dev:\/\//, ""), {
    screens: { Thread: "threads/:environmentId/:threadId" },
  });

  expect(state?.routes.at(-1)).toMatchObject({
    name: "Thread",
    params: { environmentId: ENVIRONMENT_ID, threadId: MCP_THREAD_ID },
  });
});

it("restores a valid compact chat only for an embedded host", async () => {
  windowLayout.usesSplitView = false;
  try {
    expect(await launchWorkspaceURL()).toBeNull();
    expect(await launchWorkspaceURL({ embeddedMode: "magpie-omni", bottomTabInset: 0 })).toContain(
      encodeURIComponent(MCP_THREAD_ID),
    );
  } finally {
    windowLayout.usesSplitView = true;
  }
});

it("honors a host initial thread and never restores another host environment", async () => {
  windowLayout.usesSplitView = false;
  try {
    expect(
      await launchWorkspaceURL({
        embeddedMode: "magpie-omni",
        bottomTabInset: 0,
        environmentId: ENVIRONMENT_ID,
        initialThreadId: MCP_THREAD_ID,
      }),
    ).toContain(encodeURIComponent(MCP_THREAD_ID));
    expect(
      await launchWorkspaceURL({
        embeddedMode: "magpie-omni",
        bottomTabInset: 0,
        environmentId: "another-environment",
      }),
    ).toBeNull();
  } finally {
    windowLayout.usesSplitView = true;
  }
});

it("uses the native embedded scheme in Release without an Expo manifest scheme", async () => {
  const warning = vi.spyOn(console, "warn");
  const previousScheme = expoConfig.scheme;
  Reflect.deleteProperty(expoConfig, "scheme");
  vi.stubGlobal("__DEV__", false);
  try {
    const url = await launchWorkspaceURL({
      embeddedMode: "magpie-omni",
      bottomTabInset: 80,
      environmentId: ENVIRONMENT_ID,
      initialThreadId: MCP_THREAD_ID,
    });
    expect(url).toBe(
      `magpieomni:///threads/${ENVIRONMENT_ID}/${encodeURIComponent(MCP_THREAD_ID)}`,
    );
    expect(new URL(url!).pathname).toBe(
      `/threads/${ENVIRONMENT_ID}/${encodeURIComponent(MCP_THREAD_ID)}`,
    );
    expect(
      getStateFromPath(new URL(url!).pathname, {
        screens: { Thread: "threads/:environmentId/:threadId" },
      })?.routes.at(-1),
    ).toMatchObject({
      name: "Thread",
      params: { environmentId: ENVIRONMENT_ID, threadId: MCP_THREAD_ID },
    });
    expect(warning).not.toHaveBeenCalled();
  } finally {
    expoConfig.scheme = previousScheme;
    vi.stubGlobal("__DEV__", true);
    warning.mockRestore();
  }
});

it("returns the embedded route without even requesting native layout metrics", async () => {
  nativeMetrics.first.mockClear();
  const url = await launchWorkspaceURL({ embeddedMode: "magpie-omni", bottomTabInset: 0 });
  expect(url).toContain("magpieomni:///threads/");
  expect(nativeMetrics.first).not.toHaveBeenCalled();
});

it("keeps an embedded draft in memory without persisting the previous host's thread", async () => {
  vi.resetModules();
  const store = await import("./workspace-selection-store");
  await store.hydrateWorkspaceSelections();
  savePatch.mockClear();
  const draft = { key: "draft", name: "Thread", params: { environmentId: "peer" } };
  store.recordMagpieWorkspaceSelections({ index: 0, routes: [draft] } as NavigationState);
  expect(store.currentWorkspaceSelections().threadsDraft?.key).toBe("draft");
  expect(store.currentWorkspaceSelections().threads).toBeUndefined();
  expect(savePatch).toHaveBeenLastCalledWith({ workspaceSelections: { magpieHome: true } });
});

it("persists a peer change and an explicit return to Home even before hydration finishes", async () => {
  vi.resetModules();
  const store = await import("./workspace-selection-store");
  const loading = store.hydrateWorkspaceSelections();
  const home = { key: "home", name: "Home" };
  store.recordMagpieWorkspaceSelections({ index: 0, routes: [home] } as NavigationState);
  await loading;
  expect(store.currentWorkspaceSelections()).toEqual({ magpieHome: true });
  expect(savePatch).toHaveBeenLastCalledWith({ workspaceSelections: { magpieHome: true } });
  const params = { environmentId: "peer", threadId: "chosen" };
  store.recordMagpieWorkspaceSelections({
    index: 1,
    routes: [home, { key: "runtime-key", name: "Thread", params }],
  } as NavigationState);
  expect(savePatch).toHaveBeenLastCalledWith({
    workspaceSelections: { magpieHome: false, threads: params },
  });
  store.recordMagpieWorkspaceSelections({ index: 0, routes: [home] } as NavigationState);
  expect(savePatch).toHaveBeenLastCalledWith({ workspaceSelections: { magpieHome: true } });
});
