import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { TimelineMinimap } from "./TimelineMinimap";

it("keeps keyboard selection individual when many turns share a strip", async () => {
  const items = Array.from({ length: 300 }, (_, index) => ({
    id: `turn-${index}`,
    rowIndex: index * 3,
    userText: `**Question** ${index}`,
    assistantText: `Answer ${index}`,
  }));
  const scrollToIndex = vi.fn();
  const strips = new Map<string, HTMLSpanElement>();
  await using screen = await render(
    <div className="relative h-96">
      <TimelineMinimap
        hasPersistentGutter
        hitStrip={{ left: 32, width: 40 }}
        items={items}
        stripMap={strips}
        currentIndex={131}
        atEnd={false}
        onSelect={(item) => scrollToIndex(item.rowIndex)}
        onWheel={() => {}}
      />
    </div>,
  );
  const button = screen.getByRole("button", { name: /Jump to message/ });
  await vi.waitFor(() => {
    expect(strips.size).toBe(items.length);
    expect(new Set(strips.values()).size).toBeLessThan(items.length);
  });
  (button.element() as HTMLButtonElement).focus();
  await expect.element(screen.getByText("Answer 131")).toBeVisible();
  await userEvent.keyboard("{ArrowDown}");
  await expect.element(screen.getByText("Question 132")).toBeVisible();
  expect(scrollToIndex).not.toHaveBeenCalled();
  await userEvent.keyboard("{Enter}");
  expect(scrollToIndex).toHaveBeenLastCalledWith(items[132]!.rowIndex);
  await userEvent.keyboard("{End}{Enter}");
  expect(scrollToIndex).toHaveBeenLastCalledWith(items[299]!.rowIndex);
  await userEvent.keyboard("{Home}{Enter}{Escape}");
  expect(scrollToIndex).toHaveBeenLastCalledWith(items[0]!.rowIndex);
  await expect.element(screen.getByText("Answer 0")).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Previous turn" }).click();
  expect(scrollToIndex).toHaveBeenLastCalledWith(items[130]!.rowIndex);
  await screen.getByRole("button", { name: "Next turn" }).click();
  expect(scrollToIndex).toHaveBeenLastCalledWith(items[132]!.rowIndex);
});
