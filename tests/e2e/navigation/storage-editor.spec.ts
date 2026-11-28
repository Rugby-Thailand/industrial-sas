import { expect, test, type Page } from "@playwright/test";

async function openSpot(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/en/previous");
  await page.getByRole("link", { name: "Open storage workspace" }).click();
  await page
    .getByRole("button", { name: "Select location FG-D · Empty", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Location details", exact: true })
    .getByRole("button", { name: "Edit FG-D · Empty", exact: true })
    .click();
  const editor = page.getByRole("dialog", {
    name: "Edit storage spot",
    exact: true,
  });
  await expect(editor).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  // Overflow must not make mobile Chromium scale the synthetic document and
  // translate a physical tap into a different element's coordinates.
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(390);
  return editor;
}

async function expectClosedAndBack(page: Page) {
  await expect(page).toHaveURL(
    /\/en\/storage\?floor=1&view=storage&kept=yes#map$/,
  );
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: "Select location FG-D · Empty",
      exact: true,
    }),
  ).toHaveAttribute("aria-pressed", "true");
  // A fresh document must not replay the dismissed editZone command.
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Storage editor fixture", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Native traversal bypasses Playwright's interaction auto-waiting. The
  // heading above is SSR content; wait for the fresh shell's history listeners.
  await expect(page.getByTestId("navigation-ready")).toHaveAttribute(
    "data-ready",
    "true",
  );
  await page.goBack();
  await expect(page).toHaveURL(/\/en\/previous$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("mobile spot Close stays closed after native history cleanup, refresh and the next Back", async ({
  page,
}) => {
  const editor = await openSpot(page);
  await editor
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  await expectClosedAndBack(page);
});

test("mobile spot Cancel retains a dirty draft on Keep and consumes it on Discard before the next Back", async ({
  page,
}) => {
  const editor = await openSpot(page);
  await editor
    .getByRole("textbox", { name: "Name", exact: true })
    .fill("Unsaved spot");
  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Keep editing", exact: true }).click();
  await expect(
    editor.getByRole("textbox", { name: "Name", exact: true }),
  ).toHaveValue("Unsaved spot");
  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
  await page
    .getByRole("button", { name: "Discard changes", exact: true })
    .click();
  await expectClosedAndBack(page);
});

test("desktop spot editor docks beside the visible map; Escape closes it before the next Back", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Desktop layout: the editor docks beside the map.");
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/en/previous");
  await page.getByRole("link", { name: "Open storage workspace" }).click();
  const map = page.getByRole("group", { name: "Interactive floor map" });
  await expect(map).toBeVisible();
  // Measured before the modal sheet hides the page from assistive tech.
  const canvas = (await map.boundingBox())!;
  await page
    .getByRole("button", { name: "Select location FG-D · Empty", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Edit FG-D · Empty", exact: true })
    .first()
    .click();
  const editor = page.getByRole("dialog", {
    name: "Edit storage spot",
    exact: true,
  });
  await expect(editor).toBeVisible();
  // Wait for the slide-in to settle, then: docked right, map partly uncovered.
  await expect
    .poll(async () => {
      const box = (await editor.boundingBox())!;
      return Math.round(box.x + box.width);
    })
    .toBe(1024);
  const sheet = (await editor.boundingBox())!;
  expect(sheet.width).toBeLessThanOrEqual(34 * 16 + 1);
  expect(sheet.x).toBeGreaterThan(canvas.x + 100);
  await expect(
    editor.getByRole("textbox", { name: "Name", exact: true }),
  ).toBeVisible();
  // The draft footprint is outlined on the real floor map beside the sheet,
  // and follows the editor's fields.
  const draft = page.locator("[data-draft-zone]");
  await expect(draft).toHaveCount(1);
  const before = await draft.getAttribute("points");
  await editor
    .getByRole("spinbutton", { name: "Width (m)", exact: true })
    .fill("4");
  await expect.poll(() => draft.getAttribute("points")).not.toBe(before);
  // A light, unblurred scrim keeps that floor context legible; still modal.
  const scrim = await page
    .locator('[data-slot="sheet-overlay"]')
    .evaluate((element) => {
      const style = getComputedStyle(element);
      return { background: style.backgroundColor, blur: style.backdropFilter };
    });
  expect(scrim.background).toMatch(/0\.15\)$/);
  expect(["none", ""]).toContain(scrim.blur);
  await page.keyboard.press("Escape");
  // The width change made the draft dirty: Escape asks before discarding.
  await page
    .getByRole("button", { name: "Discard changes", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(draft).toHaveCount(0);
  await expect(page).toHaveURL(
    /\/en\/storage\?floor=1&view=storage&kept=yes#map$/,
  );
  await page.goBack();
  await expect(page).toHaveURL(/\/en\/previous$/);
});

test("the map toolbar prints floor QR labels from the production workspace, and Back closes the sheet first", async ({
  page,
}) => {
  await page.goto("/en/previous");
  await page.getByRole("link", { name: "Open storage workspace" }).click();
  const toolbar = page.locator("[data-workspace-toolbar]");
  await toolbar
    .getByRole("button", { name: "Print QR labels for floor 1", exact: true })
    .click();
  const sheet = page.getByRole("dialog", {
    name: "QR labels · Floor 1",
    exact: true,
  });
  await expect(sheet).toBeVisible();
  await expect(
    sheet.getByTestId("floor-label-sheet").locator("figure"),
  ).not.toHaveCount(0);
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(
    /\/en\/storage\?floor=1&view=storage&kept=yes#map$/,
  );
  await expect(page.getByTestId("navigation-ready")).toHaveAttribute(
    "data-ready",
    "true",
  );
  await page.goBack();
  await expect(page).toHaveURL(/\/en\/previous$/);
});
