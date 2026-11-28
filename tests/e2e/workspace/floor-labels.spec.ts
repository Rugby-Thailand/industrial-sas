import { expect, test } from "@playwright/test";

test("keeps every floor QR label inside its card and the grid at 320 px", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/?fixture=fg1&locale=en&labels=1");
  await page
    .getByRole("button", { name: "Print QR labels for floor 2" })
    .click();
  const sheet = page.getByTestId("floor-label-sheet");
  await expect(sheet.locator("figure")).toHaveCount(15);
  const bounds = await sheet.evaluate((grid) => {
    const left = grid.getBoundingClientRect().left;
    const right = left + grid.clientWidth;
    return {
      overflow: grid.scrollWidth - grid.clientWidth,
      clipped: [...grid.querySelectorAll("figure")].filter((card) => {
        const figure = card.getBoundingClientRect();
        const qr = card
          .querySelector("svg")!
          .parentElement!.getBoundingClientRect();
        return (
          qr.left < figure.left ||
          qr.right > figure.right ||
          figure.left < left ||
          figure.right > right
        );
      }).length,
    };
  });
  expect(bounds).toEqual({ overflow: 0, clipped: 0 });
});

test("keeps area legend search within a short viewport", async ({ page }) => {
  await page.setViewportSize({ width: 850, height: 460 });
  await page.goto("/?fixture=fg1&locale=en");
  await page.getByRole("button", { name: "Display options" }).click();

  const legend = page.getByTestId("floor-area-legend");
  await legend.getByText("All area names (14)").click();
  const search = legend.getByRole("searchbox", { name: "Search area names" });
  await search.scrollIntoViewIfNeeded();
  await search.fill("FG1-R01");

  await expect(legend.getByRole("status")).toHaveText("Showing 1 of 14");
  await expect
    .poll(() =>
      search.evaluate((field) => {
        const popup = field.closest('[role="dialog"]');
        if (!popup) return false;
        const bounds = popup.getBoundingClientRect();
        const input = field.getBoundingClientRect();
        return (
          bounds.top >= 0 &&
          bounds.bottom <= window.innerHeight &&
          input.top >= bounds.top &&
          input.bottom <= bounds.bottom
        );
      }),
    )
    .toBe(true);
});

for (const locale of ["en", "th"]) {
  test(`keeps FG1 location codes at 14 px without status text across zoom (${locale})`, async ({
    page,
  }) => {
    await page.goto(`/?fixture=fg1&locale=${locale}`);
    const map = page.locator('svg[role="group"]');
    await expect(map.locator("[data-floor-zone-code]")).toHaveCount(15);
    const zoomIn = page.getByRole("button", {
      name: locale === "th" ? "ขยายภาพ" : "Zoom in",
      exact: true,
    });
    for (const zoom of [1, 2, 3]) {
      if (zoom > 1) for (let step = 0; step < 4; step++) await zoomIn.click();
      await expect
        .poll(async () =>
          map.evaluate((svg) => {
            const labels = [
              ...svg.querySelectorAll<SVGTextElement>("[data-floor-zone-name]"),
            ];
            return (
              labels.length > 0 &&
              labels.every((label) => {
                const matrix = label.getScreenCTM()!;
                return (
                  Math.abs(
                    Number(label.getAttribute("font-size")) *
                      Math.hypot(matrix.a, matrix.b) -
                      14,
                  ) < 0.01
                );
              })
            );
          }),
        )
        .toBe(true);
      const errors = await map.evaluate((svg) => {
        const errors: string[] = [];
        const viewport = svg.getBoundingClientRect();
        const scale = svg.lastElementChild!.getBoundingClientRect();
        const footer = svg
          .parentElement!.querySelector("[data-floor-map-footer]")!
          .getBoundingClientRect();
        for (const label of svg.querySelectorAll<SVGTextElement>(
          "[data-floor-zone-name]",
        )) {
          const text = label.getBoundingClientRect();
          const face = label.previousElementSibling!.getBoundingClientRect();
          if (
            text.left < viewport.left ||
            text.right > viewport.right ||
            text.top < viewport.top ||
            text.bottom > Math.min(viewport.bottom, footer.top) ||
            (text.left < scale.right &&
              text.right > scale.left &&
              text.top < scale.bottom &&
              text.bottom > scale.top) ||
            text.left < face.left + 3 ||
            text.right > face.right - 3 ||
            text.top < face.top + 3 ||
            text.bottom > face.bottom - 3
          )
            errors.push(label.textContent ?? "");
        }
        return errors;
      });
      expect(errors).toEqual([]);
      await expect(
        map.locator("[data-floor-zone-status], [data-floor-callout]"),
      ).toHaveCount(0);
    }
    await expect(
      map.locator('[data-floor-zone-code="FG1-R03"]'),
    ).toHaveAttribute("data-floor-zone-state", "stored");
    await expect(
      map.locator('[data-floor-zone-code="FG1-R08"]'),
    ).toHaveAttribute("data-floor-zone-state", "reserved");
    await expect(
      map.locator('[data-floor-zone-code="FG1-R08"]'),
    ).toHaveAttribute("stroke-dasharray", "4 3");
  });
}
