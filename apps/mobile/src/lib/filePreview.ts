import { filePreviewKind, officePreviewKind } from "@t3tools/shared/filePreview";

export function fileTransferPresentation(file: {
  readonly name: string;
  readonly mimeType?: string;
}) {
  if (
    /\.(?:ipa|apk|dmg|exe|pkg|msi|bin|iso|tar|gz|tgz|xz|bz2|rar|7z|deb|rpm|jar|aab)$/i.test(
      file.name,
    )
  )
    return "download";
  if (officePreviewKind(file) || /\.(?:doc|xls|ppt|pages|numbers|key|zip)$/i.test(file.name))
    return "native";
  const kind = filePreviewKind(file);
  return kind === "unsupported" || kind === "sqlite" || kind === "archive" ? "download" : "inline";
}

export function inlineFilePreviewKind(file: { readonly name: string; readonly mimeType?: string }) {
  return filePreviewKind(file) === "audio" ? "audio" : null;
}

export function isPdfFile(file: { readonly name: string; readonly mimeType?: string }): boolean {
  const mimeType = file.mimeType?.split(";", 1)[0]?.trim().toLowerCase();
  if (mimeType && mimeType !== "application/octet-stream") return mimeType === "application/pdf";
  return /\.pdf$/i.test(file.name.split(/[?#]/, 1)[0] ?? "");
}
