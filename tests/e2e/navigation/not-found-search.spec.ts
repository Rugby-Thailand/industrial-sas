import { expect, test, type Page } from "@playwright/test";

const ready = (page: Page) =>
  expect(page.getByTestId("navigation-ready")).toHaveAttribute(
    "data-ready",
    "true",
  );
const address = (page: Page) => {
  const url = new URL(page.url());
  return url.pathname + url.search + url.hash;
};

async function searchThenBack(page: Page, locale: "en" | "th", label: string) {
  const origin = `/${locale}/previous`;
  const unknown = `/${locale}/fixture-unknown/no-such/page?from=mail#top`;
  await page.goto(origin);
  await ready(page);
  await page.goto(unknown);
  await ready(page);

  const trigger = page.getByRole("button", { name: label, exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const input = dialog.getByRole("combobox");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  // The overlay lives on the same unknown path, keeping its query and hash.
  expect(new URL(page.url()).pathname).toBe(
    `/${locale}/fixture-unknown/no-such/page`,
  );
  expect(new URL(page.url()).searchParams.get("from")).toBe("mail");
  expect(new URL(page.url()).hash).toBe("#top");
  const body = await page.locator("body").innerText();
  expect(body).not.toContain("no-such");

  await page.goBack();
  await expect(dialog).toHaveCount(0);
  expect(address(page)).toBe(unknown);
  await expect(trigger).toBeFocused();

  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${origin}$`));
}

test("a signed-in en reader searches from an unknown address and Back dismisses search before leaving", async ({
  page,
}) => {
  await searchThenBack(page, "en", "Search pages");
});

test("a signed-in th reader searches from an unknown address and Back dismisses search before leaving", async ({
  page,
}) => {
  await searchThenBack(page, "th", "ค้นหาเมนู");
});

test("reloading a 404 with search open retires its Back entry", async ({
  page,
}) => {
  const origin = "/th/previous";
  const unknown = "/th/fixture-unknown/no-such/page?from=mail#top";
  await page.goto(origin);
  await ready(page);
  await page.goto(unknown);
  await ready(page);
  await page.getByTestId("not-found-search").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(address(page)).not.toBe(unknown);

  await page.reload();
  await ready(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => address(page)).toBe(unknown);
  await page.goBack();
  await expect.poll(() => address(page)).toBe(origin);
});

for (const [locale, width] of [
  ["en", 1280],
  ["th", 320],
] as const) {
  test(`Forward after a reload does not restore an invisible search step (${locale}, ${width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 720 });
    const origin = `/${locale}/previous`;
    const unknown = `/${locale}/fixture-unknown/no-such/page?from=mail#top`;
    await page.goto(origin);
    await ready(page);
    await page.goto(unknown);
    await ready(page);
    await page.getByTestId("not-found-search").click();
    await expect(page.getByRole("dialog")).toBeVisible();

    await page.reload();
    await ready(page);
    await expect.poll(() => address(page)).toBe(unknown);
    // The earlier document's search entry is now ahead of this one.
    await page.goForward();
    await expect.poll(() => address(page)).toBe(unknown);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.goBack();
    await expect.poll(() => address(page)).toBe(origin);
  });
}

for (const [locale, width] of [
  ["en", 390],
  ["th", 1280],
] as const) {
  test(`a copied search URL opens closed and Search still takes its own Back step (${locale}, ${width}px)`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width, height: 720 });
    const unknown = `/${locale}/fixture-unknown/no-such/page?from=mail#top`;
    await page.goto(unknown);
    await ready(page);
    await page.getByTestId("not-found-search").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    const copied = page.url();
    expect(copied).toContain("overlay");

    const fresh = await context.newPage();
    await fresh.setViewportSize({ width, height: 720 });
    await fresh.goto(`/${locale}/previous`);
    await ready(fresh);
    await fresh.goto(copied);
    await ready(fresh);
    await expect(fresh.getByRole("dialog")).toHaveCount(0);
    await expect.poll(() => address(fresh)).toBe(unknown);

    await fresh.getByTestId("not-found-search").click();
    await expect(fresh.getByRole("dialog")).toBeVisible();
    await fresh.goBack();
    await expect(fresh.getByRole("dialog")).toHaveCount(0);
    await expect.poll(() => address(fresh)).toBe(unknown);
    await fresh.goBack();
    await expect(fresh).toHaveURL(new RegExp(`/${locale}/previous$`));
  });
}

test("a permitted search result opens after the dialog consumes its entry", async ({
  page,
}) => {
  const unknown = "/en/fixture-unknown/missing#top";
  await page.goto(unknown);
  await ready(page);
  await page.getByRole("button", { name: "Search pages", exact: true }).click();
  const input = page.getByRole("dialog").getByRole("combobox");
  await input.fill("อาคาร");
  const option = page.getByRole("option").first();
  await expect(option).toBeVisible();
  await input.press("Enter");
  await expect(page).not.toHaveURL(/fixture-unknown/);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${unknown}$`));
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("an unconfigured app keeps only the public ways out at 320px", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/th/fixture-unknown-public/no-such");
  await ready(page);
  await expect(page.getByTestId("not-found-action")).toBeVisible();
  await expect(page.getByTestId("not-found-search")).toHaveCount(0);
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("the signed-in recovery row fits 320px in Thai", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/th/fixture-unknown/no-such");
  await ready(page);
  const search = page.getByTestId("not-found-search");
  await expect(search).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await search.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath("not-found-search-th-320.png"),
  });
});

for (const [locale, label] of [
  ["en", "Search pages"],
  ["th", "ค้นหาเมนู"],
] as const) {
  test(`losing the active organization closes ${locale} search through its own entry`, async ({
    page,
  }) => {
    const origin = `/${locale}/previous`;
    const unknown = `/${locale}/fixture-unknown/no-such/page?from=mail#top`;
    await page.goto(origin);
    await ready(page);
    await page.goto(unknown);
    await ready(page);
    await page.getByRole("button", { name: label, exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();

    await page.evaluate(() =>
      window.dispatchEvent(new Event("fixture:organization-lost")),
    );
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect.poll(() => address(page)).toBe(unknown);
    await expect(page.getByTestId("not-found-search")).toHaveCount(0);
    await expect(page.getByTestId("not-found-action")).toBeVisible();
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${origin}$`));
  });
}
