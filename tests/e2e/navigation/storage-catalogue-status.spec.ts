import { expect, test, type Page } from "@playwright/test";

const activation = "**/fixture-save?write=activate-building";

/** The building row: one table row at every width, restyled below lg (UX-159). */
const buildingRow = (page: Page) =>
  page.getByRole("row", { name: /Storage editor fixture/ });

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
  const row = buildingRow(page);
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
    // Focus returns to the stable trigger, never to the document body.
    await expect(actions).toBeFocused();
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
    await expect(actions).toBeFocused();
    expect(requests).toEqual([
      expect.objectContaining({ buildingId: "fixture-building" }),
    ]);
  } finally {
    release();
  }
});

const ORIGIN = "/en/previous?from=catalogue#origin";
const here = (page: Page) => {
  const url = new URL(page.url());
  return url.pathname + url.search + url.hash;
};

/** A real origin document, then the catalogue, with the trigger keyboard-focused. */
async function focusActions(page: Page) {
  await page.goto(ORIGIN);
  await page.goto("/en/storage-catalogue");
  const row = buildingRow(page);
  const actions = row.getByRole("button", {
    name: "Building actions: FIXTURE",
  });
  await expect(actions).toBeEnabled();
  await expect(page.getByText("Checking status…")).toHaveCount(0);
  await actions.focus();
  return { row, actions };
}

test("native Back closes the keyboard-opened building menu, then the next Back restores the origin", async ({
  page,
}) => {
  const { actions } = await focusActions(page);
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu");
  await expect(
    menu.getByRole("menuitem", { name: "Activate building" }),
  ).toBeFocused();
  await expect.poll(() => page.url()).toMatch(/overlay/);
  await page.goBack();
  await expect(menu).toHaveCount(0);
  await expect.poll(() => here(page)).toBe("/en/storage-catalogue");
  await expect(actions).toBeVisible();
  await page.goBack();
  await expect.poll(() => here(page)).toBe(ORIGIN);
});

test("keyboard Activate hands off to the confirmation; Cancel returns focus and the next Back restores the origin", async ({
  page,
}) => {
  const requests: unknown[] = [];
  await page.route(activation, async (route) => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, body: "{}" });
  });
  const { actions } = await focusActions(page);
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("menuitem", { name: "Activate building" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  const confirmation = page.getByRole("dialog", {
    name: "Activate FIXTURE?",
  });
  await expect(
    confirmation.getByRole("button", { name: "Cancel" }),
  ).toBeFocused();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(confirmation).toHaveCount(0);
  await expect(actions).toBeFocused();
  await expect.poll(() => here(page)).toBe("/en/storage-catalogue");
  await page.goBack();
  await expect.poll(() => here(page)).toBe(ORIGIN);
  expect(requests).toHaveLength(0);
});

test("native Back dismisses the handed-off confirmation, returns focus, and the next Back restores the origin", async ({
  page,
}) => {
  const { actions } = await focusActions(page);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  const confirmation = page.getByRole("dialog", {
    name: "Activate FIXTURE?",
  });
  await expect(confirmation).toBeVisible();
  await page.goBack();
  await expect(confirmation).toHaveCount(0);
  await expect(actions).toBeFocused();
  await expect.poll(() => here(page)).toBe("/en/storage-catalogue");
  await page.goBack();
  await expect.poll(() => here(page)).toBe(ORIGIN);
});

test("the menu's Review link consumes the menu entry before routing, so Back returns to the closed catalogue", async ({
  page,
}) => {
  const { actions } = await focusActions(page);
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  const review = page.getByRole("menuitem", { name: "Review and activate" });
  await expect(review).toBeFocused();
  await page.keyboard.press("Enter");
  await expect
    .poll(() => here(page))
    .toBe("/en/master-data/storage-layouts/fixture-building/review");
  await page.goBack();
  await expect.poll(() => here(page)).toBe("/en/storage-catalogue");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(actions).toBeVisible();
  await page.goBack();
  await expect.poll(() => here(page)).toBe(ORIGIN);
});

