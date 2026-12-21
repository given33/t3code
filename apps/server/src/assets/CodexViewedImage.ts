import { CodexSettings, type ThreadId, type TurnItemId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { readImageDimensions } from "@t3tools/shared/imageDimensions";
import { isNetworkPath } from "@t3tools/shared/path";
import { MAX_TOOL_OUTPUT_IMAGE_BASE64_LENGTH } from "@t3tools/shared/toolOutput";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import { resolveCodexHomeLayout } from "../provider/Drivers/CodexHomeLayout.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { openMediaFile, type OpenMediaFile } from "./MediaFile.ts";

type Location = {
  offset: number;
  length: number;
  batch?: { callId: string; index: number; path: string };
};
const indices = new Map<string, Promise<Map<string, Location>>>();
const decodeSettings = Schema.decodeOption(CodexSettings);
const isUuid = Schema.is(Schema.String.check(Schema.isUUID()));
const maxLineBytes = MAX_TOOL_OUTPUT_IMAGE_BASE64_LENGTH + 8192;

// exec emits ImageView events with their own IDs, then one ordered image array for the call.
// The events have no parent ID. Discard overlapping or mismatched batches rather than guessing.
function execImageIndexer(locations: Map<string, Location>) {
  const pending = new Set<string>();
  let views: { id: string; path: string }[] | null = null;
  return (line: Buffer, position: Location) => {
    if (!line.includes('"custom_tool_call') && !line.includes('"ImageView"')) return;
    let event;
    try {
      event = JSON.parse(line.toString());
    } catch {
      views = null;
      return;
    }
    const payload = event?.payload;
    if (
      event?.type === "event_msg" &&
      payload?.type === "item_completed" &&
      payload.item?.type === "ImageView"
    ) {
      const { id, path } = payload.item;
      if (typeof id === "string" && typeof path === "string" && views && views.length < 256)
        views.push({ id, path });
      else views = null;
      return;
    }
    const callId = payload?.call_id;
    if (event?.type !== "response_item" || typeof callId !== "string") return;
    if (payload.type === "custom_tool_call" && payload.name === "exec") {
      views = pending.size === 0 ? [] : null;
      pending.add(callId);
      return;
    }
    if (payload.type !== "custom_tool_call_output" || !pending.delete(callId)) return;
    const batch = views;
    views = null;
    if (!batch?.length || !Array.isArray(payload.output)) return;
    const images = payload.output.filter((part: { type?: string }) => part?.type === "input_image");
    if (
      images.length !== batch.length ||
      new Set(batch.map((view) => view.id)).size !== batch.length
    )
      return;
    for (const [index, view] of batch.entries()) {
      if (locations.size >= 20000) break;
      locations.set(view.id, { ...position, batch: { callId, index, path: view.path } });
    }
  };
}

async function indexImages(file: OpenMediaFile) {
  const locations = new Map<string, Location>();
  const indexExec = execImageIndexer(locations);
  const chunk = Buffer.alloc(256 * 1024);
  let offset = 0;
  let start = 0;
  let parts: Buffer[] = [];
  while (offset < Number(file.info.size)) {
    const { bytesRead } = await file.handle.read(chunk, 0, chunk.length, offset);
    if (!bytesRead) break;
    let cursor = 0;
    while (cursor < bytesRead) {
      const end = chunk.subarray(0, bytesRead).indexOf(10, cursor);
      const next = end < 0 ? bytesRead : end;
      const length = offset + next - start;
      if (length <= maxLineBytes) parts.push(Buffer.from(chunk.subarray(cursor, next)));
      if (end < 0) break;
      if (length <= maxLineBytes && locations.size < 20000) {
        const line = parts.length === 1 ? parts[0]! : Buffer.concat(parts);
        indexExec(line, { offset: start, length });
        if (line.includes('"function_call_output"') && line.includes('"input_image"')) {
          const call = /"call_id"\s*:\s*"([\w-]{1,256})"/.exec(line.subarray(0, 2048).toString());
          if (call) locations.set(call[1]!, { offset: start, length });
        }
      }
      cursor = end + 1;
      start = offset + cursor;
      parts = [];
    }
    offset += bytesRead;
  }
  return locations;
}

export async function readViewedImageRecord(
  file: OpenMediaFile,
  callId: string,
  viewedPath?: string,
  viewedUrl?: string,
) {
  const { dev, ino, size, mtimeNs } = file.info;
  const key = `${dev}:${ino}:${size}:${mtimeNs}`;
  let index = indices.get(key);
  if (!index) {
    if (indices.size >= 8) indices.delete(indices.keys().next().value!);
    index = indexImages(file).catch((error: unknown) => {
      indices.delete(key);
      throw error;
    });
    indices.set(key, index);
  }
  const location = (await index).get(callId);
  if (
    !location ||
    (location.batch && location.batch.path !== viewedPath && location.batch.path !== viewedUrl)
  )
    return null;
  const line = Buffer.alloc(location.length);
  const { bytesRead } = await file.handle.read(line, 0, location.length, location.offset);
  if (bytesRead !== location.length) return null;
  const event = JSON.parse(line.toString());
  const payload = event?.payload;
  if (
    event?.type !== "response_item" ||
    payload?.type !== (location.batch ? "custom_tool_call_output" : "function_call_output") ||
    payload.call_id !== (location.batch?.callId ?? callId) ||
    !Array.isArray(payload.output)
  )
    return null;
  const image = payload.output.filter((part: { type?: string }) => part?.type === "input_image")[
    location.batch?.index ?? 0
  ];
  if (typeof image?.image_url !== "string") return null;
  const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([a-zA-Z0-9+/]+={0,2})$/.exec(
    image.image_url,
  );
  if (!match || match[2]!.length > MAX_TOOL_OUTPUT_IMAGE_BASE64_LENGTH) return null;
  const bytes = Buffer.from(match[2]!, "base64");
  return readImageDimensions(bytes) ? { bytes, mimeType: match[1]! } : null;
}

export const readCodexViewedImage = Effect.fn("readCodexViewedImage")(
  function* (input: { threadId: ThreadId; itemId: TurnItemId; path: string; modifiedAt?: number }) {
    const orchestrator = yield* OrchestratorV2;
    const item = yield* orchestrator.getTurnItem({
      threadId: input.threadId,
      itemId: input.itemId,
    });
    if (
      item?.type !== "dynamic_tool" ||
      item.toolName !== "view_image" ||
      item.status !== "completed" ||
      item.threadId !== input.threadId ||
      item.id !== input.itemId ||
      item.nativeItemRef?.driver !== "codex" ||
      !item.providerThreadId ||
      !item.viewedImagePath ||
      isNetworkPath(item.viewedImagePath) ||
      (input.modifiedAt !== undefined && input.modifiedAt <= DateTime.toEpochMillis(item.updatedAt))
    )
      return null;
    const path = yield* Path.Path;
    if (path.normalize(input.path) !== path.normalize(item.viewedImagePath)) return null;
    const { providerThreads } = yield* orchestrator.getThreadRecords(input.threadId, [
      "providerThreads",
    ]);
    const provider = providerThreads.find((candidate) => candidate.id === item.providerThreadId);
    const nativeId = provider?.nativeThreadRef?.nativeId;
    if (!provider || provider.nativeThreadRef?.driver !== "codex" || !nativeId || !isUuid(nativeId))
      return null;
    const service = yield* Effect.serviceOption(ServerSettingsService);
    if (Option.isNone(service)) return null;
    const settings = yield* service.value.getSettings;
    const instance = settings.providerInstances[provider.providerInstanceId];
    if (instance ? instance.driver !== "codex" : provider.providerInstanceId !== "codex")
      return null;
    const config = decodeSettings(instance?.config ?? {});
    if (Option.isNone(config)) return null;
    const override = instance?.environment?.findLast(
      (variable) => variable.name === "CODEX_HOME",
    )?.value;
    const home =
      typeof override === "string" ? override : (yield* HostProcess.Environment).CODEX_HOME;
    const layout = yield* resolveCodexHomeLayout(
      !config.value.homePath.trim() && home ? { ...config.value, homePath: home } : config.value,
    );
    if (isNetworkPath(layout.sharedHomePath)) return null;
    const fileSystem = yield* FileSystem.FileSystem;
    const base = yield* fileSystem.realPath(layout.sharedHomePath);
    const created = DateTime.toEpochMillis(provider.createdAt);
    const folders = [
      path.join(base, "archived_sessions"),
      ...[0, -1, 1].map((days) =>
        path.join(
          base,
          "sessions",
          ...DateTime.formatIso(DateTime.makeUnsafe(created + days * 86400000))
            .slice(0, 10)
            .split("-"),
        ),
      ),
    ];
    for (const folder of folders) {
      const names = yield* fileSystem.readDirectory(folder).pipe(Effect.orElseSucceed(() => []));
      const name = names.find(
        (value) => value.startsWith("rollout-") && value.endsWith(`-${nativeId}.jsonl`),
      );
      if (!name) continue;
      const filePath = path.join(folder, name);
      if ((yield* fileSystem.realPath(filePath)) !== filePath) return null;
      const file = yield* openMediaFile(filePath);
      if (!file) return null;
      const callId = item.nativeItemRef.nativeId;
      if (!callId) return null;
      const viewedPath = item.viewedImagePath;
      const viewedUrl = path.isAbsolute(viewedPath)
        ? (yield* path.toFileUrl(viewedPath)).href
        : undefined;
      return yield* Effect.promise(() =>
        readViewedImageRecord(file, callId, viewedPath, viewedUrl).catch(() => null),
      );
    }
    return null;
  },
  Effect.scoped,
  Effect.orElseSucceed(() => null),
);
