const fs = require("node:fs");
const path = require("node:path");
const { withUniwindConfig } = require("uniwind/metro");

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
      "src/features/connection/WelcomeRouteScreen",
      "src/features/connection/WelcomeRouteScreen.magpie.tsx",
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
    ["@t3tools/mobile-third-party-licenses", "third-party-licenses-magpie"],
    ["@t3tools/mobile-device-stream", "device-stream"],
    ["@t3tools/mobile-preview-stream", "preview-stream"],
  ].map(([name, directory]) => [name, path.join(__dirname, ".generated", directory, "index.js")]),
);

async function writeFileIfChanged(filePath, contents) {
  try {
    if ((await fs.promises.readFile(filePath, "utf8")) === contents) return;
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  await fs.promises.writeFile(filePath, contents, "utf8");
}

async function generateMagpieThirdPartyLicenses() {
  const source = await fs.promises.readFile(
    path.join(__dirname, ".generated", "third-party-licenses", "index.js"),
    "utf8",
  );
  const manifest = JSON.parse(source.replace(/^module\.exports = /, "").replace(/;\s*$/, ""));
  const entries = manifest.entries.filter(
    ({ name }) =>
      !name.startsWith("@clerk/") &&
      !forbiddenPackages.some((pkg) => name === pkg || name.startsWith(`${pkg}/`)),
  );
  const serialized = JSON.stringify({ ...manifest, entries });
  if (/@clerk/i.test(serialized)) {
    throw new Error("[Magpie bundle] Clerk reference remains in third-party licenses");
  }
  const directory = path.join(__dirname, ".generated", "third-party-licenses-magpie");
  await fs.promises.mkdir(directory, { recursive: true });
  await Promise.all([
    writeFileIfChanged(path.join(directory, "index.js"), `module.exports = ${serialized};\n`),
    writeFileIfChanged(path.join(directory, "package.json"), '{"main":"index.js"}\n'),
  ]);
}

function uniwindPaths() {
  const fromCwd = (name) => {
    const relative = path.relative(process.cwd(), path.join(__dirname, name));
    return relative.startsWith(".") ? relative : `./${relative}`;
  };
  return { cssEntryFile: fromCwd("global.css"), dtsFile: fromCwd("uniwind-types.d.ts") };
}

function withMagpieIsolation(config) {
  const previousResolve = config.resolver?.resolveRequest;
  const projectRoot = path.join(__dirname, ".generated", "magpie-bundle");
  return {
    ...config,
    projectRoot,
    transformer: config.transformer?.uniwind
      ? {
          ...config.transformer,
          uniwind: { ...config.transformer.uniwind, ...uniwindPaths() },
        }
      : config.transformer,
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

// Uniwind's lazy graph hook captures its first CSS path before official async preparation.
withUniwindConfig({ projectRoot: __dirname }, uniwindPaths());

// Keep the official license, nested WebView and Uniwind preparation. Generated
// package aliases resolve directly to the prepared scripts for the isolated app.
module.exports = Promise.resolve(require("./metro.config.js")).then(async (config) => {
  await generateMagpieThirdPartyLicenses();
  return withMagpieIsolation(config);
});
