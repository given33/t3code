import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  providerAccountRows,
  providerAccountSnapshot,
} from "./SettingsProviderAccountsRouteScreen.logic";

function provider(driver: string, overrides: Partial<ServerProvider> = {}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(driver),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated", email: "test@example.org" },
    models: [{ slug: "test", name: "test", isCustom: false, capabilities: null }],
    checkedAt: "2026-01-01T00:00:00Z",
    version: null,
    skills: [],
    slashCommands: [],
    ...overrides,
  };
}

describe("provider accounts", () => {
  it("keeps host order and distinct instances, never selecting an auth subscriber for embedded or read-only rows", () => {
    const codex = provider("codex");
    const rows = [
      codex,
      provider("cursor", { setup: { canAuthenticate: true, canInstall: false } }),
      provider("claudeAgent"),
      provider("codex", { instanceId: ProviderInstanceId.make("custom"), displayName: "Custom" }),
      codex,
    ];
    const embedded = providerAccountRows(rows, true);
    expect(embedded.map((row) => row.kind)).toEqual(["summary", "summary", "summary", "summary"]);
    expect(embedded.map((row) => row.provider.instanceId)).toEqual([
      "codex",
      "cursor",
      "claudeAgent",
      "custom",
    ]);
    expect(providerAccountRows(rows, false).map((row) => row.kind)).toEqual([
      "summary",
      "account",
      "claude",
      "summary",
    ]);
    expect(providerAccountSnapshot(codex)).toMatchObject({
      name: "Codex",
      status: "authenticated",
      email: "test@example.org",
      modelCount: 1,
    });
    expect(providerAccountSnapshot(rows[3]!).name).toBe("Custom");
  });
  it("does not imply a stale account is available or misstate an unknown sign-in", () => {
    expect(
      providerAccountSnapshot(provider("codex", { enabled: false, installed: false })),
    ).toMatchObject({ status: "disabled", email: undefined });
    expect(providerAccountSnapshot(provider("kiro", { installed: false })).status).toBe("missing");
    expect(
      providerAccountSnapshot(provider("opencode", { auth: { status: "unknown" } })).status,
    ).toBe("unknown");
    expect(
      providerAccountSnapshot(provider("cursor", { auth: { status: "unauthenticated" } })).status,
    ).toBe("unauthenticated");
  });
});
