import { expect, test } from "@playwright/test";
import { messagesFor } from "../../../src/i18n/messages";

for (const locale of ["en", "th"] as const) {
  test(`${locale} customer field refusal opens, marks and reveals its input above the actions at 320px and 200% text`, async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "Narrow-width and doubled-text case");
    await page.setViewportSize({ width: 320, height: 640 });
    const copy = messagesFor(locale).Customers;
    await page.goto(`/${locale}/master-data/customers/new`);
    await expect(page.getByTestId("navigation-ready")).toHaveAttribute(
      "data-ready",
      "true",
    );
    await page.addStyleTag({ content: "html { font-size: 200% !important }" });
    const name = page.getByRole("textbox", { name: copy.name });
    await name.fill("บริษัท Acme");
    // The duplicate hint stays silent and non-blocking: saving still writes.
    await expect(page.getByTestId("customer-similar")).toBeVisible();
    await page.route("**/fixture-save?write=create-customer", (route) =>
      route.fulfill({
        json: { refusal: { code: "FIELD_INVALID", field: "contact.email" } },
      }),
    );
    const email = page.getByRole("textbox", { name: copy.email });
    await expect(email).toHaveCount(0);
    await page.getByRole("button", { name: copy.save }).click();

    await expect(email).toBeFocused();
    await expect(email).toHaveAttribute("aria-invalid", "true");
    await expect(email).toHaveAccessibleDescription(copy.fieldErrors.contact);
    await expect(page.getByTestId("customer-save-error")).toHaveCount(0);
    // Fully visible and not underneath the pinned action bar.
    const visible = await email.evaluate((input) => {
      const box = input.getBoundingClientRect();
      const hit = document.elementFromPoint(
        box.left + box.width / 2,
        box.bottom - 2,
      );
      return (
        box.top >= 0 &&
        box.bottom <= window.innerHeight &&
        hit !== null &&
        (hit === input || input.contains(hit))
      );
    });
    expect(visible).toBe(true);
    await expect(name).toHaveValue("บริษัท Acme");

    // The refused draft stays guarded: Back asks and the page stays.
    const url = page.url();
    await page.goBack();
    await expect(
      // The guard's own copy (NavigationGuardProvider), not the catalogue.
      page.getByRole("dialog", {
        name: locale === "th" ? "ละทิ้งการเปลี่ยนแปลง?" : "Discard changes?",
      }),
    ).toBeVisible();
    expect(page.url()).toBe(url);
  });
}
