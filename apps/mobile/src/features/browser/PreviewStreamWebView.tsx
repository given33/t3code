import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { Button } from "../../components/ui/Button";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import * as Dialog from "../../components/ui/Dialog";
import previewStreamScript from "@t3tools/mobile-preview-stream";
import {
  previewStreamControlLabel,
  previewStreamHostSetupMessage,
  type PreviewStreamControl,
  type PreviewStreamDownload,
  type PreviewStreamFileChooser,
  type PreviewStreamInput,
  type PreviewStreamSelectMenu,
} from "@t3tools/client-runtime/preview/server-browser-stream";
import type { EnvironmentId, PreviewStreamHostSetup } from "@t3tools/contracts";
import {
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from "react";
import { msg, useGT, useMessages } from "gt-react-native";
import { Platform, Pressable, TextInput, View } from "react-native";
import { LegendList } from "@legendapp/list/react-native";
import { WebView } from "react-native-webview";
import * as Clipboard from "expo-clipboard";

import { AppText } from "../../components/ui/AppText";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { Sheet } from "../../components/ui/Sheet";
import { PdfPreview } from "../../components/PdfPreview";
import { m } from "../../i18n/messages";
import { downloadAndShareAttachment } from "../../lib/attachmentDownload";
import { useDeadlinePassed } from "../../lib/clock";
import { removeDocumentPickerCacheFiles } from "../../lib/composerImages";
import { beginForegroundHandoff } from "../../lib/foreground-handoff";
import { previewSurfaceAtom, usePreviewStreamAccess } from "../../state/preview";
import { useEnvironmentQuery } from "../../state/query";
import {
  requireMagpieSessionTransport,
  type MagpieNativeTransport,
} from "../../connection/magpieSession";
import { uuidv4 } from "../../lib/uuid";
import { previewPromptText } from "./previewPromptText";

import {
  previewStreamDocument,
  previewStreamMessage,
  type PreviewStreamConfiguration,
} from "./preview-stream-document";

export interface PreviewStreamRef {
  readonly command: (input: PreviewStreamInput) => void;
  readonly paste: () => void;
  readonly togglePictureInPicture: () => void;
}

export interface PreviewPictureInPictureState {
  readonly supported: boolean;
  readonly active: boolean;
}

type NativeStreamBridge = {
  readonly ref?: Ref<PreviewStreamRef>;
  readonly onUnauthorized: () => void;
  /** Asks for fresh access after a refusal, once `delayMs` has passed. */
  readonly onRefused: (delayMs: number) => void;
  readonly onGone?: () => void;
  readonly onViewport?: (viewport: { readonly width: number; readonly height: number }) => void;
  /** The direction a drag scrolls the page, every few dozen pixels of it. */
  readonly onScrollDirection?: (direction: "up" | "down") => void;
  readonly onControl?: (control: PreviewStreamControl | null) => void;
  readonly onRequestControl?: () => void;
  readonly onPictureInPicture?: (state: PreviewPictureInPictureState, detail?: string) => void;
  /** True while frames show, so commands reach the page. */
  readonly onStreamingChange?: (streaming: boolean) => void;
  readonly compact?: boolean;
  readonly pdfUri?: string | null;
};

type PreviewSurface = Awaited<ReturnType<MagpieNativeTransport["preparePreviewSurface"]>>;

async function sendPinnedFiles(
  surface: PreviewSurface,
  chooser: PreviewStreamFileChooser,
  files: ReadonlyArray<{ uri: string; name: string; mimeType?: string | undefined }>,
) {
  const { File, FileMode, Paths } = await import("expo-file-system");
  const boundary = `preview-${uuidv4()}`;
  const body = new File(Paths.cache, boundary);
  const encoder = new TextEncoder();
  body.create();
  try {
    const writer = body.open(FileMode.WriteOnly);
    try {
      for (const file of files) {
        const name = file.name.replace(/["\r\n\\/]/g, "_");
        const type = file.mimeType?.replace(/[\r\n]/g, "") || "application/octet-stream";
        await writer.writeBytes(
          encoder.encode(
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`,
          ),
        );
        const reader = new File(file.uri).open(FileMode.ReadOnly);
        try {
          while (true) {
            const chunk = await reader.readBytes(256 * 1024);
            if (!chunk.byteLength) break;
            await writer.writeBytes(chunk);
          }
        } finally {
          reader.close();
        }
        await writer.writeBytes(encoder.encode("\r\n"));
      }
      await writer.writeBytes(encoder.encode(`--${boundary}--\r\n`));
    } finally {
      writer.close();
    }
    const result = await requireMagpieSessionTransport().upload(
      surface.fileUrl(chooser.uploadUrl, "upload"),
      body.uri,
      {
        mimeType: `multipart/form-data; boundary=${boundary}`,
      },
    );
    if (result.status < 200 || result.status >= 300)
      throw new Error(m(msg("The upload was refused.")));
  } finally {
    if (body.exists) body.delete();
  }
}

async function sendFilesToPage(
  chooser: PreviewStreamFileChooser,
  pick: boolean,
  surface: PreviewSurface | null,
) {
  const body = new FormData();
  const stagedUris: string[] = [];
  let files: import("expo-document-picker").DocumentPickerAsset[] = [];
  if (pick) {
    const { getDocumentAsync } = await import("expo-document-picker");
    const endHandoff = beginForegroundHandoff();
    let result: Awaited<ReturnType<typeof getDocumentAsync>>;
    try {
      result = await getDocumentAsync({ multiple: chooser.multiple, copyToCacheDirectory: true });
    } finally {
      endHandoff();
    }
    files = result.canceled ? [] : result.assets;
    for (const asset of files) {
      stagedUris.push(asset.uri);
      if (surface) continue;
      body.append("file", {
        uri: asset.uri,
        name: asset.name,
        type: asset.mimeType ?? "application/octet-stream",
      } as unknown as Blob);
    }
  }
  try {
    if (surface) return await sendPinnedFiles(surface, chooser, files);
    const response = await fetch(chooser.uploadUrl, {
      method: "POST",
      body,
      credentials: chooser.credentials ? "include" : "omit",
    });
    if (!response.ok) throw new Error((await response.text()) || m(msg("The upload was refused.")));
  } finally {
    await removeDocumentPickerCacheFiles(stagedUris);
  }
}

async function shareDownload(download: PreviewStreamDownload, surface: PreviewSurface | null) {
  const url = surface ? surface.fileUrl(download.url, "download") : download.url;
  await downloadAndShareAttachment({
    url,
    attachment: { name: download.fileName, mimeType: "application/octet-stream" },
    signal: new AbortController().signal,
  });
}

function offerDownload(download: PreviewStreamDownload, surface: PreviewSurface | null) {
  Dialog.alert(m(msg`Downloaded ${{ fileName: download.fileName }}`), undefined, [
    { text: m(msg("Not now")), style: "cancel" },
    {
      text: m(msg("Save or share")),
      onPress: () =>
        void shareDownload(download, surface).catch((cause: unknown) =>
          Dialog.alert(
            m(msg("Could not save the download")),
            cause instanceof Error ? (errorDisplayMessage(cause, m) ?? cause.message) : undefined,
          ),
        ),
    },
  ]);
}

const MAX_REFUSALS = 3;
const PREVIEW_TIMEOUT_MS = 15_000;

export function previewWatchingLabel(
  control: PreviewStreamControl,
  mayOperate: boolean,
  resolve: ReturnType<typeof useMessages>,
) {
  if (control.controller === "agent") return resolve(msg("Agent has control"));
  if (control.controller === "another-viewer") return resolve(msg("Another viewer has control"));
  return mayOperate
    ? resolve(msg({ context: "preview stream status, viewing without control" })`Watching`)
    : resolve(msg("Read-only"));
}

function PreviewConnectionWait({
  compact,
  error,
  refresh,
}: {
  readonly compact: boolean;
  readonly error: string | null;
  readonly refresh: () => void;
}) {
  const gt = useGT();
  const [deadline, setDeadline] = useState(() => Date.now() + PREVIEW_TIMEOUT_MS);
  const expired = useDeadlinePassed(deadline);
  const detail =
    error ?? (expired ? gt`Browser viewer could not start. Reconnect to try again.` : null);
  return (
    <View className="flex-1 items-center justify-center gap-3 px-3">
      {!detail ? <AppActivityIndicator colorClassName="accent-icon" /> : null}
      {compact ? (
        detail ? (
          <AppText className="text-center text-xs text-foreground-muted">{gt`Reconnect`}</AppText>
        ) : null
      ) : (
        <>
          <AppText selectable={!!detail} className="text-center text-sm text-foreground-muted">
            {detail ?? gt`Connecting to browser...`}
          </AppText>
          {detail ? (
            <Button
              label={gt`Retry`}
              tone="secondary"
              onPress={() => {
                setDeadline(Date.now() + PREVIEW_TIMEOUT_MS);
                refresh();
              }}
            />
          ) : null}
        </>
      )}
    </View>
  );
}

export function PreviewStreamWebView(
  props: Omit<PreviewStreamConfiguration, "access" | "labels"> &
    Omit<NativeStreamBridge, "onUnauthorized" | "onRefused"> & {
      readonly environmentId: EnvironmentId;
      readonly paused?: boolean;
    },
) {
  const { access, error, refresh, retryAfter } = usePreviewStreamAccess(props.environmentId);
  if (props.paused) return null;
  if (access) {
    return (
      <AuthorizedPreviewStream
        key={JSON.stringify([
          props.environmentId,
          props.threadId,
          props.tabId,
          access.nativeSession,
        ])}
        {...props}
        access={access}
        onUnauthorized={refresh}
        onRefused={retryAfter}
      />
    );
  }
  return (
    <PreviewConnectionWait
      key={props.environmentId}
      compact={!!props.compact}
      error={error}
      refresh={refresh}
    />
  );
}

function AuthorizedPreviewStream({
  ref,
  ...props
}: Omit<PreviewStreamConfiguration, "labels"> & NativeStreamBridge) {
  const gt = useGT();
  const [attempt, setAttempt] = useState(0);
  const [previousAccess, setPreviousAccess] = useState(props.access);
  // Wait for refreshed access, including cookie credentials with unchanged JSON.
  if (!props.access.nativeSession && props.access !== previousAccess) {
    setPreviousAccess(props.access);
    setAttempt((current) => current + 1);
  }
  const processRetried = useRef(false);
  const unauthorized = useRef(0);
  const configuration = {
    access: props.access,
    threadId: props.threadId,
    tabId: props.tabId,
    interactive: props.interactive,
    background: props.background,
    labels: {
      page: gt`Browser page`,
      pageInput: gt`Browser page input`,
      pictureInPictureNotReady: gt`The page has not shown yet. Try again in a moment.`,
      pictureInPictureUnavailable: gt`Picture in picture is unavailable.`,
    },
  } satisfies PreviewStreamConfiguration;
  return (
    <PreviewStreamSurface
      key={`${attempt}:${JSON.stringify(configuration)}`}
      {...props}
      ref={ref}
      configuration={configuration}
      onUnauthorized={() => {
        const refusals = ++unauthorized.current;
        if (refusals >= MAX_REFUSALS) return false;
        if (props.access.nativeSession) setAttempt((current) => current + 1);
        else props.onRefused(refusals === 1 ? 0 : 1_000 * 2 ** (refusals - 1));
        return true;
      }}
      onRetry={() => {
        processRetried.current = false;
        unauthorized.current = 0;
        if (props.access.nativeSession) setAttempt((current) => current + 1);
        else props.onUnauthorized();
      }}
      onStreaming={() => {
        processRetried.current = false;
        unauthorized.current = 0;
      }}
      onRecoverProcess={() => {
        if (processRetried.current) return false;
        processRetried.current = true;
        setAttempt((current) => current + 1);
        return true;
      }}
    />
  );
}

type StreamDocumentProps = Omit<NativeStreamBridge, "onUnauthorized" | "onRefused"> & {
  readonly configuration: PreviewStreamConfiguration;
  readonly background: string;
  readonly onUnauthorized: () => boolean;
  readonly onRetry: () => void;
  readonly onStreaming: () => void;
  readonly onRecoverProcess: () => boolean;
};

function PreviewStreamSurface(props: StreamDocumentProps) {
  const gt = useGT();
  const session = props.configuration.access.nativeSession;
  const [surfaceAtom] = useState(() => (session ? previewSurfaceAtom(session) : null));
  const surface = useEnvironmentQuery(surfaceAtom);
  if (session && !surface.data) {
    return (
      <PreviewConnectionWait
        compact={!!props.compact}
        error={surface.error ? gt`Browser viewer could not load. Reconnect to try again.` : null}
        refresh={surface.refresh}
      />
    );
  }
  return <PreviewStreamDocumentView {...props} surface={surface.data} />;
}

function PreviewStreamDocumentView({
  ref,
  configuration,
  surface,
  background,
  compact,
  pdfUri,
  onUnauthorized,
  onGone,
  onViewport,
  onScrollDirection,
  onControl,
  onRequestControl,
  onPictureInPicture,
  onStreamingChange,
  onRetry,
  onStreaming,
  onRecoverProcess,
}: StreamDocumentProps & { readonly surface: PreviewSurface | null }) {
  const webView = useRef<WebView<object>>(null);
  const gt = useGT();
  const messages = useMessages();
  const active = useRef(false);
  const failed = useRef(false);
  const bootstrapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [status, setStatus] = useState<"connecting" | "streaming" | "error">("connecting");
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [hostSetup, setHostSetup] = useState<PreviewStreamHostSetup | null>(null);
  const [control, setControl] = useState<PreviewStreamControl | null>(null);
  const dialogRef = useRef<PreviewStreamControl["dialog"]>(null);
  const [promptText, setPromptText] = useState("");
  const [password, setPassword] = useState("");
  const [fileChooser, setFileChooser] = useState<PreviewStreamFileChooser | null>(null);
  const [uploadingChooser, setUploadingChooser] = useState<PreviewStreamFileChooser | null>(null);
  const fileChooserBusy = fileChooser !== null && uploadingChooser === fileChooser;
  const answerFileChooser = (pick: boolean) => {
    const chooser = fileChooser;
    if (!chooser || fileChooserBusy) return;
    setUploadingChooser(chooser);
    // A rejected upload leaves the page's chooser open, so keep offering it until one succeeds.
    void sendFilesToPage(chooser, pick, surface)
      .then(
        () => setFileChooser((current) => (current === chooser ? null : current)),
        (cause: unknown) =>
          Dialog.alert(
            m(msg("Could not send the files to the page")),
            cause instanceof Error ? (errorDisplayMessage(cause, m) ?? cause.message) : undefined,
          ),
      )
      .finally(() => setUploadingChooser((current) => (current === chooser ? null : current)));
  };
  const [selectMenu, setSelectMenu] = useState<PreviewStreamSelectMenu | null>(null);
  const command = (input: PreviewStreamInput) =>
    webView.current?.injectJavaScript(
      `window.T3PreviewStream?.command(${JSON.stringify(input)}); true;`,
    );
  // Reads here rather than in the screen: a tab switch during the iOS paste prompt unmounts
  // this view and nulls its WebView ref, so the text can never type into another tab.
  const paste = () =>
    void Clipboard.getStringAsync().then(
      (text) => {
        if (text) command({ type: "text", text });
      },
      () => Dialog.alert(m(msg("Could not read the clipboard"))),
    );
  const clearBootstrapTimer = () => {
    if (bootstrapTimer.current === null) return;
    clearTimeout(bootstrapTimer.current);
    bootstrapTimer.current = null;
  };
  const fail = (message: string) => {
    if (!active.current || failed.current) return;
    failed.current = true;
    clearBootstrapTimer();
    webView.current?.injectJavaScript("window.T3PreviewStream?.stop(); true;");
    onStreamingChange?.(false);
    setControl(null);
    setFileChooser(null);
    setSelectMenu(null);
    onControl?.(null);
    setError(message);
    setStatus("error");
  };
  const bootstrapTimedOut = useEffectEvent(() =>
    fail(m(msg("Browser viewer could not start. Reconnect to try again."))),
  );
  const streamEnded = useEffectEvent(() => {
    onStreamingChange?.(false);
    onControl?.(null);
  });
  // The stream lives exactly as long as this view.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the bootstrap timeout and stops the WebView stream when this view unmounts
  useLayoutEffect(() => {
    active.current = true;
    const view = webView.current;
    bootstrapTimer.current = setTimeout(bootstrapTimedOut, PREVIEW_TIMEOUT_MS);
    return () => {
      if (bootstrapTimer.current !== null) clearTimeout(bootstrapTimer.current);
      bootstrapTimer.current = null;
      active.current = false;
      view?.injectJavaScript("window.T3PreviewStream?.stop(); true;");
      streamEnded();
    };
  }, []);
  const html = previewStreamDocument(
    JSON.stringify(surface ? { ...configuration, access: surface.access } : configuration),
    previewStreamScript,
    gt`Browser viewer stopped unexpectedly.`,
  );
  const baseUrl = Platform.OS === "android" ? "https://localhost/" : "file:///";
  useImperativeHandle(ref, () => ({
    command,
    paste,
    togglePictureInPicture: () =>
      webView.current?.injectJavaScript("window.T3PreviewStream?.pictureInPicture(); true;"),
  }));
  const processTerminated = () => {
    if (!active.current || failed.current) return;
    if (!onRecoverProcess()) fail(m(msg("Browser viewer stopped. Reconnect to try again.")));
  };
  return (
    <View className="flex-1" style={{ backgroundColor: background }}>
      {!compact && control && status === "streaming" ? (
        <View className="flex-row items-center justify-between gap-2 border-b border-secondary-border px-3 py-2">
          <AppText className="text-xs text-foreground-muted">
            {configuration.interactive
              ? previewStreamControlLabel(control, messages)
              : previewWatchingLabel(control, !!onRequestControl, messages)}
          </AppText>
          {control.canOperate || onRequestControl ? (
            <Button
              label={control.controller === "you" ? gt`Release control` : gt`Take control`}
              tone="secondary"
              disabled={control.controller === "another-viewer"}
              onPress={
                onRequestControl ??
                (() =>
                  command({
                    type: control.controller === "you" ? "releaseControl" : "takeControl",
                  }))
              }
            />
          ) : null}
        </View>
      ) : null}
      <View className="relative flex-1">
        <WebView<object>
          ref={webView}
          source={surface ? { uri: surface.uri } : { html, baseUrl }}
          injectedJavaScript={
            surface
              ? `if(location.href===${JSON.stringify(surface.documentUrl)}&&!window.T3PreviewStream){document.open();document.write(${JSON.stringify(html)});document.close();}true;`
              : undefined
          }
          originWhitelist={["*"]}
          scrollEnabled={false}
          bounces={false}
          mixedContentMode={surface ? "never" : "always"}
          allowUniversalAccessFromFileURLs={!surface}
          contentInsetAdjustmentBehavior="never"
          setSupportMultipleWindows={false}
          allowsInlineMediaPlayback
          allowsPictureInPictureMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          style={{ flex: 1, backgroundColor: background }}
          onError={() => fail(m(msg("Browser viewer could not load. Reconnect to try again.")))}
          onHttpError={() => fail(m(msg("Browser viewer could not load. Reconnect to try again.")))}
          onContentProcessDidTerminate={processTerminated}
          onRenderProcessGone={processTerminated}
          onShouldStartLoadWithRequest={(request) =>
            request.url === "about:blank" ||
            (surface
              ? request.url === surface.uri || request.url === surface.documentUrl
              : request.url === baseUrl)
          }
          onMessage={(event) => {
            if (!active.current || failed.current) return;
            const message = previewStreamMessage(event.nativeEvent.data);
            if (message === null) return;
            switch (message.type) {
              case "control": {
                setControl(message);
                if (message.controller !== "you") setSelectMenu(null);
                const previousDialog = dialogRef.current;
                dialogRef.current = message.dialog;
                setPromptText((draft) => previewPromptText(previousDialog, message.dialog, draft));
                setPassword((draft) => previewPromptText(previousDialog, message.dialog, draft));
                onControl?.(message);
                return;
              }
              case "unauthorized":
                if (!onUnauthorized()) {
                  fail(
                    m(msg("This session can't open the browser stream. Reconnect to try again.")),
                  );
                }
                return;
              case "gone":
                setGone(true);
                fail(m(msg("This tab was closed.")));
                onGone?.();
                return;
              case "hostSetup":
                setHostSetup({ need: message.need, command: message.command });
                fail(previewStreamHostSetupMessage(message, m));
                return;
              case "viewport":
                onViewport?.(message);
                return;
              case "scroll":
                onScrollDirection?.(message.direction);
                return;
              case "clipboard":
                void Clipboard.setStringAsync(message.text).catch(() => undefined);
                return;
              case "download":
                offerDownload(message, surface);
                return;
              case "fileChooser":
                setFileChooser(message.chooser);
                return;
              case "selectMenu":
                setSelectMenu(message.menu);
                return;
              case "pictureInPicture":
                onPictureInPicture?.(message, message.detail);
                return;
              case "status":
                if (message.status !== "connecting") clearBootstrapTimer();
                if (message.status === "error") {
                  fail(message.detail ?? m(msg("Browser stream failed.")));
                  return;
                }
                setStatus(message.status);
                if (message.status === "connecting") {
                  if (bootstrapTimer.current === null) {
                    bootstrapTimer.current = setTimeout(bootstrapTimedOut, PREVIEW_TIMEOUT_MS);
                  }
                  // Dialogs may have closed and reopened while this viewer was disconnected.
                  dialogRef.current = null;
                  setControl(null);
                  setFileChooser(null);
                  setSelectMenu(null);
                  onControl?.(null);
                }
                onStreamingChange?.(message.status === "streaming");
                if (message.status === "streaming") onStreaming();
            }
          }}
        />
        {pdfUri ? (
          <View className="absolute inset-0">
            <PdfPreview key={pdfUri} uri={pdfUri} />
          </View>
        ) : null}
      </View>
      {!compact && fileChooser && control?.controller === "you" ? (
        <View className="absolute inset-x-3 top-16 gap-3 rounded-xl border border-secondary-border bg-secondary p-4">
          <AppText className="text-sm text-secondary-foreground">
            {fileChooser.multiple ? gt`The page asks for files.` : gt`The page asks for a file.`}
          </AppText>
          <View className="flex-row justify-end gap-3">
            <Button
              label={gt`Cancel`}
              tone="text"
              disabled={fileChooserBusy}
              onPress={() => answerFileChooser(false)}
            />
            <Button
              label={fileChooser.multiple ? gt`Choose files` : gt`Choose file`}
              tone="secondary"
              disabled={fileChooserBusy}
              onPress={() => answerFileChooser(true)}
            />
          </View>
        </View>
      ) : null}
      {!compact && selectMenu && control?.controller === "you" ? (
        <Sheet
          key={selectMenu.id}
          title={gt`Choose an option`}
          onClose={() =>
            setSelectMenu((current) => (current?.id === selectMenu.id ? null : current))
          }
        >
          {/* oxlint-disable-next-line t3code/require-registered-list-scroll -- Sheet content; the sheet keeps its own header handling. */}
          <LegendList
            data={selectMenu.options}
            // The page answers by option index.
            keyExtractor={(_, index) => String(index)}
            extraData={selectMenu}
            estimatedItemSize={48}
            className="flex-1"
            nestedScrollEnabled
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ padding: 16 }}
            renderItem={({ item, index }) => (
              <ListChoiceRow
                label={item.label}
                selected={index === selectMenu.selectedIndex}
                separated={index > 0}
                disabled={item.disabled}
                onPress={() => {
                  setSelectMenu(null);
                  command({ type: "selectMenu", id: selectMenu.id, index });
                }}
              />
            )}
          />
        </Sheet>
      ) : null}
      {!compact && control?.dialog ? (
        <View className="absolute inset-x-3 top-16 gap-3 rounded-xl border border-secondary-border bg-secondary p-4">
          <AppText className="text-sm text-secondary-foreground">{control.dialog.message}</AppText>
          {control.controller === "you" ? (
            <>
              {control.dialog.type === "prompt" ? (
                <TextInput
                  accessibilityLabel={gt`Dialog response`}
                  className="rounded-lg border border-input-border bg-input px-3 py-2 text-foreground"
                  placeholderTextColorClassName="accent-placeholder"
                  selectionColorClassName="accent-focus/32"
                  value={promptText}
                  onChangeText={setPromptText}
                />
              ) : null}
              {control.dialog.type === "auth" ? (
                <>
                  <TextInput
                    accessibilityLabel={gt`Username`}
                    autoCapitalize="none"
                    autoCorrect={false}
                    className="min-h-[48px] rounded-lg border border-input-border bg-input px-3 py-2 text-foreground android:min-h-[50px]"
                    placeholder={gt`Username`}
                    placeholderTextColorClassName="accent-placeholder"
                    selectionColorClassName="accent-focus/32"
                    value={promptText}
                    onChangeText={setPromptText}
                  />
                  <TextInput
                    accessibilityLabel={gt`Password`}
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry
                    className="min-h-[48px] rounded-lg border border-input-border bg-input px-3 py-2 text-foreground android:min-h-[50px]"
                    placeholder={gt`Password`}
                    placeholderTextColorClassName="accent-placeholder"
                    selectionColorClassName="accent-focus/32"
                    value={password}
                    onChangeText={setPassword}
                  />
                </>
              ) : null}
              <View className="flex-row justify-end gap-3">
                <Button
                  label={gt({ context: "rejects a page dialog" })`Dismiss`}
                  tone="text"
                  onPress={() =>
                    command({
                      type: "dialog",
                      accept: false,
                      authChallengeId: control.dialog?.authChallengeId,
                    })
                  }
                />
                <Button
                  label={gt({ context: "accepts a page dialog" })`Accept`}
                  tone="secondary"
                  onPress={() =>
                    command({
                      type: "dialog",
                      accept: true,
                      ...(control.dialog?.type === "prompt" ? { promptText } : {}),
                      ...(control.dialog?.type === "auth"
                        ? {
                            authChallengeId: control.dialog.authChallengeId,
                            username: promptText,
                            password,
                          }
                        : {}),
                    })
                  }
                />
              </View>
            </>
          ) : (
            <AppText className="text-xs text-foreground-muted">
              {gt`Take control to respond.`}
            </AppText>
          )}
        </View>
      ) : null}
      {status !== "streaming" ? (
        <View
          className="absolute inset-0 items-center justify-center gap-4 px-6"
          style={{ backgroundColor: background }}
        >
          {status === "connecting" ? <AppActivityIndicator colorClassName="accent-icon" /> : null}
          {compact ? (
            status === "error" ? (
              <AppText className="text-center text-xs text-foreground-muted">{gt`Reconnect`}</AppText>
            ) : null
          ) : (
            <AppText
              accessibilityLiveRegion="polite"
              className="text-center text-sm text-foreground-muted"
            >
              {status === "error" ? error : gt`Connecting to browser...`}
            </AppText>
          )}
          {status === "error" && hostSetup && !compact ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Copy ${{ command: hostSetup.command }}`}
              className="w-full flex-row items-center gap-2 rounded-xl border border-secondary-border bg-secondary px-4 py-3"
              onPress={() => {
                void Clipboard.setStringAsync(hostSetup.command).catch(() => undefined);
              }}
            >
              <AppText selectable className="flex-1 font-mono text-sm text-secondary-foreground">
                {hostSetup.command}
              </AppText>
              <AppText className="text-xs text-foreground-muted">
                {gt({ context: "verb" })`Copy`}
              </AppText>
            </Pressable>
          ) : null}
          {status === "error" && !gone && !compact ? (
            <View className="items-center">
              <Button
                label={hostSetup ? gt`Try again` : gt`Reconnect`}
                tone="secondary"
                onPress={onRetry}
              />
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
