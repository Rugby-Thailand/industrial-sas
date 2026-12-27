/** The pallet sticker as a printer of 203 dots to the inch gets it. */
import type { Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";

import { barcodePreviewUrl as url } from "../support/barcodePreview";

test.use({ deviceScaleFactor: 203 / 96 });

async function open(page: Page, more = "") {
  // No print window: the sheet stays up, as it does while one is open.
  await page.addInitScript(() => {
    window.print = () => {
      document.documentElement.dataset.printed = "";
    };
  });
  await page.goto(`${url}/?screen=stickers${more}`);
  await expect(page.locator("main [data-sticker]").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

const stickers = (page: Page) => page.locator("main > [data-sticker]");

test("a picture of the sticker is read by the app's own decoder", async ({
  page,
}) => {
  await open(page);
  for (const [index, bars] of [
    [0, "PRT-RSC450-BOX-01A"],
    [1, undefined],
    [3, "PRT-RSC450-BOX-01A-LONG-CU"],
  ] as const) {
    const png = await stickers(page).nth(index).screenshot();
    const read = await page.evaluate(
      (data) => window.stickerPreview.read(data),
      png.toString("base64"),
    );
    expect(read).toContain(`ISAS:PALLET:1:preview${index + 1}`);
    if (bars) expect(read).toContain(bars);
  }
});

test("bars are never thinner than two dots, and every code is written", async ({
  page,
}) => {
  await open(page);
  const widths = await stickers(page).evaluateAll((all) =>
    all.map((one) =>
      Number(one.querySelector("[data-bars]")?.getAttribute("data-bars") ?? 0),
    ),
  );
  for (const width of widths.filter(Boolean))
    expect(width).toBeGreaterThanOrEqual(0.25);
  expect(widths.map(Boolean)).toEqual([true, false, false, true, true]);
  await expect(stickers(page).nth(1)).toContainText("CODE-REV-007");
  await expect(stickers(page).nth(2)).toContainText("กล่อง-450x350");
});

test("five stickers in a row are five pages of 100 by 150 mm", async ({
  page,
}) => {
  await open(page);
  await expect(page.locator("html[data-printed]")).toBeAttached();
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString("latin1");
  const pages = [...pdf.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)];
  expect(pages).toHaveLength(5);
  for (const [, width, height] of pages) {
    // In points, 72 to the inch.
    expect(Math.abs(Number(width) - (100 / 25.4) * 72)).toBeLessThan(1);
    expect(Math.abs(Number(height) - (150 / 25.4) * 72)).toBeLessThan(1);
  }
});

/** What does not stay inside its box, on any of the stickers on the screen. */
const outside = (page: Page) =>
  stickers(page).evaluateAll((all) =>
    all.flatMap((sticker) => {
      const edge = sticker.getBoundingClientRect();
      const out = [...sticker.querySelectorAll("p, svg, svg text, span")]
        .filter((part) => {
          // A line of a drawing has the drawing as its box.
          const box = (
            part.tagName === "text" ? part.parentElement! : sticker
          ).getBoundingClientRect();
          const own = part.getBoundingClientRect();
          return (
            own.right > box.right + 0.5 ||
            own.left < box.left - 0.5 ||
            own.bottom > edge.bottom + 0.5
          );
        })
        .map((part) => part.textContent);
      // The middle gives way first: nothing of it may be cut off.
      const middle = sticker.querySelector("[data-middle]")!;
      if (middle.scrollHeight > middle.clientHeight + 1) out.push("middle");
      return out.length
        ? [`${sticker.getAttribute("data-sticker")}: ${out.join(" | ")}`]
        : [];
    }),
  );

test("the longest of everything stays inside its box", async ({ page }) => {
  await open(page);
  expect(await outside(page)).toEqual([]);
});

test("every day of a year stays inside its box", async ({ page }) => {
  await open(page, "&year");
  await expect(stickers(page)).toHaveCount(366);
  expect(await outside(page)).toEqual([]);
});
