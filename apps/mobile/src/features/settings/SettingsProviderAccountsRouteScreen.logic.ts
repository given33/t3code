import { PROVIDER_DISPLAY_NAMES, type ServerProvider } from "@t3tools/contracts";

export function providerAccountRows(providers: readonly ServerProvider[], readOnly: boolean) {
  const seen = new Set<string>();
  return providers.flatMap((provider) => {
    if (seen.has(provider.instanceId)) return [];
    seen.add(provider.instanceId);
    const kind = readOnly
      ? "summary"
      : provider.setup?.canAuthenticate || (provider.driver === "acpRegistry" && provider.installed)
        ? "account"
        : provider.driver === "claudeAgent"
          ? "claude"
          : "summary";
    return [{ provider, kind } as const];
  });
}

export function providerAccountSnapshot(provider: ServerProvider) {
  const status = !provider.enabled
    ? "disabled"
    : !provider.installed
      ? "missing"
      : provider.auth.status;
  return {
    name: provider.displayName ?? PROVIDER_DISPLAY_NAMES[provider.driver] ?? provider.driver,
    status,
    email: status === "authenticated" ? provider.auth.email?.trim() : undefined,
    modelCount: provider.models.length,
  } as const;
}
