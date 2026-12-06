import type { ComponentProps } from "react";
import { AppText } from "../../components/ui/AppText";
import { useMagpieEmbed } from "./MagpieEmbedContext";

/** Approval and question banners use the Web's compact text hierarchy. */
export function MagpieBannerText(props: ComponentProps<typeof AppText>) {
  const embedded = useMagpieEmbed().embeddedMode === "magpie-omni";
  return (
    <AppText
      {...props}
      style={[
        embedded
          ? {
              fontSize: 12,
              lineHeight: 16,
              letterSpacing: 0,
              fontWeight: props.className?.includes("font-t3-bold")
                ? "600"
                : props.className?.includes("font-t3-medium")
                  ? "500"
                  : "400",
            }
          : undefined,
        props.style,
      ]}
    />
  );
}
