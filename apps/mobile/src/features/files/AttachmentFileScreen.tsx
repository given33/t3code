import * as Dialog from "../../components/ui/Dialog";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  directFileAttachmentUploadBytes,
  formatAttachmentSize,
} from "@t3tools/client-runtime/state/attachments";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { msg, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Platform, View } from "react-native";

import { AppBar, type AppBarMenu } from "../../components/ui/AppBar";
import { m } from "../../i18n/messages";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { useAttachmentDocument } from "../../lib/attachmentDocument";
import { nativeViewerErrorMessage } from "../../lib/attachmentDownload";
import { isFileBackedComposerAttachment } from "../../lib/composerImages";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { removeComposerDraftAttachment, useComposerDraft } from "../../state/use-composer-drafts";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useRefreshAssetUrl } from "../../state/assets";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { isZipFile, ZipArchiveView } from "./ZipArchiveView";
import { AttachmentDocumentBody, nativeViewerKind } from "./AttachmentDocumentBody";
import { fileTransferPresentation } from "../../lib/filePreview";
import { FileTransferPanel, TransferProgressView, useFileTransfer } from "./FileTransfer";
import { ARCHIVE_MAX_BYTES } from "@t3tools/client-runtime/zip/bounded-zip";
import { getMagpieSessionTransport } from "../../connection/magpieSession";
import { useMagpieEmbed } from "../threads/MagpieEmbedContext";

export type AttachmentFileRouteParams = {
  readonly environmentId?: string;
  readonly threadId?: string;
  readonly attachmentId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: string;
  readonly draftKey?: string;
  readonly htmlRender?: "1";
};

type AttachmentFileScreenProps = StaticScreenProps<AttachmentFileRouteParams>;

