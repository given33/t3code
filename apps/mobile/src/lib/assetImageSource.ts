import type { EnvironmentId } from "@t3tools/contracts";
import { appAtomRegistry } from "../state/atom-registry";
import { environmentSession } from "../state/session";
import { scopedAssetImageSource } from "./assetImageCache";

export { assetImageCacheKey, cachedImageOriginal } from "./assetImageCache";

function readImageSessionId(environmentId: EnvironmentId) {
  const session = appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId));
  return session._tag === "Success" && session.value.authenticated
    ? session.value.sessionId
    : undefined;
}

export const assetImageSource = scopedAssetImageSource.bind(null, readImageSessionId);
