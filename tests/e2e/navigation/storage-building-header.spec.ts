import { expect, test } from "@playwright/test";
import { messagesFor } from "../../../src/i18n/messages";

test("fits the complete Draft building header at desktop and phone widths", async ({
  page,
}) => {
  for (const [locale, width] of [
    ["en", 1280],
    ["th", 390],
  ] as const) {
    const copy = messagesFor(locale).StorageLayouts;
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/${locale}/master-data/storage-layouts/fixture-building`);
    const title = page.getByRole("heading", {
      level: 1,
      name: "Storage editor fixture",
    });
    const header = page.locator("header").filter({ has: title });
    await expect(title).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(header.getByText("FIXTURE", { exact: true })).toBeVisible();
    await expect(header.getByText(copy.draft, { exact: true })).toBeVisible();
    const actions = [
      header.getByRole("link", { name: copy.review, exact: true }),
      header.getByRole("button", { name: copy.openSettings }),
      header.getByRole("button", {
        name: copy.layoutActions.buildingActions.replace("{code}", "FIXTURE"),
      }),
    ];
    for (const action of actions) {
      await expect(action).toBeVisible();
      const bounds = await action.boundingBox();
      if (!bounds) throw new Error("Expected a visible building action");
      expect(bounds.height).toBeGreaterThanOrEqual(width === 390 ? 44 : 36);
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    }
    for (const view of [copy.storageFloorView, copy.buildingModelView]) {
      await expect(header.getByRole("button", { name: view })).toHaveCount(0);
      await expect(page.getByRole("button", { name: view })).toBeVisible();
    }
    expect(
      await header.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
  }
});
