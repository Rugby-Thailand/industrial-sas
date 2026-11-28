import { expect, test } from "@playwright/test";

test("repeated desktop route failure retains keyboard focus and safe recovery", async ({
  page,
}) => {
  const path = "/th/master-data/storage-layouts/fixture-failure";
  const hub = "/th/master-data/storage-layouts";
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        async writeText(value: string) {
          document.documentElement.dataset.fixtureCopied = value;
        },
      },
    });
  });
  await page.goto(`${path}?query=Private-Lot-Synthetic#draft`);
  await expect(page.getByTestId("navigation-ready")).toHaveAttribute(
    "data-ready",
    "true",
  );
  const failure = page.getByTestId("route-error");
  const retry = failure.getByTestId("route-error-retry");
  const nextFailure = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().headers().rsc === "1",
  );
  await retry.focus();
  await page.keyboard.press("Enter");
  await nextFailure;
  await expect(retry).toBeEnabled();
  await expect(retry).toBeFocused();
  await expect(failure).not.toContainText("private value");
  await failure.getByTestId("route-error-reference-copy").focus();
  await page.keyboard.press("Enter");
  const root = page.locator("html");
  await expect(root).toHaveAttribute(
    "data-fixture-copied",
    /\/master-data\/storage-layouts\/\[id\]/,
  );
  const copy = await root.getAttribute("data-fixture-copied");
  expect(copy).not.toMatch(
    /Private-Lot-Synthetic|fixture-failure|#draft|private value/,
  );
  const recovery = failure.getByTestId("route-error-recovery");
  await expect(recovery).toHaveAttribute("href", hub);
  await recovery.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`${hub}$`));
  await expect(page.getByTestId("route-error")).toHaveCount(0);
});
