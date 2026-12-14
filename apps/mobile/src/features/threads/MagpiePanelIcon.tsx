import { SymbolView } from "expo-symbols";
import { Platform } from "react-native";
import IconListDetails from "@tabler/icons-react-native/IconListDetails";
import IconLayoutBottombar from "@tabler/icons-react-native/IconLayoutBottombar";
import { withUniwind } from "uniwind";
export { MagpieCanvasFade } from "./MagpieCanvasFade";
export { useMagpieCanvasColor } from "./magpieTheme";

const NativeSymbol = withUniwind(SymbolView, {
  tintColor: { fromClassName: "tintColorClassName", styleProperty: "accentColor" },
});
const DetailsIcon = withUniwind(IconListDetails, {
  color: { fromClassName: "tintColorClassName", styleProperty: "accentColor" },
});
const TerminalIcon = withUniwind(IconLayoutBottombar, {
  color: { fromClassName: "tintColorClassName", styleProperty: "accentColor" },
});

export function MagpiePanelIcon(props: { readonly kind: "details" | "terminal" }) {
  if (Platform.OS === "ios")
    return (
      <NativeSymbol
        name={
          props.kind === "details" ? "list.bullet.rectangle" : "rectangle.bottomthird.inset.filled"
        }
        size={18}
        tintColorClassName="accent-foreground"
      />
    );
  const Icon = props.kind === "details" ? DetailsIcon : TerminalIcon;
  return <Icon size={18} tintColorClassName="accent-foreground" strokeWidth={1.8} />;
}