test("keyboard Confirm keeps focus inside the confirmation while pending; native Back waits for the result", async ({
  page,
}) => {
  const { requests, release } = await holdActivation(page, "fulfil");
  try {
    const { actions } = await focusActions(page);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    const confirmation = page.getByRole("dialog", {
      name: "Activate FIXTURE?",
    });
    await expect(
      confirmation.getByRole("button", { name: "Cancel" }),
    ).toBeFocused();
    // WebKit on macOS does not Tab to buttons by default; focus directly.
    const confirm = confirmation.getByRole("button", {
      name: "Activate building",
    });
    await confirm.focus();
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Enter");
    const pending = confirmation.getByRole("button", {
      name: "Saving status…",
    });
    await expect(pending).toBeFocused();
    await expect.poll(() => requests.length).toBe(1);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    // Focus never leaves the dialog for the document body.
    expect(
      await page.evaluate(() =>
        Boolean(document.activeElement?.closest('[role="dialog"]')),
      ),
    ).toBe(true);
    await page.evaluate(() => window.history.back());
    await expect(confirmation).toBeVisible();
    // The blocked Back restores the confirmation's own entry (history.forward).
    await expect.poll(() => page.url()).toMatch(/overlay/);
    expect(requests).toHaveLength(1);
    release();
    await expect(confirmation).toHaveCount(0);
    await expect(actions).toBeFocused();
    await expect.poll(() => here(page)).toBe("/en/storage-catalogue");
    await page.goBack();
    await expect.poll(() => here(page)).toBe(ORIGIN);
  } finally {
    release();
  }
});

/** Opens the confirmation at 1280px (optionally sends the write), then resizes to 900px. */
async function resizeConfirmation(
  page: Page,
  isMobile: boolean,
  pending: boolean,
) {
  test.skip(isMobile, "Resizes a desktop viewport.");
  const { requests, release } = await holdActivation(page, "fulfil");
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(ORIGIN);
    await page.goto("/en/storage-catalogue");
    const actions = buildingRow(page).getByRole("button", {
      name: "Building actions: FIXTURE",
    });
    await expect(actions).toBeEnabled();
    await expect(page.getByText("Checking status…")).toHaveCount(0);
    await actions.click();
    await page.getByRole("menuitem", { name: "Activate building" }).click();
    const confirmation = page.getByRole("dialog", {
      name: "Activate FIXTURE?",
    });
    await expect(confirmation).toBeVisible();
    if (pending) {
      await confirmation
        .getByRole("button", { name: "Activate building" })
        .click();
      await expect.poll(() => requests.length).toBe(1);
    }
    const entry = page.url();
    expect(entry).toMatch(/overlay/);
    await page.setViewportSize({ width: 900, height: 800 });
    // The same confirmation and history entry survive the breakpoint.
    await expect(confirmation).toBeVisible();
    expect(page.url()).toBe(entry);
    if (pending) {
      await expect(
        confirmation.getByRole("button", { name: "Saving status…" }),
      ).toBeVisible();
      release();
    } else {
      await confirmation.getByRole("button", { name: "Cancel" }).click();
    }
    await expect(confirmation).toHaveCount(0);
    await expect(actions).toBeFocused();
    await expect.poll(() => here(page)).toBe("/en/storage-catalogue");
    await page.goBack();
    await expect.poll(() => here(page)).toBe(ORIGIN);
    expect(requests).toHaveLength(pending ? 1 : 0);
  } finally {
    release();
  }
}

test("a pending activation confirmation survives resizing across the 1024px edge", async ({
  page,
  isMobile,
}) => {
  await resizeConfirmation(page, isMobile, true);
});

test("a clean activation confirmation survives resizing across the 1024px edge", async ({
  page,
  isMobile,
}) => {
  await resizeConfirmation(page, isMobile, false);
});
