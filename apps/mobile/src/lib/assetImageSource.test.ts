import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { scopedAssetImageSource } from "./assetImageCache";

const environmentId = EnvironmentId.make("environment-1");
const assetImageSource = scopedAssetImageSource.bind(null, () => "viewer");

describe("assetImageSource", () => {
  it("caches an attachment under one key across re-signed URLs", () => {
    const resource = { _tag: "attachment", attachmentId: "thread-1-photo.jpg" } as const;
    const first = assetImageSource(
      environmentId,
      resource,
      "https://host/api/assets/token-a/p.jpg",
    );
    const second = assetImageSource(
      environmentId,
      resource,
      "https://host/api/assets/token-b/p.jpg",
    );

    expect(first.cacheKey).toBeDefined();
    expect(first.cacheKey).not.toContain("token-a");
    expect(
      assetImageSource(environmentId, resource, "https://other.invalid/p.jpg").cacheKey,
    ).not.toBe(first.cacheKey);
    expect(
      scopedAssetImageSource(() => "another-viewer", environmentId, resource, first.uri!).cacheKey,
    ).not.toBe(first.cacheKey);
    expect(
      scopedAssetImageSource(() => undefined, environmentId, resource, first.uri!).cacheKey,
    ).toBeUndefined();
    expect(assetImageSource(environmentId, resource, "file:///cache/host-scoped.png")).toEqual({
      uri: "file:///cache/host-scoped.png",
    });
    expect(second).toStrictEqual({
      uri: "https://host/api/assets/token-b/p.jpg",
      cacheKey: first.cacheKey,
    });
    expect(
      assetImageSource(EnvironmentId.make("environment-2"), resource, "https://other/p.jpg")
        .cacheKey,
    ).not.toBe(first.cacheKey);
  });

  it("keys host files by the revision the server read, and by URL without one", () => {
    const resource = {
      _tag: "media-file",
      threadId: ThreadId.make("thread-1"),
      path: "docs/shot.png",
    } as const;
    const first = assetImageSource(
      environmentId,
      resource,
      "https://host/api/assets/token-a/shot.png",
      "1:2:5:1000:1000",
    );

    expect(first.cacheKey).toBeDefined();
    expect(
      assetImageSource(
        environmentId,
        resource,
        "https://host/api/assets/token-b/shot.png",
        "1:2:5:1000:1000",
      ),
    ).toStrictEqual({ uri: "https://host/api/assets/token-b/shot.png", cacheKey: first.cacheKey });
    expect(
      assetImageSource(environmentId, resource, first.uri!, "1:2:5:2000:2000").cacheKey,
    ).not.toBe(first.cacheKey);
    expect(
      assetImageSource(
        environmentId,
        { ...resource, path: "docs/other.png" },
        first.uri!,
        "1:2:5:1000:1000",
      ).cacheKey,
    ).not.toBe(first.cacheKey);
    expect(
      assetImageSource(EnvironmentId.make("environment-2"), resource, first.uri!, "1:2:5:1000:1000")
        .cacheKey,
    ).not.toBe(first.cacheKey);
    expect(
      assetImageSource(
        environmentId,
        { _tag: "draft-workspace-file", cwd: "/repo", path: "logo.png" },
        "https://host/api/assets/token-a/logo.png",
      ),
    ).toStrictEqual({ uri: "https://host/api/assets/token-a/logo.png" });
  });
});
