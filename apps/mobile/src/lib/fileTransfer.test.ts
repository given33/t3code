import { describe, expect, it, vi } from "vite-plus/test";
import { exportFileToFiles } from "./attachmentDownload";
import { canUploadComposerAttachment } from "./composerAttachmentUploadQueue";
import { fileTransferPresentation } from "./filePreview";
import { isForegroundHandoffActive } from "./foreground-handoff";

describe("file transfers", () => {
  it.each([true, false])(
    "returns the Files picker result without opening Share on cancellation: %s",
    async (saved) => {
      const share = vi.fn(async () => {});
      const save = vi.fn(async () => {
        expect(isForegroundHandoffActive()).toBe(true);
        return saved;
      });
      const result = await exportFileToFiles(
        "file:///tmp/archive.ipa",
        "archive.ipa",
        new AbortController().signal,
        save,
        share,
      );
      expect(result).toBe(saved);
      expect(save).toHaveBeenCalledWith("file:///tmp/archive.ipa", "archive.ipa");
      expect(share).not.toHaveBeenCalled();
      expect(isForegroundHandoffActive()).toBe(false);
    },
  );

  it("falls back only if unavailable and skips an aborted handoff", async () => {
    const share = vi.fn(async () => {});
    const controller = new AbortController();
    await exportFileToFiles("file:///tmp/a", "a", controller.signal, undefined, share);
    controller.abort();
    await exportFileToFiles("file:///tmp/a", "a", controller.signal, undefined, share);
    expect(share).toHaveBeenCalledTimes(1);
  });

  it("keeps native documents previewable and installers on the save screen", () => {
    for (const name of [
      "app.ipa",
      "test.apk",
      "app.dmg",
      "build.exe",
      "setup.pkg",
      "data.tar.gz",
      "file.xyz",
    ]) {
      expect(fileTransferPresentation({ name })).toBe("download");
    }
    for (const name of ["slides.pptx", "sheet.xls", "report.docx", "files.zip", "book.epub"]) {
      expect(fileTransferPresentation({ name })).toBe("native");
    }
    for (const name of ["main.ts", "readme.md", "report.pdf", "index.html", "clip.mp4"]) {
      expect(fileTransferPresentation({ name })).toBe("inline");
    }
  });

  it("admits a multi-GB file only on a connection offering it", () => {
    const file = {
      id: "archive",
      type: "file" as const,
      name: "data.zip",
      mimeType: "application/zip",
      sizeBytes: 5 * 1024 ** 3,
      fileUri: "file:///tmp/data.zip",
    };
    const config = (maxUploadBytes: number) => ({
      environment: { capabilities: { fileAttachments: { maxUploadBytes } } },
    });
    expect(canUploadComposerAttachment(file, config(Number.MAX_SAFE_INTEGER))).toBe(true);
    expect(canUploadComposerAttachment(file, config(50 * 1024 ** 2))).toBe(false);
  });
});
