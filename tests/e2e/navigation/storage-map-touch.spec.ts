import { expect, test } from "@playwright/test";

test("storage map toolbar controls meet the 44px touch size on coarse pointers", async ({
  page,
}) => {
  await page.goto("/en/previous");
  await page.getByRole("link", { name: "Open storage workspace" }).click();
  const toolbar = page.locator("[data-workspace-toolbar]");
  await expect(toolbar).toBeVisible();
  const coarse = await page.evaluate(
    () => window.matchMedia("(pointer: coarse)").matches,
  );
  const sizes = await toolbar.locator("button:visible").evaluateAll((buttons) =>
    buttons.map((button) => {
      const box = button.getBoundingClientRect();
      return {
        name: button.getAttribute("aria-label") ?? button.textContent,
        width: box.width,
        height: box.height,
      };
    }),
  );
  expect(sizes.length).toBeGreaterThan(2);
  for (const size of sizes) {
    if (coarse) {
      expect
        .soft(size.height, `${size.name} height`)
        .toBeGreaterThanOrEqual(44);
      expect.soft(size.width, `${size.name} width`).toBeGreaterThanOrEqual(44);
    } else {
      // Fine pointers keep the dense desktop toolbar.
      expect
        .soft(size.height, `${size.name} height`)
        .toBeGreaterThanOrEqual(36);
    }
  }
});
