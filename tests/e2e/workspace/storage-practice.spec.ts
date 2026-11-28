import { expect, test } from "../support/fixtures";

/**
 * UX-161: the sandbox harness's named practice scenarios. Every instruction
 * must name a control that works on the synthetic demo floor, and practising
 * must not send any write (the harness has no backend; any non-GET request
 * would be a regression).
 */
test("every practice scenario drives a working map control on demo data without writing", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Desktop map: the phone inspector is a sheet.");
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") writes.push(request.url());
  });
  await page.goto("/?scenarios=1");
  const guide = page.getByTestId("practice-scenarios");
  await expect(guide).toBeVisible();
  await expect(guide).toContainText("Nothing you do here is saved.");
  const code = (await guide.getAttribute("data-target-code"))!;
  await expect(guide.getByRole("listitem")).toHaveCount(5);

  // 1. Find: the named search filters to the target.
  const search = page.getByRole("searchbox", {
    name: "Search storage locations",
  });
  await expect(guide).toContainText("Search storage locations");
  await search.fill(code);
  const target = page.getByRole("button", {
    name: `Select location ${code}`,
    exact: true,
  });
  await expect(target).toBeVisible();

  // 2. Select: Enter selects the focused location.
  await target.focus();
  await page.keyboard.press("Enter");
  await expect(target).toHaveAttribute("aria-pressed", "true");

  // 3. Move: an arrow key selects a neighbouring location.
  await page.keyboard.press("ArrowRight");
  await expect(target).toHaveAttribute("aria-pressed", "false");
  await expect(
    page.locator('[data-map-zone-id][aria-pressed="true"]'),
  ).toHaveCount(1);

  // 4. View: the named camera controls exist and respond.
  for (const name of ["Zoom in", "Zoom out", "Fit floor to view"]) {
    await expect(guide).toContainText(name);
    await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  }
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();

  // 5. Floors: the named floor selector switches to floor 1.
  await expect(guide).toContainText("Building floors");
  await page.getByRole("button", { name: "Building floors" }).click();
  await page.getByRole("button", { name: "Floor 1", exact: true }).click();
  await expect(page.getByText("Demo data · DEMO-PD / Floor 1")).toBeVisible();

  expect(writes).toEqual([]);
});
