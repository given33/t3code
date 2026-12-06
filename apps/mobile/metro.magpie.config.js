const path = require("node:path");

const forbiddenPackages = [
  "expo-widgets",
  "expo-splash-screen",
  "expo-updates",
  "expo-quick-actions",
];
const replacements = new Map(
  [
    ["src/features/cloud/publicConfig", "src/features/cloud/publicConfig.magpie.ts"],
    [
      "src/features/cloud/ConnectOnboardingRouteScreen",
      "src/features/cloud/ConnectOnboardingRouteScreen.magpie.tsx",
    ],
    [
      "src/features/settings/SettingsRouteScreen",
      "src/features/settings/SettingsRouteScreen.magpie.tsx",
    ],
    [
      "src/features/settings/SettingsAuthRouteScreen",
      "src/features/settings/SettingsAuthRouteScreen.magpie.tsx",
    ],
    [
      "src/features/settings/SettingsNotificationsRouteScreen",
      "src/features/settings/SettingsNotificationsRouteScreen.magpie.tsx",
    ],
    [
      "src/features/connection/CloudEnvironmentRows",
      "src/features/connection/CloudEnvironmentRows.magpie.tsx",
    ],
    [
      "src/features/connection/ConnectionsNewRouteScreen",
      "src/features/connection/ConnectionsNewRouteScreen.magpie.tsx",
    ],
    [
      "src/features/diagnostics/SettingsDiagnosticsRouteScreen",
      "src/features/diagnostics/SettingsDiagnosticsRouteScreen.magpie.tsx",
    ],
    ["src/features/updates/app-updates", "src/features/updates/app-updates.magpie.ts"],
    [
      "src/features/shortcuts/appShortcutsRuntime",
      "src/features/shortcuts/appShortcutsRuntime.magpie.ts",
    ],
    [
      "src/features/agent-awareness/agentLiveActivity",
      "src/features/agent-awareness/agentLiveActivity.magpie.ts",
    ],
    ["src/widgets/publishAgentActivityWidget", "src/widgets/publishAgentActivityWidget.magpie.ts"],
    ["src/widgets/publishSubscriptionUsage", "src/widgets/publishSubscriptionUsage.magpie.ts"],
    ["src/lib/runtime", "src/lib/runtime.magpie.ts"],
    ["src/connection/runtime", "src/connection/runtime.magpie.ts"],
    ["src/connection/platform", "src/connection/platform.magpie.ts"],
    ["src/state/atom-registry", "src/state/atom-registry.magpie.ts"],
    ["src/features/cloud/CloudAuthProvider", "src/features/cloud/CloudAuthProvider.magpie.tsx"],
  ].map(([source, target]) => [path.resolve(__dirname, source), path.resolve(__dirname, target)]),
);
const generatedModules = new Map(
  [
    ["@t3tools/mobile-third-party-licenses", "third-party-licenses"],
    ["@t3tools/mobile-device-stream", "device-stream"],
    ["@t3tools/mobile-preview-stream", "preview-stream"],
  ].map(([name, directory]) => [name, path.join(__dirname, ".generated", directory, "index.js")]),
);

function withMagpieIsolation(config) {
  const previousResolve = config.resolver?.resolveRequest;
  const projectRoot = path.join(__dirname, ".generated", "magpie-bundle");
  return {
    ...config,
    projectRoot,
    server: { ...config.server, unstable_serverRoot: projectRoot },
    resolver: {
      ...config.resolver,
      resolveRequest(context, moduleName, platform) {
        if (
          moduleName.startsWith("@clerk/") ||
          forbiddenPackages.some((name) => moduleName === name || moduleName.startsWith(`${name}/`))
        ) {
          throw new Error(`[Magpie bundle] Forbidden standalone dependency: ${moduleName}`);
        }
        const generated = generatedModules.get(moduleName);
        if (generated) return { type: "sourceFile", filePath: generated };
        if (moduleName.startsWith(".") || path.isAbsolute(moduleName)) {
          const source = path
            .resolve(path.dirname(context.originModulePath), moduleName)
            .replace(/(?:\.(?:ios|android|native))?\.[cm]?[jt]sx?$/, "");
          const replacement = replacements.get(source);
          if (replacement) return { type: "sourceFile", filePath: replacement };
        }
        return previousResolve
          ? previousResolve(context, moduleName, platform)
          : context.resolveRequest(context, moduleName, platform);
      },
    },
  };
}

// Keep the official license, nested WebView and Uniwind preparation. Generated
// package aliases resolve directly to the prepared scripts for the isolated app.
module.exports = Promise.resolve(require("./metro.config.js")).then(withMagpieIsolation);
