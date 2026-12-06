import { AtomRegistry } from "effect/reactivity";
export let appAtomRegistry = AtomRegistry.make();
export function replaceMagpieAtomRegistry() {
  appAtomRegistry.dispose();
  appAtomRegistry = AtomRegistry.make();
  return appAtomRegistry;
}
