import { expect, test } from "@playwright/test";
import { messagesFor } from "../../../src/i18n/messages";

for (const locale of ["en", "th"] as const) {
  test(`${locale} packing resolves a concurrent edit with keyboard focus and keeps its URL`, async ({
    page,
  }) => {
    const copy = messagesFor(locale).FinishedGoods.copy;
    const url = `/${locale}/finished-goods/batches/fixture-packing?source=queue#draft`;
    await page.goto(url);
    await expect(page.getByTestId("navigation-ready")).toHaveAttribute(
      "data-ready",
      "true",
    );
    const lot = page.getByRole("textbox", {
      name: copy["batch-lot-optional"],
    });
    await lot.fill("LOT-LOCAL");
    await page.evaluate(() =>
      window.dispatchEvent(new Event("packing-fixture-live-revision")),
    );
    const comparison = page.getByRole("region", {
      name: copy["this-batch-changed-in-another-session"],
    });
    const apply = comparison.getByRole("button", {
      name: copy["apply-to-the-latest-version"],
    });
    await expect(apply).toBeDisabled();
    const keep = comparison.getByRole("radio", {
      name: `${copy["keep-mine"]}: LOT-LOCAL`,
    });
    await keep.focus();
    await page.keyboard.press("Space");
    await expect(keep).toBeChecked();
    await apply.focus();
    await page.keyboard.press("Enter");
    await expect(comparison).toHaveCount(0);
    await expect(lot).toHaveValue("LOT-LOCAL");
    await expect(
      page.getByText(
        copy["changes-applied-to-the-latest-version-review-then-save"],
      ),
    ).toBeFocused();
    const location = new URL(page.url());
    expect(location.pathname + location.search + location.hash).toBe(url);
  });
}
