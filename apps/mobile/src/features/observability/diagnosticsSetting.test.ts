import { afterEach, expect, it, vi } from "vite-plus/test";
const mocks = vi.hoisted(() => ({
  embedded: false,
  active: false,
  load: vi.fn(async () => ({ connectionTracesEnabled: true })),
}));
vi.mock("../../native/magpieBridge", () => ({
  getMagpieOmniBridge: () => (mocks.embedded ? {} : null),
}));
vi.mock("../../connection/magpieSession", () => ({
  getMagpieSessionTransport: () => (mocks.active ? { isActive: () => true } : null),
}));
vi.mock("../../persistence/imperative", () => ({ loadPreferences: mocks.load }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
  mocks.load.mockClear();
});
it("does not read host persistence before the embedded transport attaches", async () => {
  mocks.embedded = true;
  mocks.active = false;
  const warning = vi.spyOn(console, "warn");
  const setting = await import("./diagnosticsSetting");
  await vi.dynamicImportSettled();
  expect(mocks.load).not.toHaveBeenCalled();
  expect(setting.connectionTracesEnabled()).toBe(false);
  expect(warning).not.toHaveBeenCalled();
});
it("preserves standalone preference loading", async () => {
  mocks.embedded = false;
  const setting = await import("./diagnosticsSetting");
  await vi.dynamicImportSettled();
  expect(mocks.load).toHaveBeenCalledOnce();
  expect(setting.connectionTracesEnabled()).toBe(true);
});
it("loads a ready host and keeps a user toggle made during loading", async () => {
  mocks.embedded = true;
  mocks.active = true;
  const setting = await import("./diagnosticsSetting");
  setting.setConnectionTracesEnabled(false);
  await vi.dynamicImportSettled();
  expect(mocks.load).toHaveBeenCalledOnce();
  expect(setting.connectionTracesEnabled()).toBe(false);
});
