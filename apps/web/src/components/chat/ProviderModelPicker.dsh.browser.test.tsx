import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionSelection,
} from "@t3tools/contracts";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { ProviderModelPicker } from "./ProviderModelPicker";
import { ComposerEffortColumn, ComposerPickerFooter } from "./ComposerModelEffort";
import { resolveRuntimeModeOptions } from "./runtimeModeConfig";

const instanceId = ProviderInstanceId.make("dsh");
const levels = ["_t3/empty", "off", "low", "medium", "high", "xhigh", "max"];
const models = Array.from({ length: 24 }, (_, index) => ({
  slug: JSON.stringify(["pixel", "deepseek-" + index]),
  name: "DeepSeek V4.1 Flash " + (index + 1),
  isCustom: false,
  capabilities: {
    optionDescriptors: [
      {
        id: "reasoning_effort",
        label: "Reasoning",
        type: "select" as const,
        role: "reasoning" as const,
        currentValue: "high",
        options: levels.map((id) => ({ id, label: id === "_t3/empty" ? "Provider default" : id })),
      },
    ],
  },
}));
const entries = deriveProviderInstanceEntries([
  {
    instanceId,
    driver: ProviderDriverKind.make("dsh"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-05T00:00:00.000Z",
    models,
    slashCommands: [],
    skills: [],
  },
]);
function Picker() {
  const [model, setModel] = useState(models[0]!.slug);
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
  const traits = {
    provider: ProviderDriverKind.make("dsh"),
    instanceId,
    model,
    models,
    modelOptions: options,
    onModelOptionsChange: (next: ReadonlyArray<ProviderOptionSelection> | undefined) =>
      setOptions(next ?? []),
  };
  return (
    <div style={{ position: "fixed", insetInline: 16, bottom: 20 }}>
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={instanceId}
        model={model}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={new Map([[instanceId, models]])}
        triggerAriaLabel="Choose DSH model"
        onInstanceModelChange={(_, next) => setModel(next)}
        effortColumn={<ComposerEffortColumn traits={traits} includeExtraOptions={false} />}
        footer={
          <ComposerPickerFooter
            traits={traits}
            includeExtraOptions
            runtimeMode="full-access"
            runtimeModeOptions={resolveRuntimeModeOptions(
              ["approval-required", "full-access"],
              undefined,
            )}
            onRuntimeModeChange={() => {}}
          />
        }
      />
      <output aria-label="DSH selection">{JSON.stringify({ model, options })}</output>
    </div>
  );
}

it.each([
  [375, 667],
  [390, 844],
  [1280, 900],
])("keeps the DSH list, effort and footer separate at %s x %s", async (width, height) => {
  const original = { width: innerWidth, height: innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(original.width, original.height),
  };
  await page.viewport(width!, height!);
  await using screen = await render(<Picker />);
  await screen.getByRole("button", { name: "Choose DSH model", exact: true }).click();
  const reasoning = page.getByRole("radiogroup", { name: "Reasoning", exact: true });
  await expect.element(reasoning.getByRole("radio")).toHaveLength(7);
  await reasoning.getByRole("radio", { name: "xhigh", exact: true }).click();
  await vi.waitFor(() =>
    expect(
      JSON.parse(
        screen.getByRole("status", { name: "DSH selection" }).element().textContent ?? "{}",
      ).options,
    ).toEqual([{ id: "reasoning_effort", value: "xhigh" }]),
  );
  const geometry = () => {
    const list = document.querySelector<HTMLElement>("[data-model-picker-content]")!;
    const effort = document.querySelector<HTMLElement>("[data-model-picker-effort]")!;
    const footer = document.querySelector<HTMLElement>("[data-model-picker-footer]")!;
    const a = list.getBoundingClientRect(),
      b = effort.getBoundingClientRect(),
      c = footer.getBoundingClientRect();
    return {
      list: a,
      effort: b,
      footer: c,
      scrollable: [...list.querySelectorAll<HTMLElement>("*")].find(
        (el) =>
          el.scrollHeight > el.clientHeight + 10 &&
          /auto|scroll/.test(getComputedStyle(el).overflowY),
      ),
    };
  };
  await vi.waitFor(() => {
    const { list, effort, footer, scrollable } = geometry();
    expect(list.height).toBeGreaterThan(60);
    expect(list.bottom).toBeLessThanOrEqual(effort.top + 1);
    expect(effort.bottom).toBeLessThanOrEqual(footer.top + 1);
    expect(footer.bottom).toBeLessThanOrEqual(height!);
    expect(footer.left).toBeGreaterThanOrEqual(0);
    expect(footer.right).toBeLessThanOrEqual(width!);
    expect(scrollable).toBeDefined();
  });
  const scroller = geometry().scrollable!;
  scroller.scrollTop = scroller.scrollHeight;
  await vi.waitFor(() => expect(scroller.scrollTop).toBeGreaterThan(0));
  scroller.scrollTop = 0;
  await userEvent.keyboard("{Escape}");
});
