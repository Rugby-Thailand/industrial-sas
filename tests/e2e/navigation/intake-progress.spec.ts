import { expect, test } from "@playwright/test";

for (const locale of ["en", "th"] as const) {
  test(`intake progress opens the next unit and Back restores the stored unit (${locale})`, async ({
    page,
    isMobile,
  }) => {
    const th = locale === "th";
    const steps = th ? "ขั้นตอนสร้างสินค้า" : "Creation steps";
    const storedCount = th ? "จัดเก็บ 2/6" : "Stored 2/6";
    const continueLabel = th ? "ต่อ: P-003 · แถว 3" : "Next: P-003 · row 3";
    const url = `/${locale}/finished-goods/pallets/fixture-intake-stored?origin=packing#unit`;
    await page.goto(url);
    const list = page.getByRole("list", { name: steps });
    await expect(list.locator('[aria-current="step"]')).toHaveText(storedCount);
    await expect(list.getByRole("listitem")).toHaveCount(5);
    await expect(page.getByTestId("navigation-ready")).toHaveAttribute(
      "data-ready",
      "true",
    );
    if (isMobile) {
      await page.setViewportSize({ width: 320, height: 720 });
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
      expect(
        await list.evaluate(
          (element) => element.scrollWidth <= element.clientWidth + 1,
        ),
      ).toBe(true);
    }

    await page.getByRole("link", { name: continueLabel }).click();
    await expect(page).toHaveURL(
      `/${locale}/finished-goods/pallets/fixture-intake-next/storage`,
    );
    await expect(
      page.getByRole("heading", {
        name: th ? "พื้นที่จัดเก็บที่แนะนำ" : "Recommended storage",
      }),
    ).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(url);
    await expect(page.getByRole("link", { name: continueLabel })).toBeVisible();
  });
}
