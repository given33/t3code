import { describe, expect, it } from "vite-plus/test";

import {
  deviceBrowserOrigin,
  deviceSignInPage,
  loopbackUrlForDevice,
  presentDeviceBrowser,
} from "./browserTabs";

it("keeps web paths on their original site and rejects local or credential-bearing addresses", async () => {
  const url = "https://example.com/login";
  expect(deviceSignInPage(url + "?code=demo#private")).toBe(url);
  expect(deviceSignInPage("https://example.com/cdn-cgi/challenge-platform/test")).toBe(
    "https://example.com/",
  );
  expect(deviceSignInPage("https://example.com//other.example/entry")).toBe(
    "https://example.com//other.example/entry",
  );
  expect(await presentDeviceBrowser("https://localhost:8443")).toBe(false);
  expect(await presentDeviceBrowser("https://user@example.com")).toBe(false);
});

it("opens only the HTTPS site origin without transferring remote sign-in state", () => {
  expect(deviceBrowserOrigin("https://example.com:8443/sign-in/path?code=demo#private")).toBe(
    "https://example.com:8443",
  );
  for (const value of [
    "",
    "http://example.com",
    "file:///a",
    "https://localhost",
    "https://dev.localhost.",
    "https://127.0.0.2",
    "https://[::ffff:127.0.0.1]",
    "https://[::1]",
    "https://user@example.com",
  ]) {
    expect(deviceBrowserOrigin(value)).toBeNull();
  }
});

describe("loopbackUrlForDevice", () => {
  it("opens only the environment's loopback pages on this device", () => {
    expect(loopbackUrlForDevice("http://localhost:5173/app?x=1")).toBe(
      "http://localhost:5173/app?x=1",
    );
    expect(loopbackUrlForDevice("http://127.0.0.1:3000/")).toBe("http://127.0.0.1:3000/");
    expect(loopbackUrlForDevice("http://[::1]:3000/")).toBe("http://[::1]:3000/");
    // The unspecified address would name the phone's own interfaces.
    expect(loopbackUrlForDevice("http://0.0.0.0:3000/")).toBe("http://localhost:3000/");
    expect(loopbackUrlForDevice("http://[::]:3000/")).toBe("http://localhost:3000/");
    expect(loopbackUrlForDevice("https://example.com/")).toBeNull();
    expect(loopbackUrlForDevice("http://192.168.1.5:3000/")).toBeNull();
    expect(loopbackUrlForDevice("file:///tmp/a.html")).toBeNull();
    expect(loopbackUrlForDevice("")).toBeNull();
  });
});
