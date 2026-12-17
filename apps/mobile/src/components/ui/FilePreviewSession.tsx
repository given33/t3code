import {
  AssetAttachmentNotFoundError,
  AssetSourceControlMediaUrlValidationError,
  AssetWorkspaceAssetNotFoundError,
  SOURCE_CONTROL_MEDIA_ASSET,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg, useGT } from "gt-react-native";
import * as Dialog from "./Dialog";
import { useContext, useEffect, useEffectEvent, useRef, useState, type ComponentType } from "react";

import { loadLocalAttachmentPreview } from "../../lib/localAttachmentPreview";
import { isMagpiePreviewUrl, localizeMagpieAssetUrl } from "../../connection/magpieSession";
import type { FileTransferProgress } from "../../native/magpieBridge";
import {
  downloadAndShareAttachment,
  nativeViewerErrorMessage,
  shareLocalAttachment,
} from "../../lib/attachmentDownload";
import { usePreviewPresentation } from "../../lib/previewPresentation";
import { m } from "../../i18n/messages";
import { refreshAssetUrl } from "../../state/assets";
import {
  filePreviewGallery,
  filePreviewKey,
  filePreviewName,
  filePreviewSourceIdentifier,
} from "../../lib/filePreviewGallery";
import { FilePreviewGallery } from "./FilePreviewGallery";
import type { MediaActionsSource } from "../../lib/mediaActionsSource";
import type {
  FilePreviewItem,
  FilePreviewModalProps,
  FilePreviewSource,
  FilePreviewViewerProps,
} from "./FilePreviewModal.types";

interface FilePreviewSessionOptions {
  /** Opens before every image resolves; the viewer takes later URLs as they arrive. */
  readonly progressiveGallery: boolean;
  readonly Viewer: ComponentType<FilePreviewViewerProps>;
  readonly Transfer?: ComponentType<{ progress: FileTransferProgress; onCancel: () => void }>;
}

class PreviewResolutionError extends Schema.TaggedError<PreviewResolutionError>()(
  "PreviewResolutionError",
  { cause: Schema.Defect(), fallbackMessage: Schema.String },
) {
  override get message(): string {
    return this.fallbackMessage;
  }
}

const isPreviewResolutionError = Schema.is(PreviewResolutionError);
const isAssetNotFoundError = Schema.is(AssetWorkspaceAssetNotFoundError);
const isAttachmentNotFoundError = Schema.is(AssetAttachmentNotFoundError);
const isUnproxiedMediaError = Schema.is(AssetSourceControlMediaUrlValidationError);

function remotePreviewFailureMessage(error: unknown, name: string): string {
  if (isAttachmentNotFoundError(error)) return m(msg`The file was not found at ${{ path: name }}.`);
  if (!isAssetNotFoundError(error)) {
    return m(
      msg("Reconnect to this environment and try again. The file may have been moved or deleted."),
    );
  }
  const path = error.checkedPath ?? ("path" in error.resource ? error.resource.path : undefined);
  return path ? m(msg`The file was not found at ${{ path }}.`) : error.message;
}

interface ResolvedPreviewUri {
  readonly uri: string;
  readonly dispose?: () => void;
}

async function resolvePreviewUri(
  item: FilePreviewItem,
  signal: AbortSignal,
  onProgress?: (progress: FileTransferProgress) => void,
  reload = false,
): Promise<ResolvedPreviewUri | null> {
  if ("uri" in item)
    return {
      uri: await localizeMagpieAssetUrl(
        item.uri.split("#", 1)[0]!,
        signal,
        filePreviewName(item),
        onProgress,
      ),
    };
  if ("attachment" in item) {
    return loadLocalAttachmentPreview(item.attachment, signal).catch((error: unknown) => {
      throw new PreviewResolutionError({
        cause: error,
        fallbackMessage: m(msg("Attach the file again and retry.")),
      });
    });
  }
  // Refresh expired URLs before handing them to Quick Look or ACTION_VIEW, which retain them.
  const url = await refreshAssetUrl(
    item.environmentId,
    item.resource,
    signal,
    filePreviewName(item),
    onProgress,
    reload,
  )
    .then((value) => {
      if (!value) throw new Error(m(msg("Reconnect to this environment and try again.")));
      return value;
    })
    .catch((error: unknown) => {
      // The server cannot fetch this host (an older release, or the host turned off), so the
      // inline image loaded it directly; the preview does the same.
      if (item.resource._tag === SOURCE_CONTROL_MEDIA_ASSET && isUnproxiedMediaError(error)) {
        return item.resource.url;
      }
      throw new PreviewResolutionError({
        cause: error,
        fallbackMessage: remotePreviewFailureMessage(error, filePreviewName(item)),
      });
    });
  return { uri: url.startsWith("file:") ? url : url + (item.srcFragment ?? "") };
}

