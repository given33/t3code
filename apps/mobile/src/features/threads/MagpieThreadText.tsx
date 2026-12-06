import type { ComponentProps } from "react";
import { AppText } from "../../components/ui/AppText";
import { useMagpieEmbed } from "./MagpieEmbedContext";

/** Explicit Web point sizes for work-log and agent metadata, independent of rem. */
export function MagpieThreadText(props: ComponentProps<typeof AppText>) {
  const embedded = useMagpieEmbed().embeddedMode === "magpie-omni";
  const classes = props.className ?? "";
  const micro = classes.includes("text-3xs");
  const title = classes.includes("text-sm");
  return (
    <AppText
      {...props}
      style={[
        embedded
          ? {
              fontSize: title ? 14 : micro ? 11 : 12,
              lineHeight: title ? 20 : micro ? 14 : 16,
              fontWeight: classes.includes("font-t3-bold")
                ? "600"
                : classes.includes("font-t3-medium")
                  ? "500"
                  : "400",
            }
          : undefined,
        props.style,
      ]}
    />
  );
}
