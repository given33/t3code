import { ThreadHandoffError, type OrchestratorMcpThreadImportInput } from "@t3tools/contracts";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { MAX_HANDOFF_BUNDLE_BYTES } from "./HandoffGit.ts";

export type Dependencies = FileSystem.FileSystem | Path.Path | Digest.Digest;
const MAX_FILES = 4096;
const MAX_MANIFEST = 2 * 1024 * 1024;
const manifest = Schema.Array(
  Schema.Struct({
    name: Schema.String,
    size: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    hash: Schema.String,
  }),
).check(Schema.isMaxLength(MAX_FILES));
const decodeManifest = Schema.decodeUnknownEffect(Schema.fromJsonString(manifest));
const encodeManifest = Schema.encodeEffect(Schema.fromJsonString(manifest));
const encodeMetadata = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const ignored =
  /^(?:\.git|node_modules|dist|build|\.ssh|\.aws|\.gnupg|\.npmrc|\.netrc|\.env(?:\..*)?|id_(?:rsa|ed25519|dsa|ecdsa)(?:\..*)?|\.?credentials.*|\.?secrets.*|.*\.(?:pem|key|p8|p12|pfx))$/i;
const reserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const invalid = () =>
  new ThreadHandoffError({
    reason: "refused",
    message:
      "The workspace archive contains an unsafe path or invalid file data. Check the folder and try again.",
  });
const overLimit = () =>
  new ThreadHandoffError({
    reason: "refused",
    message:
      "The workspace exceeds the handoff limit of 4096 files or 50 MiB. Move large files out of the folder and try again.",
  });
const isHandoffError = Schema.is(ThreadHandoffError);
const archiveError = (cause: unknown) =>
  isHandoffError(cause)
    ? cause
    : new ThreadHandoffError({
        reason: "failed",
        message:
          "Could not read or restore the workspace archive. Check folder permissions and available space.",
        cause,
      });

