import { requireOptionalNativeModule } from "expo";
import type { MagpieOmniBridge } from "../../../../packages/client-runtime/src/native/magpieBridgeTypes";

export type * from "../../../../packages/client-runtime/src/native/magpieBridgeTypes";

export function getMagpieOmniBridge(): MagpieOmniBridge | null {
  return requireOptionalNativeModule<MagpieOmniBridge>("MagpieOmniBridge");
}

export function requireMagpieOmniBridge(): MagpieOmniBridge {
  const bridge = getMagpieOmniBridge();
  if (bridge === null) throw new Error("MagpieOmniBridge is unavailable.");
  return bridge;
}
