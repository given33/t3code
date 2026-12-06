import { useGT } from "gt-react-native";
import { HostManagedServiceScreen } from "../cloud/HostManagedServiceScreen.magpie";
export function SettingsAuthRouteScreen() {
  const gt = useGT();
  return <HostManagedServiceScreen title={gt("T3 Account")} />;
}