// Shares from the unresolved item so remote URLs refresh and draft files take their own lease.
function pdfActionsSource(item: FilePreviewItem): MediaActionsSource {
  const metadata = {
    name: filePreviewName(item),
    mimeType: item.mimeType ?? "application/pdf",
    ...(item.sourceIdentifier ? { sourceIdentifier: item.sourceIdentifier } : {}),
  };
  if ("uri" in item) return { ...metadata, uri: item.uri };
  if ("attachment" in item) return { ...metadata, attachment: item.attachment };
  return { ...metadata, environmentId: item.environmentId, resource: item.resource };
}

function ResolvedFilePreview(
  props: FilePreviewSessionOptions & {
    readonly source: FilePreviewSource;
    readonly onRequestClose: () => void;
    readonly onOpenError?: (error: unknown) => void;
    readonly onPresent: (isFinished: () => boolean) => void;
    readonly onAttachFile?: FilePreviewModalProps["onAttachFile"];
  },
) {
  const gt = useGT();
  const { progressiveGallery, Viewer, Transfer } = props;
  const [progress, setProgress] = useState<FileTransferProgress | null>(null);
  // Freeze the group at opening; streaming messages and URL refreshes must not reopen the viewer.
  const [items] = useState(() => filePreviewGallery(props.source, []));
  const selectedKey = filePreviewKey(props.source);
  const selectedIndex = items.findIndex((item) => filePreviewKey(item) === selectedKey);
  // Undefined while resolving, null once it cannot be.
  const [uris, setUris] = useState<readonly (string | null | undefined)[]>(() =>
    items.map((item) => ("uri" in item && !isMagpiePreviewUrl(item.uri) ? item.uri : undefined)),
  );
  const [failures, setFailures] = useState<ReadonlyMap<number, string>>(() => new Map());
  const retry = useRef<(index: number) => void>(() => {});
  const onResolutionError = useEffectEvent((error: PreviewResolutionError) => {
    if (props.onOpenError) props.onOpenError(error.cause);
    else Dialog.alert(gt`Could not open preview`, error.fallbackMessage);
    props.onRequestClose();
  });
  // Resolves once per presentation and holds local file leases until it closes.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resolves preview files and holds their local file leases until the preview closes
  useEffect(() => {
    const controller = new AbortController();
    const leases: (() => void)[] = [];
    const settle = (index: number, uri: string | null) =>
      setUris((current) => current.map((value, at) => (at === index ? uri : value)));
    const pending = new Set<number>();
    const load = (item: FilePreviewItem, index: number, reload: boolean) => {
      if ("uri" in item && !isMagpiePreviewUrl(item.uri)) return;
      if (pending.has(index)) return;
      pending.add(index);
      if (reload)
        setUris((current) => current.map((value, at) => (at === index ? undefined : value)));
      void resolvePreviewUri(
        item,
        controller.signal,
        index === selectedIndex ? setProgress : undefined,
        reload,
      ).then(
        (resolved) => {
          pending.delete(index);
          if (controller.signal.aborted) return resolved?.dispose?.();
          if (resolved?.dispose) leases.push(resolved.dispose);
          settle(index, resolved?.uri ?? null);
        },
        (error: unknown) => {
          pending.delete(index);
          if (controller.signal.aborted) return;
          if (
            progressiveGallery &&
            item.kind === "image" &&
            "resource" in item &&
            item.resource._tag === "attachment"
          ) {
            const message = isPreviewResolutionError(error)
              ? error.fallbackMessage
              : m(msg("This image could not be loaded."));
            setFailures((current) => new Map(current).set(index, message));
            return settle(index, null);
          }
          if (index !== selectedIndex) return settle(index, null);
          controller.abort();
          onResolutionError(
            isPreviewResolutionError(error)
              ? error
              : new PreviewResolutionError({ cause: error, fallbackMessage: m(msg("Try again.")) }),
          );
        },
      );
    };
    retry.current = (index) => {
      const item = items[index];
      if (item && "resource" in item && item.kind === "image") load(item, index, true);
    };
    items.forEach((item, index) => load(item, index, false));
    return () => {
      controller.abort();
      retry.current = () => {};
      for (const dispose of leases) dispose();
    };
  }, [items, selectedIndex, progressiveGallery]);
  const selected = { ...items[selectedIndex]!, name: filePreviewName(items[selectedIndex]!) };
  if (selected.kind === "image") {
    // A viewer that resets image gestures when its sources change waits for every image.
    if (!progressiveGallery && uris.some((uri) => uri === undefined)) return null;
    const images = items.map((item, index) => {
      const uri = uris[index];
      const metadata = { ...item };
      if ("uri" in metadata) Reflect.deleteProperty(metadata, "uri");
      return {
        ...metadata,
        name: filePreviewName(item),
        sourceIdentifier: filePreviewSourceIdentifier(item),
        ...("resource" in item && item.resource._tag === "attachment" && progressiveGallery
          ? { remote: true }
          : {}),
        ...(uri === null && failures.has(index) ? { failureMessage: failures.get(index)! } : {}),
        ...(uri ? { uri } : uri === null ? { failed: true } : {}),
      };
    });
    return (
      <Viewer
        source={{ kind: "image", images, selectedIndex }}
        onRetryImage={(index) => retry.current(index)}
        onRequestClose={props.onRequestClose}
        onAttachFile={props.onAttachFile}
        onPresent={props.onPresent}
        {...(props.onOpenError ? { onOpenError: props.onOpenError } : {})}
      />
    );
  }
  const uri = uris[selectedIndex];
  if (!uri)
    return progress && Transfer ? (
      <Transfer progress={progress} onCancel={props.onRequestClose} />
    ) : null;
  const onOpenError = (error: unknown) => {
    if (props.onOpenError) return props.onOpenError(error);
    Dialog.alert(gt`Could not open preview`, nativeViewerErrorMessage(error), [
      { text: gt`Cancel`, style: "cancel" },
      ...(selected.kind === "document"
        ? [
            {
              text: gt`Save or share`,
              onPress: () => {
                const input = {
                  attachment: {
                    name: selected.name,
                    mimeType: selected.mimeType ?? "application/octet-stream",
                  },
                  signal: new AbortController().signal,
                };
                const sharing = /^(file|content):/.test(uri)
                  ? shareLocalAttachment({ ...input, uri })
                  : downloadAndShareAttachment({ ...input, url: uri });
                void sharing.catch(() =>
                  Dialog.alert(gt`Could not share file`, gt`Please try again.`),
                );
              },
            },
          ]
        : []),
    ]);
  };
  const actionsSource =
    selected.kind === "pdf" ? (selected.actionsSource ?? pdfActionsSource(selected)) : undefined;
  return (
    <Viewer
      source={{
        ...selected,
        kind: selected.kind,
        uri,
        ...(actionsSource ? { actionsSource } : {}),
      }}
      onRequestClose={props.onRequestClose}
      onOpenError={onOpenError}
      onAttachFile={props.onAttachFile}
      onPresent={props.onPresent}
    />
  );
}

