import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { PrimaryConnectionTarget, type PreparedConnection } from "../connection/model.ts";
import { environmentEndpointUrl, environmentRpcSocketUrl } from "../environment/endpoint.ts";
import {
  remoteApiBaseUrl,
  makeEnvironmentHttpApiUrlBuilder,
  layerRemoteHttpClient,
} from "../rpc/http.ts";
import { resolveAssetUrl } from "../state/assets.ts";
import { resolveDeviceHubAccess } from "../state/deviceHubAccess.ts";
import { executeAuthenticatedEnvironmentHttpRequest } from "../state/environmentHttpAuth.ts";
import { getEnvironmentSpeechStreamUrl } from "../voice-input/environment.ts";
import { webhookAddress } from "../webhookAddress.ts";
import { connectionRouteId, mergeLearnedRoutes } from "../connection/routes.ts";
import { bearerConnectionId } from "../connection/onboarding.ts";
import type { MagpieNativeRequestInit } from "./magpieBridgeTypes.ts";

const auth = { _tag: "NativeSession", hostId: "paired-host", generation: 7 } as const;
const target = new PrimaryConnectionTarget({
  environmentId: EnvironmentId.make("native-env"),
  label: "Native",
  httpBaseUrl: "https://host.invalid/t3-local/",
  wsBaseUrl: "wss://host.invalid/t3-local/ws",
  nativeSession: auth,
});
const prepared: PreparedConnection = {
  environmentId: target.environmentId,
  label: target.label,
  httpBaseUrl: target.httpBaseUrl,
  socketUrl: target.wsBaseUrl,
  httpAuthorization: auth,
  target,
};

