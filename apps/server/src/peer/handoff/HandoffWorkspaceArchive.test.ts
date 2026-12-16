import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Digest from "effect/crypto/Digest";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { MAX_HANDOFF_BUNDLE_BYTES } from "./HandoffGit.ts";
import * as Archive from "./HandoffWorkspaceArchive.ts";

const services = Layer.merge(NodeServices.layer, NodeCrypto.layer);
const folders = Effect.gen(function* () {
  const path = yield* Path.Path;
  const files = yield* FileSystem.FileSystem;
  const root = yield* files.makeTempDirectoryScoped();
  const source = path.join(root, "source");
  const target = path.join(root, "target");
  yield* files.makeDirectory(source);
  yield* files.makeDirectory(target);
  return { files, root, source, target, path };
});

it.live("restores binary and nested files in a private folder and undoes only that folder", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { files, root, source, target, path } = yield* folders;
      for (const name of [".git", "node_modules", "build", "dist", "nested"]) {
        yield* files.makeDirectory(path.join(source, name));
        yield* files.writeFile(path.join(source, name, "asset.bin"), Buffer.from([0, 255, 13]));
      }
      for (const name of [
        ".env.local",
        ".env",
        "private.pem",
        "test.key",
        "id_rsa",
        "id_ed25519",
        "credentials.json",
        "secrets.txt",
      ])
        yield* files.writeFileString(path.join(source, name), "excluded");
      if (yield* HostProcess.isWindows) {
        const junction = yield* ChildProcess.make(
          "powershell.exe",
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "New-Item -ItemType Junction -Path link -Target (Resolve-Path ..\\target).Path -ErrorAction Stop | Out-Null",
          ],
          { cwd: source },
        );
        expect(yield* junction.exitCode).toBe(0);
      } else yield* files.symlink(target, path.join(source, "link"));
      expect((yield* files.lstat(path.join(source, "link"))).type).toBe("SymbolicLink");
      yield* files.link(path.join(source, "test.key"), path.join(source, "hard"));
      yield* files.writeFileString(path.join(target, "original"), "unchanged");
      const packed = yield* Archive.pack(source, root);
      expect(packed.metadata).toMatchObject({ fileCount: 1, totalBytes: 3 });
      const restored = yield* Archive.applyArchive(target, packed.archivePath, packed.metadata);
      expect(restored.branch).toBeNull();
      expect([
        ...(yield* files.readFile(path.join(restored.worktreePath, "nested", "asset.bin"))),
      ]).toEqual([0, 255, 13]);
      yield* restored.undo;
      expect(yield* files.readDirectory(target)).toEqual(["original"]);
    }),
  ).pipe(Effect.provide(services)),
);

it.live(
  "rejects traversal, reserved paths, collisions and corrupt bodies without leaving files",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { files, root, target, path } = yield* folders;
        const archive = path.join(root, "bad.archive");
        const digest = yield* Digest.Digest;
        const hash = (bytes: string) => digest.digestHex(Digest.sha256, Buffer.from(bytes));
        const valid = yield* hash("x");
        const corrupt = yield* hash("y");
        for (const names of [
          ["../outside"],
          ["/absolute"],
          ["C:/root"],
          ["a\\b"],
          ["x\u0000"],
          [".git/config"],
          ["NUL.txt"],
          ["f", "F"],
          ["dir/file", "dir"],
          ["Dir/one", "dir/two"],
          ["ok", "corrupt"],
        ]) {
          const body =
            JSON.stringify(
              names.map((name) => ({ name, size: 1, hash: name === "corrupt" ? corrupt : valid })),
            ) +
            "\n" +
            "x".repeat(names.length);
          yield* files.writeFileString(archive, body);
          const error = yield* Effect.flip(
            Archive.applyArchive(target, archive, {
              fileCount: names.length,
              totalBytes: names.length,
              revision: yield* hash(body),
            }),
          );
          expect(error.reason).toBe("refused");
          expect(yield* files.readDirectory(target)).toEqual([]);
        }
      }),
    ).pipe(Effect.provide(services)),
);

it.live("refuses an oversized file before reading it", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { files, root, source, path } = yield* folders;
      const large = path.join(source, "large");
      yield* files.writeFileString(large, "x");
      yield* files.truncate(large, MAX_HANDOFF_BUNDLE_BYTES + 1);
      expect((yield* Effect.flip(Archive.pack(source, root))).message).toContain("50 MiB");
    }),
  ).pipe(Effect.provide(services)),
);
