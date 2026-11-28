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

test("desktop spot editor docks opposite the draft beside the visible map; Escape closes it before the next Back", async ({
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
  // FG-D lies in the right half of the floor, so the sheet docks on the
  // left (after its slide-in settles) and leaves the draft uncovered.
  await expect
    .poll(async () => Math.round((await editor.boundingBox())!.x))
    .toBe(0);
  const sheet = (await editor.boundingBox())!;
  expect(sheet.width).toBeLessThanOrEqual(34 * 16 + 1);
  expect(canvas.x + canvas.width).toBeGreaterThan(sheet.x + sheet.width + 100);
  const outline = (await page.locator("[data-draft-zone]").boundingBox())!;
  expect(outline.x).toBeGreaterThanOrEqual(sheet.x + sheet.width);
  expect(outline.x + outline.width).toBeLessThanOrEqual(1024);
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

test("one floor print action in map and table views prints every label in a print-only window", async ({
  page,
  context,
  isMobile,
}) => {
  test.skip(isMobile, "Desktop workspace views.");
  // Record print() instead of opening the browser's dialog, in every page
  // of this context, including the print window.
  await context.addInitScript(() => {
    (window as unknown as { __printed: number }).__printed = 0;
    window.print = () => {
      (window as unknown as { __printed: number }).__printed += 1;
    };
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/en/previous");
  await page.getByRole("link", { name: "Open storage workspace" }).click();
  const print = page.getByRole("button", {
    name: "Print QR labels for floor 1",
    exact: true,
  });
  // Split view needs a wider workspace than this fixture page; it is
  // covered by FloorMap.workspace.test.tsx.
  for (const view of ["Table view", "Map view"]) {
    await page.getByRole("button", { name: view, exact: true }).click();
    await expect(print).toHaveCount(1);
  }
  await print.click();
  const sheet = page.getByRole("dialog", {
    name: "QR labels · Floor 1",
    exact: true,
  });
  const labels = await sheet.locator("[data-label]").count();
  expect(labels).toBeGreaterThan(0);
  const [popup] = await Promise.all([
    page.waitForEvent("popup"),
    sheet.getByRole("button", { name: "Print", exact: true }).click(),
  ]);
  await expect.poll(() => popup.title()).toBe("QR labels · Floor 1");
  await expect(popup.locator("[data-label]")).toHaveCount(labels);
  await expect(popup.locator("[data-label] svg")).toHaveCount(labels);
  await expect(popup.locator("script")).toHaveCount(0);
  // Standalone typography: no app classes or stylesheets, only print CSS.
  await expect(popup.locator("[class]")).toHaveCount(0);
  await expect(popup.locator("link")).toHaveCount(0);
  const printStyle = await popup.evaluate(() => {
    const code = document.querySelector("[data-label-code]")!;
    const sheet = document.querySelector("[data-label-sheet]")!;
    const codeStyle = getComputedStyle(code);
    return {
      sheets: document.styleSheets.length,
      codeDisplay: codeStyle.display,
      codeFont: codeStyle.fontFamily,
      codeWeight: codeStyle.fontWeight,
      sheetDisplay: getComputedStyle(sheet).display,
      bodyFont: getComputedStyle(document.body).fontFamily,
    };
  });
  expect(printStyle.sheets).toBe(1);
  expect(printStyle.codeDisplay).toBe("block");
  expect(printStyle.codeFont).toMatch(/monospace/);
  expect(printStyle.codeWeight).toBe("600");
  expect(printStyle.sheetDisplay).toBe("grid");
  expect(printStyle.bodyFont).toMatch(/sans-serif/);
  expect(
    await popup.evaluate(
      () => (window as unknown as { __printed: number }).__printed,
    ),
  ).toBe(1);
  expect(await popup.evaluate(() => window.opener)).toBeNull();
  await popup.close();
  await expect(sheet).toBeVisible();
});

/** The editor's own live preview: the floor with the draft, inside the sheet. */
async function expectDraftPreviewFollows(
  editor: ReturnType<Page["getByRole"]>,
) {
  const handle = editor.getByRole("button", {
    name: "Drag storage spot",
    exact: true,
  });
  await expect(handle).toBeVisible();
  await expect
    .poll(async () => (await handle.boundingBox())!.y)
    .toBeLessThan((await editor.boundingBox())!.y + 600);
  const before = (await handle.boundingBox())!;
  await editor
    .getByRole("spinbutton", { name: "Width (m)", exact: true })
    .fill("3");
  await expect
    .poll(async () => Math.round((await handle.boundingBox())!.width))
    .not.toBe(Math.round(before.width));
}

test("phone spot editor keeps the draft's floor context in its own live preview", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone layout: the sheet covers the map.");
  const editor = await openSpot(page);
  await expectDraftPreviewFollows(editor);
  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
  await page
    .getByRole("button", { name: "Discard changes", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("table view spot editor keeps the draft's floor context in its own live preview", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Desktop table view.");
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/en/previous");
  await page.getByRole("link", { name: "Open storage workspace" }).click();
  await page.getByRole("button", { name: "Table view", exact: true }).click();
  await expect(
    page.getByRole("group", { name: "Interactive floor map" }),
  ).toBeHidden();
  await page.getByRole("button", { name: /FG-D/ }).first().click();
  await page
    .getByRole("button", { name: "Edit FG-D · Empty", exact: true })
    .first()
    .click();
  const editor = page.getByRole("dialog", {
    name: "Edit storage spot",
    exact: true,
  });
  await expect(editor).toBeVisible();
  await expectDraftPreviewFollows(editor);
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: "Discard changes", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/panel=list/);
});

test("the production location inspector opens a spot QR on demand, and Back closes only that dialog", async ({
  page,
}) => {
  await page.goto("/en/previous");
  await page.getByRole("link", { name: "Open storage workspace" }).click();
  await page
    .getByRole("button", { name: "Select location FG-D · Empty", exact: true })
    .click();
  const labels = page.getByText(/^QR labels \(\d+\)$/).first();
  await labels.click();
  // The inspector (a foreground of its own on phones) is the Back target.
  const inspectorUrl = page.url();
  const qrAction = page.getByRole("button", { name: /^Show QR for / }).first();
  await expect(qrAction).toBeVisible();
  // No QR is mounted in the inspector until it is opened.
  await expect(
    page.locator('svg[role="img"][aria-label^="QR code for"]'),
  ).toHaveCount(0);
  await qrAction.click();
  const qr = page
    .getByRole("dialog")
    .getByRole("img", { name: /^QR code for / });
  await expect(qr).toBeVisible();
  await expect.poll(() => page.url()).not.toBe(inspectorUrl);
  await page.goBack();
  await expect(qr).toHaveCount(0);
  await expect.poll(() => page.url()).toBe(inspectorUrl);
  await expect(qrAction).toBeVisible();
});
