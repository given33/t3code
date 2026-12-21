import { SOURCE_CONTROL_MEDIA_ASSET } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { createContext, useContext, useId } from "react";
import { MediaVideoPlayer } from "../../components/MediaVideoPlayer";
import { useRefreshAssetUrl } from "../../state/assets";
import { useInlineMedia } from "./useInlineMedia";
import {
  mediaVideoPreviewUri,
  mediaVideoThumbnailKey,
  type MediaVideoPreviewSource,
} from "../../lib/videoPreviewSource";

export const ThreadMediaVisibleContext = createContext(false);
/** Asks the feed to keep this row out of list recycling while its media holds playback state. */
export const ThreadMediaRetainContext = createContext<(retained: boolean) => void>(() => {});

interface ThreadMarkdownVideoProps {
  readonly source: MediaVideoPreviewSource;
  /** Keeps the player and its poster across source changes that show the same video. */
  readonly thumbnailKey?: string;
  readonly thumbnailVisible?: boolean;
  readonly onPlaybackStart?: () => void;
  readonly borderRadius?: number;
}

export function ThreadMarkdownVideo(props: ThreadMarkdownVideoProps) {
  const identity = props.thumbnailKey ?? mediaVideoThumbnailKey(props.source);
  return <InlineVideo key={identity} {...props} />;
}

function InlineVideo(props: ThreadMarkdownVideoProps) {
  const gt = useGT();
  const { source } = props;
  const feedVisible = useContext(ThreadMediaVisibleContext);
  const visible = props.thumbnailVisible ?? feedVisible;
  const { asset, preview, scope } = useInlineMedia(
    "environmentId" in source ? source.environmentId : null,
    "resource" in source ? source.resource : null,
  );
  const localId = useId();
  const thumbnailKey =
    props.thumbnailKey ??
    (scope && "resource" in source && source.resource._tag !== SOURCE_CONTROL_MEDIA_ASSET
      ? JSON.stringify([scope, mediaVideoThumbnailKey(source), preview?.fileRevision])
      : JSON.stringify([scope, localId]));
  const unavailable = "resource" in source && asset._tag === "Failure" && !preview;
  const refreshAssetUrl = useRefreshAssetUrl(
    "environmentId" in source ? source.environmentId : null,
    "resource" in source ? source.resource : null,
  );
  const uri = mediaVideoPreviewUri(source, asset._tag === "Success" ? asset.url : null);
  return (
    <MediaVideoPlayer
      key={JSON.stringify([thumbnailKey, unavailable])}
      uri={uri}
      resolvePlaybackUri={
        "resource" in source
          ? async () => mediaVideoPreviewUri(source, await refreshAssetUrl())
          : undefined
      }
      name={source.name}
      thumbnailKey={thumbnailKey}
      thumbnailVisible={visible}
      visible={visible}
      onPlaybackStart={props.onPlaybackStart}
      unavailable={unavailable}
      unavailableDetail={
        asset._tag === "Failure" && asset.reason === "missing-file-access"
          ? gt`This connection cannot read host files. Pair again with a new link to view it.`
          : undefined
      }
      actionsSource={source.actionsSource}
      borderRadius={props.borderRadius}
    />
  );
}