function validNames(files: typeof manifest.Type) {
  const entries = new Map<string, string>();
  for (const { name } of files) {
    const parts = name.split("/");
    if (parts.length > 64 || name.length > 4096) return false;
    let prefix = "";
    for (const [index, part] of parts.entries()) {
      if (
        !part ||
        part.length > 255 ||
        /[\\:<>"|?*]|[. ]$/.test(part) ||
        /\p{Cc}/u.test(part) ||
        reserved.test(part) ||
        ignored.test(part)
      )
        return false;
      prefix += `/${part}`;
      const key = prefix.normalize("NFC").toLowerCase();
      const directory = index < parts.length - 1;
      const previous = entries.get(key);
      if (previous !== undefined && (!directory || previous !== `${prefix}/`)) return false;
      entries.set(key, directory ? `${prefix}/` : prefix);
    }
  }
  return true;
}

const regular = (stat: FileSystem.File.Info) =>
  stat.type === "File" && Option.getOrNull(stat.nlink) === 1n;
const modified = (stat: FileSystem.File.Info) => Option.getOrNull(stat.mtime)?.getTime();
const listFiles = Effect.fn("HandoffWorkspaceArchive.listFiles")(function* (
  cwd: string,
  limit: number,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if ((yield* fs.lstat(cwd)).type !== "Directory") return yield* invalid();
  const root = yield* fs.realPath(cwd);
  const files: Array<{ name: string; absolute: string; stat: FileSystem.File.Info }> = [];
  const directories = [""];
  let inspected = 0;
  for (const directory of directories) {
    const current = path.join(root, directory);
    if (
      (yield* fs.lstat(current)).type !== "Directory" ||
      (yield* fs.realPath(current)) !== current
    )
      return yield* invalid();
    const children = yield* fs.readDirectory(current);
    inspected += children.length;
    if (inspected > limit * 4) return yield* overLimit();
    for (const child of children) {
      if (ignored.test(child)) continue;
      const name = directory ? `${directory}/${child}` : child;
      const absolute = path.join(root, name);
      const stat = yield* fs.lstat(absolute);
      if (stat.type === "Directory") {
        if (name.split("/").length >= 64) return yield* overLimit();
        directories.push(name);
      } else if (regular(stat)) {
        if (files.length >= limit) return yield* overLimit();
        files.push({ name, absolute, stat });
      }
    }
  }
  return files.sort((left, right) =>
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
  );
});

export const metadataRevision = Effect.fn("HandoffWorkspaceArchive.metadataRevision")(function* (
  cwd: string,
) {
  const digest = yield* Digest.Digest;
  const files = yield* listFiles(cwd, 512);
  const metadata = yield* encodeMetadata(
    files.map(({ name, stat }) => [name, Number(stat.size), modified(stat)]),
  );
  return yield* digest.digestHex(Digest.sha256, Buffer.from(metadata));
});

const readFile = Effect.fn("HandoffWorkspaceArchive.readFile")(function* (
  absolute: string,
  stat: FileSystem.File.Info,
) {
  const fs = yield* FileSystem.FileSystem;
  if (
    !regular(stat) ||
    Number(stat.size) > MAX_HANDOFF_BUNDLE_BYTES ||
    (yield* fs.realPath(absolute)) !== absolute
  )
    return yield* invalid();
  const handle = yield* fs.open(absolute, { flag: "r" });
  const opened = yield* handle.stat;
  if (
    !regular(opened) ||
    opened.dev !== stat.dev ||
    Option.getOrNull(opened.ino) !== Option.getOrNull(stat.ino) ||
    opened.size !== stat.size
  )
    return yield* invalid();
  const data = Buffer.alloc(Number(stat.size));
  let offset = 0;
  while (offset < data.length) {
    const count = yield* handle.read(data.subarray(offset));
    if (!count) return yield* invalid();
    offset += count;
  }
  const after = yield* handle.stat;
  if (after.size !== stat.size || modified(after) !== modified(stat)) return yield* invalid();
  return data;
}, Effect.scoped);

export const pack = Effect.fn("HandoffWorkspaceArchive.pack")(function* (
  cwd: string,
  outDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const files = yield* listFiles(cwd, MAX_FILES);
  const totalBytes = files.reduce((sum, file) => sum + Number(file.stat.size), 0);
  if (totalBytes > MAX_HANDOFF_BUNDLE_BYTES) return yield* overLimit();
  const entries = [];
  const chunks = [];
  for (const { name, absolute, stat } of files) {
    const data = yield* readFile(absolute, stat);
    entries.push({ name, size: data.length, hash: yield* digest.digestHex(Digest.sha256, data) });
    chunks.push(data);
  }
  if (!validNames(entries)) return yield* invalid();
  const header = Buffer.from((yield* encodeManifest(entries)) + "\n");
  if (header.length > MAX_MANIFEST || header.length + totalBytes > MAX_HANDOFF_BUNDLE_BYTES)
    return yield* overLimit();
  const bytes = Buffer.concat([header, ...chunks]);
  const archivePath = path.join(outDir, "workspace.t3archive");
  yield* fs.writeFile(archivePath, bytes, { flag: "wx", mode: 0o600 });
  return {
    archivePath,
    sizeBytes: bytes.length,
    metadata: {
      fileCount: entries.length,
      totalBytes,
      revision: yield* digest.digestHex(Digest.sha256, bytes),
    },
  };
}, Effect.mapError(archiveError));

export const applyArchive = Effect.fn("HandoffWorkspaceArchive.applyArchive")(function* (
  repoRoot: string,
  archivePath: string,
  metadata: Omit<NonNullable<OrchestratorMcpThreadImportInput["workspaceArchive"]>, "attachmentId">,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const bytes = yield* readFile(archivePath, yield* fs.lstat(archivePath));
  const headerEnd = bytes.indexOf(10);
  if (
    headerEnd < 0 ||
    headerEnd >= MAX_MANIFEST ||
    (yield* digest.digestHex(Digest.sha256, bytes)) !== metadata.revision
  )
    return yield* invalid();
  const files = yield* decodeManifest(bytes.toString("utf8", 0, headerEnd)).pipe(
    Effect.mapError(invalid),
  );
  let offset = headerEnd + 1;
  if (
    files.length !== metadata.fileCount ||
    bytes.length - offset !== metadata.totalBytes ||
    !validNames(files)
  )
    return yield* invalid();
  const root = yield* fs.realPath(repoRoot);
  return yield* Effect.acquireUseRelease(
    fs.makeTempDirectory({ directory: root, prefix: "handoff-" }),
    (worktreePath) =>
      Effect.gen(function* () {
        const created = new Set([worktreePath]);
        for (const file of files) {
          const data = bytes.subarray(offset, offset + file.size);
          if (
            data.length !== file.size ||
            (yield* digest.digestHex(Digest.sha256, data)) !== file.hash
          )
            return yield* invalid();
          offset += file.size;
          let parent = worktreePath;
          for (const part of file.name.split("/").slice(0, -1)) {
            if ((yield* fs.realPath(parent)) !== parent) return yield* invalid();
            parent = path.join(parent, part);
            if (!created.has(parent)) {
              yield* fs.makeDirectory(parent, { mode: 0o700 });
              created.add(parent);
            }
          }
          if ((yield* fs.realPath(parent)) !== parent) return yield* invalid();
          yield* fs.writeFile(path.join(worktreePath, file.name), data, {
            flag: "wx",
            mode: 0o600,
          });
        }
        if (offset !== bytes.length) return yield* invalid();
        return {
          worktreePath,
          branch: null,
          undo: fs.remove(worktreePath, { recursive: true, force: true }).pipe(Effect.orDie),
        };
      }),
    (worktreePath, exit) =>
      exit._tag === "Failure"
        ? fs.remove(worktreePath, { recursive: true, force: true }).pipe(Effect.orDie)
        : Effect.void,
  );
}, Effect.mapError(archiveError));
