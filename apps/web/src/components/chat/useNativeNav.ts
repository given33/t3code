import { useEffect, useState } from "react";

/** The native shell may inject its marker before or after React mounts. */
export function useNativeNav(): boolean {
  const [nativeNav, setNativeNav] = useState(
    () =>
      typeof document !== "undefined" &&
      document.documentElement.hasAttribute("data-t3m-native-nav"),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the native shell's document marker
  useEffect(() => {
    const root = document.documentElement;
    const update = () => setNativeNav(root.hasAttribute("data-t3m-native-nav"));
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ["data-t3m-native-nav"] });
    return () => observer.disconnect();
  }, []);
  return nativeNav;
}
