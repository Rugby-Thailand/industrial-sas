import { expect, test } from "@playwright/test";

test("full language labels reflow at doubled text and the draft guard preserves the origin", async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize({ width: isMobile ? 320 : 1440, height: 800 });
  const origin = "/en/master-data/customers/new?origin=language#form";
  const translated = origin.replace("/en/", "/th/");
  await page.goto(origin);
  await expect(page.getByTestId("navigation-ready")).toHaveAttribute(
    "data-ready",
    "true",
  );
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  await expect(page.locator("main h1")).toHaveCount(1);
  const switcher = page.getByTestId("locale-select");
  await expect(switcher.locator("[lang=th]")).toHaveText("ไทย");
  await expect
    .poll(() =>
      switcher.evaluate((button) => {
        const { left, right } = button.getBoundingClientRect();
        return (
          left >= 0 &&
          right <= window.innerWidth &&
          button.scrollWidth <= button.clientWidth + 1
        );
      }),
    )
    .toBe(true);

  const name = page.getByRole("textbox", { name: "Customer name" });
  await name.fill("Synthetic locale draft");
  await switcher.click();
  await expect(
    page.getByRole("dialog", { name: "Discard changes?" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(name).toHaveValue("Synthetic locale draft");
  await expect(page).toHaveURL(origin);
  await switcher.click();
  await page
    .getByRole("button", { name: "Discard changes", exact: true })
    .click();
  await expect(page).toHaveURL(translated);
  await expect(switcher.locator("[lang=en]")).toHaveText("English");
  await expect(page.locator("main h1")).toHaveCount(1);
});
