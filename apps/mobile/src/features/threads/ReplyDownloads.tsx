import { useFocusEffect } from "@react-navigation/native";
import {
  AuthFilesystemReadScope,
  AuthOrchestrationReadScope,
  type AssetResource,
  type ChatAttachment,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useCallback } from "react";
import { Pressable, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { useRefreshAssetUrl } from "../../state/assets";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  usePreparedConnection,
} from "../../state/session";
import { TransferProgressView, useFileTransfer } from "../files/FileTransfer";
import { replyDownloadLinks } from "./fileChipMenu";
import { useMagpieEmbed } from "./MagpieEmbedContext";

function DownloadRow(props: {
  readonly environmentId: EnvironmentId;
  readonly resource: Extract<AssetResource, { _tag: "attachment" | "media-file" }>;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes?: number;
}) {
  const gt = useGT();
  const { environmentId, resource, name, mimeType } = props;
  const embed = useMagpieEmbed(environmentId);
  const connection = usePreparedConnection(environmentId);
  const base = connection._tag === "Some" ? connection.value.httpBaseUrl : null;
  const refresh = useRefreshAssetUrl(environmentId, resource);
  const { bind, cancel, progress, save } = useFileTransfer({
    identity: JSON.stringify([environmentId, embed.hostId, embed.generation, base, resource]),
    environmentId,
    name,
    mimeType,
    sizeBytes: props.sizeBytes ?? 0,
    resolve: async () => {
      const permission =
        resource._tag === "attachment" ? AuthOrchestrationReadScope : AuthFilesystemReadScope;
      if (!readEnvironmentScope(environmentId, permission)) return null;
      const url = await refresh();
      return readEnvironmentScope(environmentId, permission) ? url : null;
    },
  });
  useFocusEffect(useCallback(() => cancel, [cancel]));
  const disabled = !base || progress !== null;
  return (
    <View ref={bind} className="my-1" style={{ width: 280, maxWidth: "100%" }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Download ${{ name }}`}
        accessibilityState={{ disabled, busy: progress !== null }}
        className="min-h-11 flex-row items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 active:bg-subtle disabled:opacity-40"
        disabled={disabled}
        onPress={save}
      >
        <SymbolView name="arrow.down" size={16} tintColorClassName="accent-foreground" />
        <AppText
          numberOfLines={2}
          className="min-w-0 flex-1 font-t3-medium text-sm text-foreground"
        >
          {name}
        </AppText>
      </Pressable>
      {progress ? <TransferProgressView inline progress={progress} onCancel={cancel} /> : null}
    </View>
  );
}

export default function ReplyDownloads(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null | undefined;
  readonly markdown: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly additionalAttachments: ReadonlyArray<ChatAttachment>;
}) {
  const { environmentId, threadId, markdown, workspaceRoot, attachments, additionalAttachments } =
    props;
  const embed = useMagpieEmbed(environmentId);
  const canRead = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const canReadAttachments = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  // Both paired-host RPC policies require actions to issue assets.createUrl.
  if (
    embed.embeddedMode !== "magpie-omni" ||
    embed.permissions?.readOnly ||
    embed.permissions?.actions === false
  )
    return null;
  const links =
    canRead && markdown ? replyDownloadLinks(markdown, workspaceRoot, threadId, attachments) : [];
  return (
    <>
      {canReadAttachments &&
        additionalAttachments.map(({ id, name, mimeType, sizeBytes }) => (
          <DownloadRow
            key={id}
            environmentId={environmentId}
            name={name}
            mimeType={mimeType}
            sizeBytes={sizeBytes}
            resource={{
              _tag: "attachment",
              attachmentId: id,
              fileName: name,
              mimeType,
              disposition: "attachment",
            }}
          />
        ))}
      {links.map((file) => (
        <DownloadRow key={file.resource.path} environmentId={environmentId} {...file} />
      ))}
    </>
  );
}
