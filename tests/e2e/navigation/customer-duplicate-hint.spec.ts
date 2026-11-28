import { expect, test } from "@playwright/test";
import { messagesFor } from "../../../src/i18n/messages";

for (const locale of ["en", "th"] as const) {
  test(`${locale} customer duplicate suggestions stay under the name and allow saving`, async ({
    page,
    isMobile,
  }) => {
    if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
    const copy = messagesFor(locale).Customers;
    await page.clock.install();
    await page.goto(`/${locale}/master-data/customers/new`);
    await expect(page.getByTestId("navigation-ready")).toHaveAttribute(
      "data-ready",
      "true",
    );
    const name = page.getByRole("textbox", { name: copy.name });
    const code = page.getByRole("textbox", { name: copy.codeLabel });
    const hint = page.getByTestId("customer-similar");
    await expect(name).toBeEditable();
    await page.clock.pauseAt(new Date(Date.now() + 1_000));
    await name.fill("บริษัท Acme");
    await page.clock.runFor(249);
    await expect(hint).toHaveCount(0);
    await page.clock.runFor(151);
    await expect(hint).toBeVisible();
    const choices = hint.getByRole("button", { name: copy.useThisCustomer });
    await expect(choices).toHaveCount(3);
    await expect(choices.first()).toHaveAccessibleDescription(/C-0001/);
    if (isMobile)
      expect(
        (await choices.first().boundingBox())?.height,
      ).toBeGreaterThanOrEqual(44);
    const [nameBox, codeBox, hintBox] = await Promise.all([
      name.boundingBox(),
      code.boundingBox(),
      hint.boundingBox(),
    ]);
    expect(hintBox!.y).toBeGreaterThan(nameBox!.y + nameBox!.height);
    if (codeBox!.y > nameBox!.y)
      expect(codeBox!.y).toBeGreaterThan(hintBox!.y + hintBox!.height);
    else expect(hintBox!.x + hintBox!.width).toBeLessThan(codeBox!.x);
    expect(await hint.evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(
      hintBox!.width + 1,
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await page.clock.resume();
    const saved = page.waitForRequest(
      (request) =>
        request.method() === "POST" &&
        new URL(request.url()).searchParams.get("write") === "create-customer",
    );
    await page.getByRole("button", { name: copy.save }).click();
    expect((await saved).postDataJSON()).toMatchObject({ name: "บริษัท Acme" });
  });
}
