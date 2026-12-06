import { useGT } from "gt-react-native";
import { HostManagedServiceScreen } from "../cloud/HostManagedServiceScreen.magpie";
export function SettingsNotificationsRouteScreen() {
  const gt = useGT();
  return <HostManagedServiceScreen title={gt("Notifications")} />;
}
