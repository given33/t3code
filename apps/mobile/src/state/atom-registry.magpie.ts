import { AtomRegistry } from "effect/reactivity";

let current = AtomRegistry.make();

export const appAtomRegistry: AtomRegistry.AtomRegistry = new Proxy(current, {
  get(_target, property) {
    const value = Reflect.get(current, property, current);
    if (typeof value !== "function") return value;
    return (...args: ReadonlyArray<unknown>) =>
      Reflect.apply(Reflect.get(current, property, current), current, args);
  },
  set(_target, property, value) {
    return Reflect.set(current, property, value, current);
  },
});

export function isCurrentMagpieAtomRegistry(registry: AtomRegistry.AtomRegistry) {
  return current === registry;
}

export function replaceMagpieAtomRegistry() {
  current.dispose();
  const next = AtomRegistry.make();
  current = next;
  return next;
}
