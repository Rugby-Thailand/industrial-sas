import { expect, test, type Page } from "@playwright/test";

async function ready(page: Page) {
  await expect(page.getByTestId("navigation-ready")).toHaveAttribute(
    "data-ready",
    "true",
  );
  const open = page.getByRole("button", { name: "Open batch" });
  if (await open.isVisible()) await open.click();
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

test("an already open second tab sees the pending request appear and clear without reloading", async ({
  context,
}) => {
  const tabA = await context.newPage();
  const tabB = await context.newPage();
  for (const tab of [tabA, tabB]) {
    await tab.goto("/en/finished-goods/batch-measure");
    await ready(tab);
    await tab
      .getByRole("dialog", { name: "Batch details" })
      .getByRole("button", { name: "Same-size dimensions" })
      .click();
  }
  // Background tabs throttle timers; interact only with the frontmost tab.
  await tabA.bringToFront();
  const a = tabA.getByRole("dialog", { name: "Batch details" });
  const b = tabB.getByRole("dialog", { name: "Batch details" });
  await a.getByRole("button", { name: "Select all 3 units" }).click();
  await a.getByLabel(/^Length \(m\)/).fill("1.2");
  await a.getByLabel(/^Width \(m\)/).fill("1");
  await a.getByLabel(/^Height \(m\)/).fill("0.9");
  await a.getByRole("checkbox", { name: /All selected units/ }).check();
  await a.getByRole("button", { name: "Review dimensions" }).click();
  await tabA.evaluate(() =>
    sessionStorage.setItem("fixture-batch-measure-lose-next", "1"),
  );
  await a.getByRole("button", { name: "Apply to 3 units" }).click();
  await expect(
    a.getByRole("button", { name: "Retry confirmed request" }),
  ).toBeVisible();
  await tabB.bringToFront();
  const pendingB = b.getByRole("region", {
    name: "A confirmed request may already be saved",
  });
  await expect(pendingB).toBeVisible();
  await expect(
    b.getByRole("button", { name: "Review dimensions" }),
  ).toHaveCount(0);
  // Tab A's tab-local synthetic backend replays its own receipt.
  await tabA.bringToFront();
  await a.getByRole("button", { name: "Retry confirmed request" }).click();
  await expect(a.getByText("Dimensions applied to 3 units")).toBeVisible();
  await tabB.bringToFront();
  await expect(pendingB).toHaveCount(0);
});

test("a lost same-size response retried in place completes without reloading and Back leaves the dialog", async ({
  page,
}) => {
  await page.goto("/en/finished-goods/batch-measure");
  await ready(page);
  // A document reload would drop this in-memory marker.
  await page.evaluate(() => {
    (window as unknown as { sameDocument?: boolean }).sameDocument = true;
  });
  const dialog = page.getByRole("dialog", { name: "Batch details" });
  await dialog.getByRole("button", { name: "Same-size dimensions" }).click();
  await dialog.getByRole("button", { name: "Select all 3 units" }).click();
  await dialog.getByLabel(/^Length \(m\)/).fill("1.2");
  await dialog.getByLabel(/^Width \(m\)/).fill("1");
  await dialog.getByLabel(/^Height \(m\)/).fill("0.9");
  await dialog.getByRole("checkbox", { name: /All selected units/ }).check();
  await dialog.getByRole("button", { name: "Review dimensions" }).click();
  await page.evaluate(() =>
    sessionStorage.setItem("fixture-batch-measure-lose-next", "1"),
  );
  await dialog.getByRole("button", { name: "Apply to 3 units" }).click();
  await dialog.getByRole("button", { name: "Retry confirmed request" }).click();
  await expect(dialog.getByText("Dimensions applied to 3 units")).toBeVisible();
  await expect(page).not.toHaveURL(/batchMeasureReview=1/);
  const calls = await serverCalls(page);
  expect(calls).toHaveLength(2);
  expect(calls[1]).toEqual(calls[0]);
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(
    await page.evaluate(
      () => (window as unknown as { sameDocument?: boolean }).sameDocument,
    ),
  ).toBe(true);
});
