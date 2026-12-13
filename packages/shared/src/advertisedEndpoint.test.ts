import { describe, expect, it } from "vite-plus/test";

import {
  createAdvertisedEndpoint,
  type CreateAdvertisedEndpointInput,
  normalizeHttpBaseUrl,
} from "./advertisedEndpoint.ts";

describe("createAdvertisedEndpoint", () => {
  const input = {
    id: "e1",
    label: "Local",
    provider: { id: "desktop-core", label: "Desktop", kind: "core", isAddon: false },
    reachability: "loopback",
    source: "desktop-core",
  } satisfies Omit<CreateAdvertisedEndpointInput, "httpBaseUrl">;

  it("marks plain-http endpoints as mixed-content blocked for hosted apps", () => {
    const endpoint = createAdvertisedEndpoint({
      ...input,
      httpBaseUrl: "http://192.168.1.10:8317",
    });
    expect(endpoint.compatibility.hostedHttpsApp).toBe("mixed-content-blocked");
    expect(endpoint.compatibility.desktopApp).toBe("compatible");
    expect(endpoint.wsBaseUrl).toBe("ws://192.168.1.10:8317/");
  });
});

describe("prefixed endpoints", () => {
  it.each(["t3-local", "t3-cloud"])("preserves %s and drops stale query and fragment", (prefix) => {
    expect(normalizeHttpBaseUrl(`https://host.invalid/${prefix}?token=synthetic#old`)).toBe(
      `https://host.invalid/${prefix}/`,
    );
    expect(normalizeHttpBaseUrl(`wss://host.invalid/${prefix}/ws`)).toBe(
      `https://host.invalid/${prefix}/ws/`,
    );
  });
  it.each([
    "https://user:synthetic@host.invalid/t3-local",
    "https://host.invalid/t3-local/../t3-cloud",
    "https://host.invalid/a%2fb",
    "https://host.invalid/a//b",
  ])("rejects noncanonical or credential-bearing input %s", (input) => {
    expect(() => normalizeHttpBaseUrl(input)).toThrow();
  });
});
