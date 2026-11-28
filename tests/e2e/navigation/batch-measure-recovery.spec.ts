import { expect, test, type Page } from "@playwright/test";

async function ready(page: Page) {
  await expect(page.getByTestId("navigation-ready")).toHaveAttribute(
    "data-ready",
    "true",
  );
}
const serverCalls = (page: Page) =>
  page.evaluate(
    () =>
      (
        JSON.parse(
          sessionStorage.getItem("fixture-batch-measure-server") ?? "{}",
        ) as { calls?: unknown[] }
      ).calls ?? [],
  );
const storedPins = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage).filter((key) =>
      key.startsWith("fg-batch-measure-pin:"),
    ),
  );

test("a lost same-size response survives a reload and replays only the exact pinned request", async ({
  page,
}) => {
  await page.goto("/en/finished-goods/batch-measure");
  await ready(page);
  const dialog = page.getByRole("dialog", { name: "Batch details" });
  await dialog.getByRole("button", { name: "Same-size dimensions" }).click();
  await dialog.getByRole("button", { name: "Select all 3 units" }).click();
  await dialog.getByLabel(/^Length \(m\)/).fill("1.2");
  await dialog.getByLabel(/^Width \(m\)/).fill("1");
  await dialog.getByLabel(/^Height \(m\)/).fill("0.9");
  await dialog.getByRole("checkbox", { name: /All selected units/ }).check();
  await dialog.getByRole("button", { name: "Review dimensions" }).click();
  await expect(page).toHaveURL(/batchMeasureReview=1/);
  // The synthetic backend applies this write, then drops its response.
  await page.evaluate(() =>
    sessionStorage.setItem("fixture-batch-measure-lose-next", "1"),
  );
  await dialog.getByRole("button", { name: "Apply to 3 units" }).click();
  await expect(
    dialog.getByRole("button", { name: "Retry confirmed request" }),
  ).toBeVisible();
  expect(await storedPins(page)).toHaveLength(1);

  await page.reload();
  await ready(page);
  const reopened = page.getByRole("dialog", { name: "Batch details" });
  await reopened.getByRole("button", { name: "Same-size dimensions" }).click();
  const pending = reopened.getByRole("region", {
    name: "A confirmed request may already be saved",
  });
  await expect(pending).toBeVisible();
  // A stale review URL never reopens the review or sends anything by itself.
  await expect(
    reopened.getByRole("region", { name: "Confirm same-size dimensions" }),
  ).toHaveCount(0);
  expect(await serverCalls(page)).toHaveLength(1);
  await pending
    .getByRole("button", {
      name: "Review confirmed request · P-201, P-202, P-203",
    })
    .click();
  await reopened
    .getByRole("button", { name: "Retry confirmed request" })
    .click();
  await expect(
    reopened.getByText("Dimensions applied to 3 units"),
  ).toBeVisible();
  const calls = await serverCalls(page);
  expect(calls).toHaveLength(2);
  expect(calls[1]).toEqual(calls[0]);
  expect(await storedPins(page)).toEqual([]);
  await expect(page).not.toHaveURL(/batchMeasureReview=1/);
});
