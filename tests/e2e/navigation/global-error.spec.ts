import { expect, test } from "@playwright/test";

for (const locale of ["en", "th"] as const) {
  test(`${locale} root error announces each language and retry recovers the route`, async ({
    context,
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await context.addCookies([
      {
        name: "navigation-fixture-crash-root",
        value: "true",
        url: baseURL!,
      },
    ]);
    await page.goto(`/fixture-global-error/${locale}`);
    const fallback = page.getByRole("alert", { name: /Unexpected error/ });
    await expect(fallback.locator("h1 [lang=th]")).toHaveText(
      "เกิดข้อผิดพลาดที่ไม่คาดคิด",
    );
    await expect(fallback.locator("h1 [lang=en]")).toHaveText(
      "Unexpected error",
    );
    const retry = fallback.getByRole("button", { name: /Try again/ });
    await expect(fallback.getByRole("button")).toHaveCount(1);
    await expect(retry.locator("[lang=th]")).toHaveText("ลองใหม่");
    await expect(retry.locator("[lang=en]")).toHaveText("Try again");
    await page.locator("html").evaluate((root) => {
      root.style.fontSize = "200%";
    });
    expect(
      await page.evaluate(() => document.body.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await context.clearCookies({ name: "navigation-fixture-crash-root" });
    await retry.focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("heading", { name: "Recovered" }),
    ).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(
      `/fixture-global-error/${locale}`,
    );
  });
}