/**
 * The part of FilePreviewModal both platforms share: it resolves sources, freezes the gallery
 * at opening and closes with its screen. Each platform's FilePreviewModal passes its viewer.
 */
export function FilePreviewSession(props: FilePreviewModalProps & FilePreviewSessionOptions) {
  const group = useContext(FilePreviewGallery);
  const source =
    props.source === null
      ? null
      : { ...props.source, gallery: filePreviewGallery(props.source, group) };
  usePreviewPresentation(source && filePreviewKey(source), props.onRequestClose);
  // A tap can land after the native viewer closed but before its close reached the caller, which
  // still holds the same item; that tap only opens a new viewer under a new key.
  // Only a viewer that presented and has since closed reopens; one still resolving never does.
  const [opening, setOpening] = useState<{
    readonly source: FilePreviewModalProps["source"];
    readonly count: number;
    readonly presented: { readonly isFinished: () => boolean } | null;
  }>({ source: props.source, count: 0, presented: null });
  if (opening.source !== props.source) {
    const sameItem =
      opening.source !== null &&
      props.source !== null &&
      filePreviewKey(opening.source) === filePreviewKey(props.source);
    const reopened = sameItem && opening.presented?.isFinished() === true;
    setOpening({
      source: props.source,
      count: opening.count + (reopened ? 1 : 0),
      presented: sameItem && !reopened ? opening.presented : null,
    });
  }
  const { count } = opening;
  const onPresent = (isFinished: () => boolean) =>
    setOpening((current) =>
      current.count === count && current.presented === null
        ? { ...current, presented: { isFinished } }
        : current,
    );

  if (!source) return null;
  return (
    <ResolvedFilePreview
      key={`${opening.count}:${filePreviewKey(source)}`}
      source={source}
      onRequestClose={props.onRequestClose}
      progressiveGallery={props.progressiveGallery}
      Viewer={props.Viewer}
      {...(props.Transfer ? { Transfer: props.Transfer } : {})}
      onAttachFile={props.onAttachFile}
      onPresent={onPresent}
      {...(props.onOpenError ? { onOpenError: props.onOpenError } : {})}
    />
  );
}
