import { expect, test, type Page } from "@playwright/test";
import { messagesFor } from "../../../src/i18n/messages";

/**
 * UX-019 locked partial repack in a real browser. Synthetic units only: A is
 * moving, B stored, C held by a reserved placement, D eligible. The backend is
 * the in-browser fixture (sessionStorage); nothing is written anywhere else.
 */
const ready = (page: Page) =>
  expect(page.getByTestId("navigation-ready")).toHaveAttribute(
    "data-ready",
    "true",
  );
const nativeBack = async (page: Page) => {
  await page.evaluate(() => window.history.back());
  await page.waitForTimeout(150);
};
const path = (page: Page) => {
  const location = new URL(page.url());
  return location.pathname + location.search + location.hash;
};

for (const locale of ["en", "th"] as const) {
  test(`${locale} saves only still-available units of a locked batch with exact retry, Back and keyboard focus`, async ({
    page,
  }) => {
    const copy = messagesFor(locale).FinishedGoods.copy;
    const url = `/${locale}/finished-goods/batches/fixture-packing-locked?source=queue#draft`;
    await page.goto(url);
    await ready(page);
    await page.evaluate(() => {
      sessionStorage.clear();
      localStorage.clear();
    });
    await page.reload();
    await ready(page);

    // Edit B (about to be stored) and D (stays eligible) while editable.
    const selector = page.locator(
      `[aria-label="${copy["select-storage-unit"]}"]`,
    );
    const length = page.getByRole("spinbutton", {
      name: `${copy.length} (${copy.m})`,
    });
    const confirmed = page.getByRole("checkbox", {
      name: copy[
        "i-checked-this-unit-s-actual-outer-dimensions-including-its-base-and-pac"
      ],
    });
    for (const [n, value] of [
      [2, "1.3"],
      [4, "1.1"],
    ] as const) {
      await selector
        .getByRole("button", { name: `${copy.pallet} ${n}` })
        .click();
      await length.fill(value);
      await confirmed.check();
    }
    await page.evaluate(() =>
      window.dispatchEvent(new Event("packing-fixture-lock")),
    );

    const panel = page.getByRole("region", {
      name: copy["packing-save-available-edits"],
    });
    // Listed units only (the export summary repeats every unit).
    const item = (text: RegExp) =>
      panel.getByRole("listitem").filter({ hasText: text });
    await expect(item(/\(P-D\):.*1\.1 ×/)).toBeVisible();
    await expect(item(/\(P-B\):.*1\.3 ×/)).toBeVisible();
    // Unedited held units are neither offered nor remapped.
    await expect(item(/\(P-A\)|\(P-C\)/)).toHaveCount(0);
    await expect(
      panel.getByRole("link", {
        name: copy["view-locked-units-in-batch-management"],
      }),
    ).toHaveAttribute("href", /\/finished-goods\/products\/[^?]+$/);

    // Keyboard opens the review; native Back closes only the dialog.
    const review = panel.getByRole("button", {
      name: copy["review-available-unit-changes"],
    });
    await review.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", {
      name: copy["save-available-units"],
    });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(copy["partial-repack-normalization"]),
    ).toBeVisible();
    await nativeBack(page);
    await expect(dialog).toHaveCount(0);
    expect(path(page)).toBe(url);

    // A slow write whose response is then lost.
    await page.evaluate(() => {
      sessionStorage.setItem("packing-locked-delay", "1500");
      sessionStorage.setItem("packing-locked-lose-next", "1");
    });
    await review.focus();
    await page.keyboard.press("Enter");
    const confirm = dialog.getByRole("button", {
      name: copy["confirm-save-available-units"],
    });
    await confirm.focus();
    await page.keyboard.press("Enter");
    const saving = dialog.getByRole("button", { name: copy.saving });
    await expect(saving).toHaveAttribute("aria-disabled", "true");
    // Keyboard focus stays on the pending action in every engine.
    await expect(saving).toBeFocused();
    // Back is held while the write is pending.
    await nativeBack(page);
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: copy["retry-saved-request"] }),
    ).toBeVisible({ timeout: 10_000 });

    // Remount: the exact stored request is retried and replays its receipt.
    await page.reload();
    await ready(page);
    const retry = page.getByRole("button", {
      name: copy["retry-saved-request"],
    });
    await retry.focus();
    await page.keyboard.press("Enter");
    const replaying = page.getByRole("button", { name: copy.saving });
    await expect(replaying).toHaveAttribute("aria-busy", "true");
    await expect(replaying).toBeFocused();
    await expect(
      page.getByRole("heading", { name: copy["available-units-saved"] }),
    ).toBeVisible();
    await expect(
      page.getByText(copy["waiting-for-the-saved-version-to-load"]),
    ).toBeVisible();
    const calls = await page.evaluate(() =>
      JSON.parse(sessionStorage.getItem("packing-locked-calls") ?? "[]"),
    );
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual(calls[0]);
    expect(Object.keys(calls[0]).sort()).toEqual([
      "batchId",
      "expectedRevision",
      "packages",
      "requestId",
      "unitIds",
      "warehouseId",
    ]);
    expect(calls[0]).toMatchObject({
      batchId: "fixture-packing-locked",
      expectedRevision: 1,
      unitIds: ["D"],
      packages: [
        {
          quantity: 25,
          lengthMm: 1100,
          widthMm: 1000,
          heightMm: 1000,
          dimensionsChecked: true,
        },
      ],
    });

    // The live revision arrives: current replacement labels, then continue.
    await page.evaluate(() =>
      window.dispatchEvent(new Event("packing-fixture-sync")),
    );
    await expect(page.getByRole("link", { name: "P-N20" })).toBeVisible();
    await page
      .getByRole("link", { name: copy["batch-labels-print-all"] })
      .click();
    await expect(
      page.getByRole("heading", { name: copy["batch-labels"] }),
    ).toBeVisible();
    const labels = page.getByRole("list", { name: copy["batch-labels"] });
    await expect(labels.getByRole("listitem")).toHaveCount(4);
    await expect(labels.getByRole("img", { name: "P-N20" })).toBeVisible();
    await expect(labels.getByRole("img", { name: "P-D" })).toHaveCount(0);
    await page
      .getByRole("button", { name: copy["batch-labels-thermal"] })
      .click();
    await expect(labels).toHaveAttribute("data-label-sheet", "thermal");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.emulateMedia({ media: "print" });
    const printRows = page.locator("body > [data-label-print] li");
    await expect(printRows).toHaveCount(4);
    const printed = await printRows.first().boundingBox();
    expect(printed?.width).toBeCloseTo((100 * 96) / 25.4, 0);
    expect(printed?.height).toBeCloseTo((50 * 96) / 25.4, 0);
    await page.emulateMedia({ media: "screen" });
    await nativeBack(page);
    expect(path(page)).toBe(url);
    const proceed = page.getByRole("button", {
      name: copy["continue-with-the-saved-batch"],
    });
    await proceed.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText(copy["latest-batch-loaded"])).toBeFocused();
    // B's edit is still unsaved and still locked; nothing else is pending.
    await expect(item(/\(P-B\):.*1\.3 ×/)).toBeVisible();
    await expect(item(/\(P-D\)/)).toHaveCount(0);
    expect(path(page)).toBe(url);
  });
}
