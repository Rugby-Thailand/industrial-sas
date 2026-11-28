import { expect, test, type Page } from "@playwright/test";

const activation = "**/fixture-save?write=activate-building";

/** Holds the activation request until the test releases it. */
async function holdActivation(page: Page, outcome: "abort" | "fulfil") {
  const requests: unknown[] = [];
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(activation, async (route) => {
    requests.push(route.request().postDataJSON());
    await held;
    if (outcome === "abort") await route.abort("failed");
    else await route.fulfill({ status: 200, body: "{}" });
  });
  return { requests, release };
}

/** Opens the row's overflow menu and confirms the selected Activate item. */
async function startActivation(page: Page) {
  await page.goto("/en/storage-catalogue");
  await expect(page.getByRole("switch")).toHaveCount(0);
  const row = page.getByRole("article", { name: "Storage editor fixture" });
  // Status is a read-only badge in the row; the filter's "Draft" option is outside it.
  await expect(row.getByText("Draft", { exact: true })).toBeVisible();
  const actions = row.getByRole("button", {
    name: "Building actions: FIXTURE",
  });
  await expect(actions).toBeEnabled();
  await expect(page.getByText("Checking status…")).toHaveCount(0);
  await actions.click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Activate building",
    "Review and activate",
  ]);
  await menu.getByRole("menuitem", { name: "Activate building" }).click();
  await expect(menu).toHaveCount(0);

  const confirmation = page.getByRole("dialog", {
    name: "Activate FIXTURE?",
  });
  await confirmation.getByRole("button", { name: "Activate building" }).click();
  const pending = confirmation.getByRole("button", {
    name: "Saving status…",
  });
  await expect(pending).toBeDisabled();
  return { row, actions, confirmation, pending };
}

/** A second click on the pending button and the row trigger must not start another write. */
async function assertExclusive(
  page: Page,
  pending: ReturnType<Page["getByRole"]>,
  requests: unknown[],
) {
  await expect.poll(() => requests.length).toBe(1);
  const bounds = await pending.boundingBox();
  expect(bounds).not.toBeNull();
  if (bounds) {
    await page.mouse.click(
      bounds.x + bounds.width / 2,
      bounds.y + bounds.height / 2,
    );
  }
  await expect(page.getByRole("menu")).toHaveCount(0);
  expect(requests).toHaveLength(1);
}

test("catalogue announces a rejected activation and blocks a duplicate click during the write", async ({
  page,
}) => {
  const { requests, release } = await holdActivation(page, "abort");
  try {
    const { row, actions, confirmation, pending } = await startActivation(page);
    await assertExclusive(page, pending, requests);
    release();

    await expect(confirmation).toHaveCount(0);
    await expect(
      page.getByRole("alert").filter({ hasText: "Check your connection" }),
    ).toHaveCount(1);
    await expect(actions).toBeEnabled();
    await expect(row.getByText("Draft", { exact: true })).toBeVisible();
    await row
      .getByRole("button", { name: "Status change failed: FIXTURE" })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Status change failed: FIXTURE" }),
    ).toContainText("Check your connection");
    expect(requests).toHaveLength(1);
  } finally {
    release();
  }
});

test("catalogue completes an accepted activation once and re-enables the row actions", async ({
  page,
}) => {
  const { requests, release } = await holdActivation(page, "fulfil");
  try {
    const { row, actions, confirmation, pending } = await startActivation(page);
    await assertExclusive(page, pending, requests);
    release();

    await expect(confirmation).toHaveCount(0);
    await expect(
      row.getByRole("button", { name: /^Status change failed/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("alert").filter({ hasText: "Check your connection" }),
    ).toHaveCount(0);
    await expect(page.getByText("Saving status…")).toHaveCount(0);
    await expect(actions).toBeEnabled();
    expect(requests).toEqual([
      expect.objectContaining({ buildingId: "fixture-building" }),
    ]);
  } finally {
    release();
  }
});
