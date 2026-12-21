import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { type ComponentRef, useCallback, useRef, useState } from "react";
import { View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { Progress } from "../../components/ui/Progress";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import {
  downloadAndSaveToFiles,
  downloadAndShareAttachment,
  saveLocalFileToFiles,
  shareLocalAttachment,
  type FileTransferProgress,
} from "../../lib/attachmentDownload";

export function useFileTransfer(input: {
  readonly identity: string;
  readonly environmentId?: EnvironmentId;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly resolve: () => Promise<string | null>;
  readonly localUri?: string | null;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const controller = useRef<{ identity: string; request: AbortController } | null>(null);
  const [state, setState] = useState<{ identity: string; progress: FileTransferProgress } | null>(
    null,
  );
  const progress = state?.identity === input.identity ? state.progress : null;
  const identity = input.identity;
  const cancel = useCallback(() => {
    if (controller.current?.identity !== identity) return;
    controller.current.request.abort();
    controller.current = null;
    setState(null);
  }, [identity]);
  const bind = useCallback(
    (view: ComponentRef<typeof View> | null) => (view ? cancel : undefined),
    [cancel],
  );
  const start = async (action: "save" | "share") => {
    if (controller.current) return;
    const request = new AbortController();
    controller.current = { identity, request };
    const signal = request.signal;
    const onProgress = (value: FileTransferProgress) => {
      if (!signal.aborted) setState({ identity, progress: value });
    };
    const options = {
      attachment: { name: input.name, mimeType: input.mimeType },
      environmentId: input.environmentId,
      signal,
      onProgress,
    };
    onProgress({ bytesTransferred: 0, totalBytes: input.sizeBytes, bytesPerSecond: 0 });
    const result = await settlePromise(async () => {
      const uri = input.localUri ?? (await input.resolve());
      if (signal.aborted) return;
      if (!uri) throw new Error("Unavailable");
      if (/^(file|content):/.test(uri)) {
        if (action === "save") await saveLocalFileToFiles({ ...options, uri });
        else await shareLocalAttachment({ ...options, uri });
      } else if (action === "save") await downloadAndSaveToFiles({ ...options, url: uri });
      else await downloadAndShareAttachment({ ...options, url: uri });
    });
    if (controller.current?.request === request) {
      controller.current = null;
      setState(null);
    }
    if (result._tag === "Failure" && !signal.aborted) {
      Dialog.alert(gt`File unavailable`, gt`The file could not be loaded. Please try again.`);
    }
  };
  const save = () => void start("save");
  const share = () => void start("share");
  const saveTitle = locale.startsWith("zh") ? "保存到文件" : gt`Save to Files`;
  const shareTitle = gt`Share`;
  return {
    bind,
    progress,
    cancel,
    save,
    share,
    saveTitle,
    shareTitle,
    menu: [
      { id: "save-to-files", title: saveTitle, icon: "arrow.down", inline: false, onPress: save },
      {
        id: "share",
        title: shareTitle,
        icon: "square.and.arrow.up",
        inline: false,
        onPress: share,
      },
    ] as const,
  };
}

export function TransferProgressView(props: {
  readonly progress: FileTransferProgress;
  readonly onCancel: () => void;
  readonly inline?: boolean;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const messages = useMessages();
  const { bytesTransferred, totalBytes, bytesPerSecond } = props.progress;
  const rate = (bytesPerSecond / 1024 ** 2).toFixed(1);
  const size = (bytes: number) => formatAttachmentSize(bytes, messages, locale);
  return (
    <View
      className={
        props.inline
          ? "mt-1 gap-2 rounded-xl border border-border bg-card p-2"
          : "absolute inset-x-4 bottom-12 z-50 gap-3 rounded-2xl border border-border bg-card p-4"
      }
    >
      <AppText className="text-center font-t3-medium text-foreground">
        {size(bytesTransferred)}
        {totalBytes > 0 ? ` / ${size(totalBytes)}` : ""} · {gt`${{ rate }} MB/s`}
      </AppText>
      <Progress
        value={totalBytes > 0 ? bytesTransferred / totalBytes : undefined}
        label={gt`Download progress`}
      />
      <Button label={gt`Cancel`} fullWidth onPress={props.onCancel} />
    </View>
  );
}

export function FileTransferPanel(props: {
  readonly transfer: Omit<ReturnType<typeof useFileTransfer>, "bind">;
  readonly name: string;
  readonly sizeBytes: number;
  readonly onPreview?: () => void;
  readonly previewError?: string | null;
}) {
  const messages = useMessages();
  const locale = useFormattingLocale();
  const gt = useGT();
  const { transfer } = props;
  return (
    <View className="flex-1 items-center justify-center gap-3 bg-sheet px-8">
      <AppText className="text-center text-xl font-t3-semibold text-foreground" numberOfLines={3}>
        {props.name}
      </AppText>
      <AppText className="mb-2 text-foreground-muted">
        {props.sizeBytes >= 0 ? formatAttachmentSize(props.sizeBytes, messages, locale) : gt`File`}
      </AppText>
      {props.previewError ? (
        <AppText className="text-center text-foreground-muted">{props.previewError}</AppText>
      ) : null}
      {props.onPreview ? (
        <Button
          fullWidth
          label={gt`Open in file viewer`}
          onPress={props.onPreview}
          disabled={!!transfer.progress}
        />
      ) : null}
      <Button
        fullWidth
        label={transfer.saveTitle}
        tone="primary"
        icon="arrow.down"
        onPress={transfer.save}
        disabled={!!transfer.progress}
      />
      <Button
        fullWidth
        label={transfer.shareTitle}
        icon="square.and.arrow.up"
        onPress={transfer.share}
        disabled={!!transfer.progress}
      />
    </View>
  );
}
