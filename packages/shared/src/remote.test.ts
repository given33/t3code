import { describe, expect, it } from "vite-plus/test";

import {
  buildPairingAppLink,
  readHostedPairingRequest,
  readPairingAppLink,
  RemoteBackendUrlInvalidError,
  RemoteBackendUrlMissingError,
  RemotePairingTokenMissingError,
  RemotePairingUrlInvalidError,
  resolveRemotePairingTarget,
} from "./remote.ts";

describe("remote", () => {
  it("derives backend urls and token from a pairing url", () => {
    expect(
      resolveRemotePairingTarget({
        pairingUrl: "https://remote.example.com/pair#token=pairing-token",
      }),
    ).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://remote.example.com/",
      wsBaseUrl: "wss://remote.example.com/",
    });
  });

  it("accepts pairing urls that still use a query token", () => {
    expect(
      resolveRemotePairingTarget({
        pairingUrl: "https://remote.example.com/pair?token=pairing-token",
      }),
    ).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://remote.example.com/",
      wsBaseUrl: "wss://remote.example.com/",
    });
  });

  it("derives backend urls from hosted app pairing links", () => {
    expect(
      resolveRemotePairingTarget({
        pairingUrl:
          "https://app.t3.codes/pair?host=https%3A%2F%2Fdesktop.tailnet.ts.net%3A44342%2F#token=pairing-token",
      }),
    ).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://desktop.tailnet.ts.net:44342/",
      wsBaseUrl: "wss://desktop.tailnet.ts.net:44342/",
    });
  });

  it("derives backend urls from a host and pairing code", () => {
    expect(
      resolveRemotePairingTarget({
        host: "https://remote.example.com",
        pairingCode: "pairing-token",
      }),
    ).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://remote.example.com/",
      wsBaseUrl: "wss://remote.example.com/",
    });
  });

  it("treats a protocol-relative host as https", () => {
    expect(
      resolveRemotePairingTarget({
        host: "//remote.example.com",
        pairingCode: "pairing-token",
      }),
    ).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://remote.example.com/",
      wsBaseUrl: "wss://remote.example.com/",
    });
  });

  it("collapses extra leading slashes instead of producing an empty host", () => {
    expect(
      resolveRemotePairingTarget({
        host: "///example.com",
        pairingCode: "pairing-token",
      }),
    ).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://example.com/",
      wsBaseUrl: "wss://example.com/",
    });
  });

  it("does not double-prepend https when the host already carries a scheme", () => {
    expect(
      resolveRemotePairingTarget({
        host: "//https://example.com",
        pairingCode: "pairing-token",
      }),
    ).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://example.com/",
      wsBaseUrl: "wss://example.com/",
    });
  });

  it("preserves host ports when normalizing a bare host input", () => {
    expect(
      resolveRemotePairingTarget({
        host: "myserver.com:3000",
        pairingCode: "pairing-token",
      }),
    ).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://myserver.com:3000/",
      wsBaseUrl: "wss://myserver.com:3000/",
    });
  });

  it.each([
    [
      "https://host.example.invalid",
      "https://host.example.invalid/",
      "wss://host.example.invalid/",
    ],
    [
      "https://host.example.invalid/",
      "https://host.example.invalid/",
      "wss://host.example.invalid/",
    ],
    [
      "http://host.example.invalid:8317/",
      "http://host.example.invalid:8317/",
      "ws://host.example.invalid:8317/",
    ],
    [
      "https://host.example.invalid/t3-local",
      "https://host.example.invalid/t3-local/",
      "wss://host.example.invalid/t3-local/",
    ],
    [
      "https://host.example.invalid/t3-local/",
      "https://host.example.invalid/t3-local/",
      "wss://host.example.invalid/t3-local/",
    ],
    [
      "https://host.example.invalid/team/t3-local/?old=value#stale",
      "https://host.example.invalid/team/t3-local/",
      "wss://host.example.invalid/team/t3-local/",
    ],
    [
      "//host.example.invalid/t3-local",
      "https://host.example.invalid/t3-local/",
      "wss://host.example.invalid/t3-local/",
    ],
    [
      "host.example.invalid:8317/team/t3-local",
      "https://host.example.invalid:8317/team/t3-local/",
      "wss://host.example.invalid:8317/team/t3-local/",
    ],
    [
      "ws://host.example.invalid/t3-local",
      "http://host.example.invalid/t3-local/",
      "ws://host.example.invalid/t3-local/",
    ],
    [
      "wss://host.example.invalid/team/t3-local/",
      "https://host.example.invalid/team/t3-local/",
      "wss://host.example.invalid/team/t3-local/",
    ],
    [
      "wss://host.example.invalid/team/t3-local/ws?old=value#stale",
      "https://host.example.invalid/team/t3-local/",
      "wss://host.example.invalid/team/t3-local/",
    ],
    ["ws://host.example.invalid/ws/", "http://host.example.invalid/", "ws://host.example.invalid/"],
  ])("preserves the backend prefix for host %s", (host, httpBaseUrl, wsBaseUrl) => {
    expect(resolveRemotePairingTarget({ host, pairingCode: "pairing-code" })).toEqual({
      credential: "pairing-code",
      httpBaseUrl,
      wsBaseUrl,
    });
  });

  it.each([
    [
      "https://host.example.invalid",
      "https://host.example.invalid/",
      "wss://host.example.invalid/",
    ],
    [
      "https://host.example.invalid/t3-local",
      "https://host.example.invalid/t3-local/",
      "wss://host.example.invalid/t3-local/",
    ],
    [
      "https://host.example.invalid/team/t3-local/?old=value#stale",
      "https://host.example.invalid/team/t3-local/",
      "wss://host.example.invalid/team/t3-local/",
    ],
    [
      "wss://host.example.invalid/team/t3-local/ws/",
      "https://host.example.invalid/team/t3-local/",
      "wss://host.example.invalid/team/t3-local/",
    ],
    [
      "ws://host.example.invalid/t3-local/",
      "http://host.example.invalid/t3-local/",
      "ws://host.example.invalid/t3-local/",
    ],
  ])(
    "preserves the backend prefix through hosted pairing for %s",
    (host, httpBaseUrl, wsBaseUrl) => {
      const url = new URL("https://app.t3.codes/pair");
      url.searchParams.set("host", host);
      url.searchParams.set("label", "Backend");
      url.searchParams.set("token", "legacy-token");
      url.hash = "token=pairing-token";

      const request = readHostedPairingRequest(url);
      expect(request).toEqual({ host, token: "pairing-token", label: "Backend" });
      if (request === null) throw new Error("Expected a hosted pairing request.");
      const expected = { credential: "pairing-token", httpBaseUrl, wsBaseUrl };
      expect(resolveRemotePairingTarget({ pairingUrl: url.toString() })).toEqual(expected);
      expect(
        resolveRemotePairingTarget({ host: request.host, pairingCode: request.token }),
      ).toEqual(expected);
    },
  );

  it.each([
    [
      "https://host.example.invalid/#token=pairing-token",
      "https://host.example.invalid/",
      "wss://host.example.invalid/",
    ],
    [
      "https://host.example.invalid/t3-local#token=pairing-token",
      "https://host.example.invalid/t3-local/",
      "wss://host.example.invalid/t3-local/",
    ],
    [
      "https://host.example.invalid/t3-local/pair#token=pairing-token",
      "https://host.example.invalid/t3-local/",
      "wss://host.example.invalid/t3-local/",
    ],
    [
      "https://host.example.invalid/team/t3-local/pair/?token=pairing-token&old=value#stale",
      "https://host.example.invalid/team/t3-local/",
      "wss://host.example.invalid/team/t3-local/",
    ],
    [
      "http://host.example.invalid/team/t3-local/pair#token=pairing-token",
      "http://host.example.invalid/team/t3-local/",
      "ws://host.example.invalid/team/t3-local/",
    ],
    [
      "wss://host.example.invalid/team/t3-local/ws#token=pairing-token",
      "https://host.example.invalid/team/t3-local/",
      "wss://host.example.invalid/team/t3-local/",
    ],
    [
      "ws://host.example.invalid/ws/#token=pairing-token",
      "http://host.example.invalid/",
      "ws://host.example.invalid/",
    ],
  ])("derives the backend prefix from pairing url %s", (pairingUrl, httpBaseUrl, wsBaseUrl) => {
    expect(resolveRemotePairingTarget({ pairingUrl })).toEqual({
      credential: "pairing-token",
      httpBaseUrl,
      wsBaseUrl,
    });
  });

  it.each([
    "/t3-local/../t3-cloud",
    "/t3-local/./nested",
    "/t3-local/%2e%2e/t3-cloud",
    "/t3-local/%2E/nested",
    "/t3-local/a%2fb",
    "/t3-local/a%5Cb",
    "/t3-local/%252e%252e/t3-cloud",
    "/t3-local/a//b",
    "/t3-local/\\other",
    "/t3-local/%",
    "/t3-local/%zz",
    "/t3-local/%E0%A4%A",
  ])("rejects unsafe path %s with the existing structural errors", (pathname) => {
    const host = `https://host.example.invalid${pathname}`;
    expect(() => resolveRemotePairingTarget({ host, pairingCode: "pairing-code" })).toThrowError(
      expect.objectContaining({ _tag: "RemoteBackendUrlInvalidError", source: "direct-host" }),
    );

    const hosted = new URL("https://app.t3.codes/pair#token=pairing-token");
    hosted.searchParams.set("host", host);
    expect(() => resolveRemotePairingTarget({ pairingUrl: hosted.toString() })).toThrowError(
      expect.objectContaining({
        _tag: "RemoteBackendUrlInvalidError",
        source: "hosted-pairing-host",
      }),
    );
    expect(() =>
      resolveRemotePairingTarget({ pairingUrl: `${host}/pair#token=pairing-token` }),
    ).toThrowError(RemotePairingUrlInvalidError);
  });

  it("keeps backend URL protocol and parse errors distinct from pairing URL errors", () => {
    expect(() =>
      resolveRemotePairingTarget({
        host: "ftp://host.example.invalid/t3-local",
        pairingCode: "code",
      }),
    ).toThrowError(
      expect.objectContaining({
        _tag: "RemoteBackendUrlInvalidError",
        source: "direct-host",
        protocol: "ftp:",
      }),
    );
    expect(() =>
      resolveRemotePairingTarget({ host: "https://[", pairingCode: "code" }),
    ).toThrowError(RemoteBackendUrlInvalidError);
    expect(() => resolveRemotePairingTarget({ pairingUrl: "invalid URL" })).toThrowError(
      RemotePairingUrlInvalidError,
    );
  });

  it("rejects unsupported direct pairing URL protocols", () => {
    let pairingUrlError: unknown;
    try {
      resolveRemotePairingTarget({
        pairingUrl: "ftp://remote.example.com/pair#token=pairing-token",
      });
    } catch (cause) {
      pairingUrlError = cause;
    }

    expect(pairingUrlError).toBeInstanceOf(RemotePairingUrlInvalidError);
    expect(pairingUrlError).toMatchObject({ protocol: "ftp:" });
    expect((pairingUrlError as RemotePairingUrlInvalidError).cause).toBeUndefined();
  });

  it("uses distinct structural errors for missing pairing inputs", () => {
    expect(() => resolveRemotePairingTarget({})).toThrowError(RemoteBackendUrlMissingError);
    expect(() =>
      resolveRemotePairingTarget({ pairingUrl: "https://remote.example.com/pair" }),
    ).toThrowError(RemotePairingTokenMissingError);
    expect(() =>
      resolveRemotePairingTarget({
        host: "https://user:secret@remote.example.com/path?token=sensitive#fragment",
      }),
    ).toThrowError(
      expect.objectContaining({
        _tag: "RemotePairingCodeMissingError",
        host: "remote.example.com",
      }),
    );
  });

  it("round-trips pairing urls through app links on every channel scheme", () => {
    const pairingUrl = "https://vps.example.com/pair#token=ABC123";
    const appLink = buildPairingAppLink(pairingUrl);
    expect(appLink.startsWith("t3code://pair?")).toBe(true);
    expect(readPairingAppLink(appLink)).toBe(pairingUrl);
    expect(readPairingAppLink(appLink.replace("t3code:", "t3code-dev:"))).toBe(pairingUrl);
    expect(readPairingAppLink("t3code://pair")).toBeNull();
    expect(readPairingAppLink(appLink.replace("//pair?", "//pair/other?"))).toBeNull();
    expect(
      readPairingAppLink(`t3code://threads?pairingUrl=${encodeURIComponent(pairingUrl)}`),
    ).toBeNull();
    expect(
      readPairingAppLink(`https://pair?pairingUrl=${encodeURIComponent(pairingUrl)}`),
    ).toBeNull();
  });
});
