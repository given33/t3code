import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";
import * as NodeURL from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  hasCloudPublicConfig,
  resolveCloudPublicConfig,
} from "../features/cloud/publicConfig.magpie";
import { useAuth, useUser } from "../features/cloud/hostCloudAuth.magpie";
import {
  isAppUpdateCheckAvailable,
  registerHiddenUpdateTap,
  runAppUpdateCheck,
} from "../features/updates/app-updates.magpie";

const root = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "../..");
const source = NodeFS.readFileSync(NodePath.join(root, "metro.magpie.config.js"), "utf8");
type Resolution = { type: string; filePath: string };
type Context = {
  originModulePath: string;
  resolveRequest: (context: Context, name: string, platform: string) => Resolution;
};
const licenseManifest = {
  schemaVersion: 1,
  entries: [
    {
      name: "react",
      version: "19.2.0",
      license: "MIT",
      noticeText: "React notice",
      bundles: ["mobile"],
    },
    {
      name: "react-native",
      version: "0.83.0",
      license: "MIT",
      noticeText: "React Native notice",
      bundles: ["mobile"],
    },
    ...[
      "@clerk/clerk-js",
      "@clerk/expo",
      "@clerk/expo-native-components",
      "@clerk/react",
      "@clerk/shared",
      "expo-widgets",
      "expo-widgets/subpath",
      "expo-splash-screen",
      "expo-updates",
      "expo-updates/subpath",
      "expo-quick-actions",
    ].map((name) => ({ name, license: "MIT", noticeText: name })),
    { name: "expo-updates-helper", license: "MIT", noticeText: "Not a forbidden subpath" },
  ],
};
function generatedLicenses(manifest = licenseManifest) {
  const files = new Map([
    [
      NodePath.join(root, ".generated/third-party-licenses/index.js"),
      `module.exports = ${JSON.stringify(manifest)};\n`,
    ],
  ]);
  const writeFile = vi.fn(async (path: string, content: string) => {
    files.set(path, content);
  });
  return {
    files,
    fs: {
      promises: {
        mkdir: vi.fn(async () => undefined),
        readFile: vi.fn(async (path: string) => {
          const content = files.get(path);
          if (content === undefined)
            throw Object.assign(new Error("Missing file"), { code: "ENOENT" });
          return content;
        }),
        writeFile,
      },
    },
    writeFile,
  };
}
async function configWith(
  resolveRequest?: Context["resolveRequest"],
  generated = generatedLicenses(),
  cwd = root,
  prepareUniwind = vi.fn(),
) {
  const module = { exports: {} };
  NodeVM.runInNewContext(source, {
    __dirname: root,
    module,
    process: { cwd: () => cwd },
    require: (name: string) => {
      if (name === "node:path") return NodePath;
      if (name === "node:fs") return generated.fs;
      if (name === "uniwind/metro") return { withUniwindConfig: prepareUniwind };
      NodeAssert.equal(name, "./metro.config.js");
      return Promise.resolve({
        resolver: { resolveRequest, extraNodeModules: { preserved: "/generated" } },
        transformer: {
          preserved: true,
          uniwind: { cssEntryFile: "./global.css", extraThemes: ["magpie"] },
        },
        watchFolders: [NodePath.resolve(root, "../..")],
      });
    },
  });
  return await (module.exports as unknown as Promise<{
    projectRoot: string;
    server: { unstable_serverRoot: string };
    transformer: {
      preserved: boolean;
      uniwind: { cssEntryFile: string; dtsFile: string; extraThemes: string[] };
    };
    resolver: {
      extraNodeModules: { preserved: string };
      resolveRequest: Context["resolveRequest"];
    };
  }>);
}
const forbidden = [
  "@clerk/expo",
  "@clerk/expo/token-cache",
  "@clerk/expo/native-components",
  "@clerk/expo-native-components",
  "@clerk/other-package",
  "expo-widgets",
  "expo-widgets/subpath",
  "expo-splash-screen",
  "expo-updates",
  "expo-quick-actions",
];
const isolated = [
  "lib/runtime",
  "connection/runtime",
  "connection/platform",
  "state/atom-registry",
  "features/cloud/CloudAuthProvider",
  "features/cloud/publicConfig",
  "features/cloud/ConnectOnboardingRouteScreen",
  "features/connection/CloudEnvironmentRows",
  "features/connection/ConnectionsNewRouteScreen",
  "features/connection/WelcomeRouteScreen",
  "features/settings/SettingsRouteScreen",
  "features/settings/SettingsAuthRouteScreen",
  "features/settings/SettingsNotificationsRouteScreen",
  "features/diagnostics/SettingsDiagnosticsRouteScreen",
  "features/updates/app-updates",
  "features/shortcuts/appShortcutsRuntime",
  "features/agent-awareness/agentLiveActivity",
  "widgets/publishAgentActivityWidget",
  "widgets/publishSubscriptionUsage",
];
const context: Context = {
  originModulePath: NodePath.join(root, "src/features/threads/ThreadDetailScreen.tsx"),
  resolveRequest: () => {
    throw new Error("Unexpected fallback");
  },
};
describe("Magpie Metro isolation", () => {
  it.each([root, NodePath.join(root, ".generated/magpie-bundle"), NodePath.dirname(root)])(
    "resolves the CSS transformer and type output from cwd %s",
    async (cwd) => {
      const prepareUniwind = vi.fn();
      const config = await configWith(undefined, generatedLicenses(), cwd, prepareUniwind);
      const { cssEntryFile, dtsFile, extraThemes } = config.transformer.uniwind;
      const cssPath = NodePath.join(root, "global.css");
      expect(NodePath.isAbsolute(cssEntryFile)).toBe(false);
      expect(NodePath.join(cwd, cssEntryFile)).toBe(cssPath);
      expect(NodePath.join(config.projectRoot, "../../global.css")).toBe(
        NodePath.join(cwd, cssEntryFile),
      );
      expect(NodePath.join(cwd, dtsFile)).toBe(NodePath.join(root, "uniwind-types.d.ts"));
      expect(extraThemes).toEqual(["magpie"]);
      expect(prepareUniwind).toHaveBeenCalledExactlyOnceWith(
        { projectRoot: root },
        { cssEntryFile, dtsFile },
      );
      if (cwd === root) expect(cssEntryFile).toBe("./global.css");
    },
  );

  it("never activates a standalone cloud account or inherited manifest configuration", async () => {
    expect(hasCloudPublicConfig()).toBe(false);
    expect(resolveCloudPublicConfig().clerk.publishableKey).toBeNull();
    expect(resolveCloudPublicConfig().relay.url).toBeNull();
    const readAuth = vi.fn();
    renderToStaticMarkup(
      createElement(() => {
        readAuth(useAuth());
        expect(useUser().user).toBeNull();
        return null;
      }),
    );
    const auth = readAuth.mock.lastCall![0] as ReturnType<typeof useAuth>;
    expect(auth).toMatchObject({ isLoaded: true, isSignedIn: false, userId: null });
    expect(await auth.getToken()).toBeNull();
  });
  it("keeps OTA updates disabled even if a caller supplies an enabled client", async () => {
    const checkForUpdateAsync = vi.fn(async () => ({
      isAvailable: true,
      isRollBackToEmbedded: false,
    }));
    const client = {
      isEnabled: true,
      checkForUpdateAsync,
      fetchUpdateAsync: vi.fn(async () => ({ isNew: true, isRollBackToEmbedded: false })),
      reloadAsync: vi.fn(async () => undefined),
    };
    expect(isAppUpdateCheckAvailable(client)).toBe(false);
    expect(registerHiddenUpdateTap(100)).toEqual({ nextCount: 0, shouldCheck: false });
    await runAppUpdateCheck({ client });
    expect(checkForUpdateAsync).not.toHaveBeenCalled();
    expect(client.reloadAsync).not.toHaveBeenCalled();
  });
  it.each(forbidden)("hard rejects %s before calling an inherited resolver", async (name) => {
    const previous = vi.fn(context.resolveRequest);
    const config = await configWith(previous);
    expect(() => config.resolver.resolveRequest(context, name, "ios")).toThrow(
      "Forbidden standalone dependency",
    );
    expect(previous).not.toHaveBeenCalled();
  });
  it.each(isolated)("maps %s to an existing isolated implementation", async (name) => {
    const config = await configWith();
    for (const platform of ["ios", "android"]) {
      const original = NodePath.join(root, "src", name);
      const request = NodePath.relative(NodePath.dirname(context.originModulePath), original);
      const result = config.resolver.resolveRequest(context, request, platform);
      expect(result.filePath).toMatch(/\.magpie\.tsx?$/);
      expect(NodeFS.existsSync(result.filePath)).toBe(true);
      expect(config.resolver.resolveRequest(context, `${original}.ios.ts`, platform)).toEqual(
        result,
      );
    }
  });
  it.each(["third-party-licenses", "device-stream", "preview-stream"])(
    "resolves generated %s instead of dropping its consumer",
    async (name) => {
      const config = await configWith();
      const result = config.resolver.resolveRequest(context, `@t3tools/mobile-${name}`, "ios");
      expect(result.filePath).toBe(
        NodePath.join(
          root,
          ".generated",
          name === "third-party-licenses" ? "third-party-licenses-magpie" : name,
          "index.js",
        ),
      );
    },
  );
  it("filters standalone licenses without changing retained entries or the source manifest", async () => {
    const generated = generatedLicenses();
    const original = generated.files.get(
      NodePath.join(root, ".generated/third-party-licenses/index.js"),
    );
    const config = await configWith(undefined, generated);
    const result = config.resolver.resolveRequest(
      context,
      "@t3tools/mobile-third-party-licenses",
      "ios",
    );
    const output = generated.files.get(result.filePath)!;
    const module = { exports: {} };
    NodeVM.runInNewContext(output, { module });
    expect(module.exports).toEqual({
      ...licenseManifest,
      entries: [
        licenseManifest.entries[0],
        licenseManifest.entries[1],
        licenseManifest.entries.at(-1),
      ],
    });
    expect(output.match(/@clerk/gi) ?? []).toHaveLength(0);
    expect(
      generated.files.get(NodePath.join(root, ".generated/third-party-licenses/index.js")),
    ).toBe(original);
    expect(
      generated.files.get(
        NodePath.join(root, ".generated/third-party-licenses-magpie/package.json"),
      ),
    ).toBe('{"main":"index.js"}\n');
    expect(generated.writeFile).toHaveBeenCalledTimes(2);
    await configWith(undefined, generated);
    expect(generated.writeFile).toHaveBeenCalledTimes(2);
  });
  it("rejects residual Clerk references in retained license metadata before writing", async () => {
    const generated = generatedLicenses({
      schemaVersion: 1,
      entries: [{ name: "react", license: "MIT", noticeText: "Includes @ClErK/shared" }],
    });
    await expect(configWith(undefined, generated)).rejects.toThrow("Clerk reference");
    expect(generated.writeFile).not.toHaveBeenCalled();
  });
  it("preserves async official preparation and the WebView resolver chain", async () => {
    const previous = vi.fn(() => ({ type: "sourceFile", filePath: "official-webview" }));
    const config = await configWith(previous);
    expect(config.resolver.resolveRequest(context, "react-native-webview", "ios").filePath).toBe(
      "official-webview",
    );
    expect(previous).toHaveBeenCalledOnce();
    expect(config.transformer.preserved).toBe(true);
    expect(config.resolver.extraNodeModules.preserved).toBe("/generated");
    expect(config.server.unstable_serverRoot).toBe(config.projectRoot);
    expect(config.projectRoot).toBe(NodePath.join(root, ".generated/magpie-bundle"));
  });
  it("keeps unrelated runtimes and nested WebViews on normal resolution", async () => {
    const fallback = vi.fn(() => ({ type: "sourceFile", filePath: "original" }));
    const config = await configWith();
    for (const name of ["./runtime", "../../components/PdfPreview", "react-native-webview"]) {
      expect(
        config.resolver.resolveRequest({ ...context, resolveRequest: fallback }, name, "ios")
          .filePath,
      ).toBe("original");
    }
    expect(fallback).toHaveBeenCalledTimes(3);
  });
});
