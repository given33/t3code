import { Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { appAtomRegistry, replaceMagpieAtomRegistry } from "./atom-registry.magpie";

const captured = appAtomRegistry;

describe("Magpie atom registry generations", () => {
  it("keeps module-level references live while isolating concrete session registries", () => {
    const atom = Atom.make(0);
    captured.set(atom, 10);
    expect(captured.get(atom)).toBe(10);
    const gen1 = replaceMagpieAtomRegistry();
    try {
      expect(appAtomRegistry).toBe(captured);
      expect(gen1).not.toBe(captured);
      expect(captured.get(atom)).toBe(0);
      captured.set(atom, 11);
      expect(gen1.get(atom)).toBe(11);
      gen1.set(atom, 12);
      expect(captured.get(atom)).toBe(12);
      const gen2 = replaceMagpieAtomRegistry();
      try {
        expect(gen2).not.toBe(gen1);
        expect(() => gen1.get(atom)).toThrow("registry is disposed");
        expect(captured.get(atom)).toBe(0);
        captured.set(atom, 20);
        expect(gen2.get(atom)).toBe(20);
        gen1.dispose();
        expect(gen2.get(atom)).toBe(20);
        expect(captured.get(atom)).toBe(20);
      } finally {
        gen2.dispose();
      }
    } finally {
      gen1.dispose();
    }
  });

  it("delegates registry methods and properties with the current instance as this", () => {
    const registry = replaceMagpieAtomRegistry();
    const atom = Atom.make(1);
    const listener = vi.fn();
    const unmount = captured.mount(atom);
    const unsubscribe = captured.subscribe(atom, listener);
    try {
      expect(AtomRegistry.isAtomRegistry(captured)).toBe(true);
      expect(captured.scheduler).toBe(registry.scheduler);
      expect(captured.getNodes()).toBe(registry.getNodes());
      captured.update(atom, (value) => value + 1);
      expect(registry.get(atom)).toBe(2);
      expect(listener).toHaveBeenLastCalledWith(2);
      captured.refresh(atom);
      expect(captured.get(atom)).toBe(registry.get(atom));
      const onNodeAdded = vi.fn();
      captured.onNodeAdded = onNodeAdded;
      expect(registry.onNodeAdded).toBe(onNodeAdded);
    } finally {
      unsubscribe();
      unmount();
      registry.dispose();
    }
  });

  it("recovers on replacement after the current session has already disposed", () => {
    const registry = replaceMagpieAtomRegistry();
    registry.dispose();
    const atom = Atom.make(0);
    expect(() => captured.get(atom)).toThrow("registry is disposed");
    const next = replaceMagpieAtomRegistry();
    try {
      captured.set(atom, 3);
      registry.dispose();
      expect(captured.get(atom)).toBe(3);
      expect(next.get(atom)).toBe(3);
    } finally {
      next.dispose();
    }
  });
});