export function AttachmentFileScreen(props: AttachmentFileScreenProps) {
  const navigation = useNavigation();
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const { appearance, setCodeWordBreak } = useAppearancePreferences();
  const params = props.route.params;
  const environmentId = params.environmentId?.trim()
    ? EnvironmentId.make(params.environmentId)
    : null;
  const sizeBytes = Number.parseInt(params.sizeBytes, 10) || 0;
  const draftKey = params.draftKey ?? null;
  const draft = useComposerDraft(draftKey);
  const draftAttachment = draftKey
    ? draft.attachments.find((entry) => entry.id === params.attachmentId)
    : undefined;
  const localAttachment =
    draftAttachment && isFileBackedComposerAttachment(draftAttachment) ? draftAttachment : null;
  const presentation = fileTransferPresentation(params);
  const embedded = useMagpieEmbed().embeddedMode === "magpie-omni";
  const downloadOnly = presentation === "download";
  const host = getMagpieSessionTransport()?.getHostState();
  const pinned =
    host?.environmentId === environmentId ||
    host?.pairedHosts?.some((peer) => peer.environmentId === environmentId) === true;
  const browseZip =
    !downloadOnly && isZipFile(params) && (!pinned || sizeBytes <= ARCHIVE_MAX_BYTES);
  const nativeDocument =
    presentation === "native" &&
    !browseZip &&
    (Platform.OS === "ios" || !/\.epub$/i.test(params.name));
  const document = useAttachmentDocument({
    name: params.name,
    mimeType: params.mimeType,
    sizeBytes,
    attachmentId: params.attachmentId,
    environmentId,
    attachment: localAttachment,
    skipRemotePreview: downloadOnly || nativeDocument,
    staticHtml: embedded,
    htmlRender: params.htmlRender === "1" && !draftKey,
  });
  const [nativeOpen, setNativeOpen] = useState(false);
  const nativeKind = downloadOnly
    ? null
    : nativeDocument
      ? ("document" as const)
      : nativeViewerKind(document.kind);
  const [nativeViewer, setNativeViewer] = useState<"pending" | "open" | "unavailable" | null>(
    nativeKind ? "pending" : null,
  );
  const [nativeError, setNativeError] = useState<string | null>(null);
  const pendingNativeError = useRef<string | null>(null);
  const handleBack = () => {
    if (navigation.canGoBack()) navigation.goBack();
  };
  const { uri, resource } = document;
  // A file only the native viewer can show opens it as soon as the file resolves.
  if (
    nativeViewer === "pending" &&
    (uri || (nativeDocument && environmentId && !localAttachment))
  ) {
    setNativeViewer("open");
    setNativeOpen(true);
  }
  // Mint a fresh URL: cached URLs may expire in the background before Quick Look or ACTION_VIEW opens.
  const nativeSource = ((): FilePreviewSource | null => {
    const kind = nativeKind ?? "document";
    const base = { kind, name: params.name, mimeType: params.mimeType };
    if (localAttachment) return { ...base, attachment: localAttachment };
    if (uri?.startsWith("file:")) return { ...base, uri };
    if (environmentId)
      return { ...base, environmentId, resource: { ...resource, disposition: "attachment" } };
    return uri ? { ...base, uri } : null;
  })();
  const handleNativeOpenError = (error: unknown) => {
    pendingNativeError.current = nativeViewerErrorMessage(error);
  };
  const handleNativeClose = () => {
    setNativeOpen(false);
    const message = pendingNativeError.current;
    pendingNativeError.current = null;
    if (nativeViewer === null) {
      if (message) Dialog.alert(m(msg("Could not open document")), message);
      return;
    }
    if (message) {
      setNativeError(message);
      setNativeViewer("unavailable");
      return;
    }
    setNativeViewer("unavailable");
  };
  const removeFromDraft = () => {
    if (!draftKey) return;
    removeComposerDraftAttachment(draftKey, params.attachmentId);
    handleBack();
  };

  const { content, renderedMode, activeMode, setRendered } = document;
  const refresh = useRefreshAssetUrl(environmentId, { ...resource, disposition: "attachment" });
  const { bind, ...transfer } = useFileTransfer({
    identity: JSON.stringify([environmentId, params.attachmentId, draftKey]),
    environmentId: environmentId ?? undefined,
    name: params.name,
    mimeType: params.mimeType,
    sizeBytes,
    resolve: refresh,
    localUri: localAttachment || uri?.startsWith("file:") ? uri : null,
  });
  const progress = transfer.progress ? (
    <TransferProgressView progress={transfer.progress} onCancel={transfer.cancel} />
  ) : null;
  const menuActions = [
    renderedMode
      ? ({
          id: "preview",
          title:
            renderedMode === "table"
              ? gt({ context: "file view mode" })`Table`
              : gt({ context: "file view mode" })`Preview`,
          icon: renderedMode === "table" ? "tablecells" : "eye",
          inline: true,
          onPress: () => setRendered(true),
        } as const)
      : null,
    renderedMode
      ? ({
          id: "source",
          title: gt({ context: "file view mode, raw source text" })`Source`,
          icon: "doc.text",
          inline: true,
          onPress: () => setRendered(false),
        } as const)
      : null,
    content && activeMode === "source"
      ? ({
          id: "word-wrap",
          title: appearance.codeWordBreak ? gt`Disable word wrap` : gt`Enable word wrap`,
          icon: "text.alignleft",
          inline: false,
          onPress: () => setCodeWordBreak(!appearance.codeWordBreak),
        } as const)
      : null,
    content
      ? ({
          id: "copy",
          title: content.truncated ? gt`Copy preview` : gt`Copy contents`,
          icon: "doc.on.doc",
          inline: false,
          onPress: () => copyTextWithHaptic(content.text),
        } as const)
      : null,
    ...transfer.menu,
    !downloadOnly && (uri || nativeDocument) && !(embedded && document.kind === "html")
      ? ({
          id: "open-viewer",
          title: gt`Open in file viewer`,
          icon: "arrow.up.left.and.arrow.down.right",
          inline: false,
          onPress: () => {
            setNativeViewer((current) => (current === null ? null : "open"));
            setNativeOpen(true);
          },
        } as const)
      : null,
    draftKey
      ? ({
          id: "remove",
          title: gt`Remove from draft`,
          icon: "trash",
          inline: false,
          destructive: true,
          onPress: removeFromDraft,
        } as const)
      : null,
  ].filter((action) => action !== null);
  const selectedAction = activeMode === "source" ? "source" : "preview";
  const fileMenu: AppBarMenu = {
    title: gt`File actions`,
    icon: "ellipsis",
    items: [
      ...(renderedMode
        ? [
            {
              id: "modes",
              inline: true,
              items: menuActions
                .filter(({ inline }) => inline)
                .map((action) => ({
                  id: action.id,
                  title: action.title,
                  icon: action.icon,
                  selected: action.id === selectedAction,
                  onPress: action.onPress,
                })),
            },
          ]
        : []),
      ...menuActions
        .filter(({ inline }) => !inline)
        .map((action) => ({
          id: action.id,
          title: action.title,
          icon: action.icon,
          destructive: "destructive" in action,
          onPress: action.onPress,
        })),
    ],
  };
  const subtitle =
    sizeBytes > 0
      ? draftKey
        ? gt`Draft attachment · ${{ size: formatAttachmentSize(sizeBytes, messages, locale) }}`
        : gt`Attachment · ${{ size: formatAttachmentSize(sizeBytes, messages, locale) }}`
      : draftKey
        ? gt`Draft attachment`
        : gt`Attachment`;
  const capabilities = useEnvironmentServerConfig(environmentId)?.environment.capabilities;

  if (browseZip && !document.error) {
    const threadDraftKey =
      environmentId && params.threadId
        ? scopedThreadKey(environmentId, ThreadId.make(params.threadId))
        : null;
    return (
      <View ref={bind} className="flex-1">
        <ZipArchiveView
          name={params.name}
          subtitle={subtitle}
          sizeBytes={sizeBytes}
          uri={uri}
          isLocal={localAttachment !== null || (pinned && uri?.startsWith("file:") === true)}
          refresh={refresh}
          environmentId={environmentId}
          // Entries go to the thread's chat composer, also from a question-answer draft.
          draftKey={threadDraftKey ?? draftKey}
          maxAttachmentBytes={
            capabilities?.attachmentUploads && capabilities.fileAttachments
              ? directFileAttachmentUploadBytes(capabilities.fileAttachments.maxUploadBytes, true)
              : undefined
          }
          onSave={transfer.save}
          onShare={transfer.share}
          onRemove={draftKey ? removeFromDraft : null}
        />
        {progress}
      </View>
    );
  }

  return (
    <View ref={bind} className="flex-1 bg-sheet">
      <AppBar title={params.name} subtitle={subtitle} onBack={handleBack} menus={[fileMenu]} />
      {downloadOnly || nativeDocument || nativeViewer === "unavailable" ? (
        <FileTransferPanel
          transfer={transfer}
          previewError={nativeError}
          name={params.name}
          sizeBytes={sizeBytes}
          {...(!downloadOnly
            ? {
                onPreview: () => {
                  setNativeError(null);
                  setNativeViewer("open");
                  setNativeOpen(true);
                },
              }
            : {})}
        />
      ) : (
        <AttachmentDocumentBody
          document={document}
          name={params.name}
          environmentId={environmentId}
          htmlRender={params.htmlRender === "1"}
          onShowSource={() => setRendered(false)}
          nativeViewer={nativeViewer}
          nativeError={nativeError}
          onOpenNative={() => {
            setNativeViewer((current) => (current === null ? null : "open"));
            setNativeOpen(true);
          }}
        />
      )}
      {progress}
      {nativeOpen && nativeSource ? (
        <FilePreviewModal
          source={nativeSource}
          onRequestClose={handleNativeClose}
          onOpenError={handleNativeOpenError}
        />
      ) : null}
    </View>
  );
}
