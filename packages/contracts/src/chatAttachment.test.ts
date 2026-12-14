import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  AgentChatFileAttachment,
  ChatAttachment,
  getProviderAttachmentLimitError,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
} from "./chatAttachment.ts";
import { AgentAttachmentCreateUploadUrlInput, AttachmentCreateUploadUrlInput } from "./assets.ts";

const decodeAttachment = Schema.decodeUnknownEffect(ChatAttachment);
const encodeAttachment = Schema.encodeEffect(ChatAttachment);
const isUpload = Schema.is(AttachmentCreateUploadUrlInput);
const isAgentUpload = Schema.is(AgentAttachmentCreateUploadUrlInput);
const isAgentFile = Schema.is(AgentChatFileAttachment);

it("counts inline images but accepts large images sent as ordinary files", () => {
  const image = { type: "image" as const, mimeType: "image/png", sizeBytes: 10 * 1024 ** 2 };
  assert.isDefined(getProviderAttachmentLimitError(Array.from({ length: 9 }, () => image)));
  assert.isUndefined(
    getProviderAttachmentLimitError([{ ...image, type: "file", sizeBytes: 5 * 1024 ** 3 }]),
  );
});

it.effect("tolerates attachment types from newer builds", () =>
  Effect.gen(function* () {
    const attachment = yield* decodeAttachment({
      type: "somethingnew",
      id: "thread-1-00000000-0000-4000-8000-000000000003-glb",
      name: "scene.glb",
      mimeType: "model/gltf-binary",
      sizeBytes: 12,
    });
    assert.strictEqual(attachment.type, "somethingnew");
  }),
);

it.effect("writes a file past the usual cap in a form older readers accept", () =>
  Effect.gen(function* () {
    const sizeBytes = 5 * 1024 ** 3 + 1;
    const file = {
      type: "file" as const,
      id: "thread-1-00000000-0000-4000-8000-000000000004-mp4",
      name: "recording.mp4",
      mimeType: "video/mp4",
      sizeBytes,
    };
    const wire = yield* encodeAttachment(file);
    assert.isTrue(isUpload(file));
    assert.isFalse(isAgentUpload(file));
    assert.isFalse(isAgentFile(file));
    assert.isFalse(isUpload({ ...file, sizeBytes: 2 ** 53 }));
    // Older readers reject the whole thread when `sizeBytes` is past the cap they know.
    assert.deepStrictEqual(wire, {
      ...file,
      sizeBytes: PROVIDER_SEND_TURN_MAX_FILE_BYTES,
      fullSizeBytes: sizeBytes,
    });
    assert.deepStrictEqual(yield* decodeAttachment(wire), file);
  }),
);