describe("Magpie prefix boundaries", () => {
  it.each(["t3-local", "t3-cloud"])(
    "preserves %s across API, WSS, assets, webhooks and speech",
    (prefix) => {
      const base = `https://host.invalid/${prefix}`;
      expect(environmentEndpointUrl(`${base}?old=1#old`, "/api/auth/session")).toBe(
        `${base}/api/auth/session`,
      );
      expect(environmentEndpointUrl(base, `/api/assets/a?signature=abc`)).toBe(
        `${base}/api/assets/a?signature=abc`,
      );
      expect(remoteApiBaseUrl(base)).toBe(`${base}/`);
      expect(makeEnvironmentHttpApiUrlBuilder(base).auth.session()).toBe(
        `${base}/api/auth/session`,
      );
      expect(environmentRpcSocketUrl(base.replace("https:", "wss:")).href).toBe(
        `wss://host.invalid/${prefix}/ws`,
      );
      expect(environmentRpcSocketUrl(`wss://host.invalid/${prefix}/ws`).href).toBe(
        `wss://host.invalid/${prefix}/ws`,
      );
      expect(resolveAssetUrl(base, "/api/assets/a?signature=abc")).toBe(
        `${base}/api/assets/a?signature=abc`,
      );
      expect(
        webhookAddress({ url: null, path: "/api/hooks/a", hasSecret: false }, base).address,
      ).toBe(`${base}/api/hooks/a`);
    },
  );
  it("appends API paths even when the prefix itself is an API namespace", () => {
    expect(environmentEndpointUrl("https://host.invalid/api", "/api/auth/session")).toBe(
      "https://host.invalid/api/api/auth/session",
    );
  });
  it("preserves signed absolute assets and refuses credential-bearing foreign assets", () => {
    expect(resolveAssetUrl(target.httpBaseUrl, "https://cdn.invalid/a?signature=signed")).toBe(
      "https://cdn.invalid/a?signature=signed",
    );
    for (const url of [
      "//other.invalid/a",
      "https://user:secret@other.invalid/a",
      "https://other.invalid/a?access_token=secret",
      "javascript:alert(1)",
    ])
      expect(resolveAssetUrl(target.httpBaseUrl, url)).toBeNull();
    for (const path of ["../api", "/%2e%2e/api", "//other.invalid/api", "/a%2fb", "/a\\b"])
      expect(() => environmentEndpointUrl(target.httpBaseUrl, path)).toThrow();
  });
  it("isolates same-origin prefixes and prevents native route learning", () => {
    expect(bearerConnectionId(target.environmentId, target.httpBaseUrl)).not.toBe(
      bearerConnectionId(target.environmentId, "https://host.invalid/t3-cloud"),
    );
    expect(connectionRouteId(target)).toContain("native:paired-host:https://host.invalid/t3-local");
    const cloud = new PrimaryConnectionTarget({
      ...target,
      httpBaseUrl: "https://host.invalid/t3-cloud/",
    });
    expect(connectionRouteId(cloud)).not.toBe(connectionRouteId(target));
    const route = { target, profile: Option.none() };
    expect(
      mergeLearnedRoutes({
        entry: { ...route, enabled: true },
        activeRoute: route,
        reported: [{ httpBaseUrl: "https://unreviewed.invalid/t3-cloud" }],
        allowInsecure: false,
      }),
    ).toBeNull();
  });
  it.effect("keeps native media and voice authenticated without exposing a ticket", () =>
    Effect.gen(function* () {
      const access = yield* resolveDeviceHubAccess({ prepared, hubBasePath: "/api/devices" }).pipe(
        Effect.provide(
          layerRemoteHttpClient(async () => {
            throw new Error("Native media must not request a JS ticket");
          }),
        ),
      );
      expect(access).toEqual({
        httpBase: "https://host.invalid/t3-local/api/devices",
        wsBase: "wss://host.invalid/t3-local/api/devices",
        query: {},
        credentials: false,
        nativeSession: { hostId: auth.hostId, generation: auth.generation },
      });
      expect(
        yield* getEnvironmentSpeechStreamUrl(prepared).pipe(
          Effect.provide(
            layerRemoteHttpClient(async () => {
              throw new Error("No ticket in JS");
            }),
          ),
        ),
      ).toBe("wss://host.invalid/t3-local/ws/voice");
    }),
  );
  it.effect(
    "sends only the native handle through fetch context, with cookies and redirects disabled",
    () =>
      Effect.gen(function* () {
        const calls: { url: string; init: MagpieNativeRequestInit | undefined }[] = [];
        const result = yield* executeAuthenticatedEnvironmentHttpRequest({
          prepared,
          signer: Option.none(),
          remoteAuthorization: Option.none(),
          group: "auth",
          method: "GET",
          timeoutMs: 1000,
          url: (urls) => urls.session(),
          request: ({ client, headers }) => client.session({ headers }),
        }).pipe(
          Effect.provide(
            layerRemoteHttpClient(async (url, init) => {
              calls.push({ url: String(url), init });
              return Response.json({
                authenticated: false,
                auth: {
                  policy: "remote-reachable",
                  bootstrapMethods: [],
                  sessionMethods: [],
                  sessionCookieName: "t3_session",
                },
              });
            }),
          ),
        );
        expect(result.authenticated).toBe(false);
        expect(calls[0]?.url).toBe("https://host.invalid/t3-local/api/auth/session");
        expect(calls[0]?.init).toMatchObject({
          credentials: "omit",
          redirect: "error",
          magpieNativeSession: { hostId: "paired-host", generation: 7 },
        });
        expect(new Headers(calls[0]?.init?.headers).has("authorization")).toBe(false);
        expect(JSON.stringify(auth)).not.toMatch(/token|cookie|secret/i);
      }),
  );
});

it.effect(
  "keeps the prefix when bearer speech requests derive the stream from a ticket endpoint",
  () =>
    Effect.gen(function* () {
      const bearer: PreparedConnection = {
        ...prepared,
        httpAuthorization: { _tag: "Bearer", token: "synthetic" },
      };
      const urls: string[] = [];
      const socket = yield* getEnvironmentSpeechStreamUrl(bearer).pipe(
        Effect.provide(
          layerRemoteHttpClient(async (input) => {
            urls.push(String(input));
            return Response.json({
              ticket: "synthetic-short-lived-ticket",
              expiresAt: "2040-01-01T00:00:00.000Z",
            });
          }),
        ),
      );
      expect(urls).toEqual(["https://host.invalid/t3-local/api/auth/websocket-ticket/media"]);
      expect(socket).toBe(
        "wss://host.invalid/t3-local/ws/voice?wsTicket=synthetic-short-lived-ticket",
      );
    }),
);
