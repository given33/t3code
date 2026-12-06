import { useGT } from "gt-react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SettingsScreen } from "../settings/components/SettingsScreen";
export function HostManagedServiceScreen({ title }: { readonly title: string }) {
  const gt = useGT();
  return (
    <SettingsScreen title={title}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="px-5 pt-4"
      >
        <Text className="text-base text-foreground-muted">
          {gt("This service is managed by the host app.")}
        </Text>
      </ScreenScrollView>
    </SettingsScreen>
  );
}
