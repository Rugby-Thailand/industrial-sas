import { expect, test } from "@playwright/test";

// Synthetic suggestions with long unbroken SKU, name and lot codes.
for (const locale of ["en", "th"] as const)
  for (const width of [320, 390] as const)
    test(`${locale} ticket link choices wrap long codes inside the dialog at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`/${locale}/finished-goods/fixture-scan-link`);
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      const radios = dialog.getByRole("radio");
      await expect(radios).toHaveCount(3);
      const geometry = await dialog.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const labels = [...element.querySelectorAll("label")];
        return {
          dialogRight: box.right,
          viewport: window.innerWidth,
          pageScroll: document.documentElement.scrollWidth,
          dialogScroll: element.scrollWidth - element.clientWidth,
          widest: Math.max(
            ...labels.flatMap((label) =>
              [label, ...label.querySelectorAll("span")].map(
                (node) => node.getBoundingClientRect().right,
              ),
            ),
          ),
          shortest: Math.min(
            ...labels.map((label) => label.getBoundingClientRect().height),
          ),
        };
      });
      expect(geometry.dialogRight).toBeLessThanOrEqual(geometry.viewport);
      expect(geometry.pageScroll).toBeLessThanOrEqual(geometry.viewport);
      expect(geometry.dialogScroll).toBe(0);
      // Every choice's text ends inside the dialog: nothing is clipped.
      expect(geometry.widest).toBeLessThanOrEqual(geometry.dialogRight);
      expect(geometry.shortest).toBeGreaterThanOrEqual(44);
      // A choice is still selectable by its wrapped text.
      await dialog.getByText(/LOT-FO-FIXTURE-0001-REWORK-B/).click();
      await expect(radios.nth(2)).toBeChecked();
    });
