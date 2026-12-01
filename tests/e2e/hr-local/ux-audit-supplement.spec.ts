import { test, expect } from "./fixtures";

const dir = "/tmp/ux-audit-1128/people";

test("exercise People employee and manager journeys", async ({page}, info) => {
  test.setTimeout(180_000);
  const width = info.project.name === "hr-desktop" ? 1440 : 390;
  const shot = (label: string) => page.screenshot({path: `${dir}/journey-${label}-en-${width}.png`, scale: "css", animations: "disabled"});
  await page.setViewportSize({width, height: width === 390 ? 844 : 900});
  await page.goto("/en/hr/today");
  await expect(page.getByTestId("hr-today-state")).toBeVisible();
  await shot("today");
  const historyShortcut = page.locator("main").getByRole("link", {name: /^Attendance history/});
  await historyShortcut.evaluate((link) => link.scrollIntoView({block: "center"}));
  await historyShortcut.click();
  await expect(page).toHaveURL(/\/hr\/time$/);
  const dates = page.locator('main a[href*="/hr/time/2"]:visible');
  await expect(dates.nth(1)).toBeVisible();
  await dates.nth(1).click();
  await expect(page.getByLabel("Correct clock-in", {exact: true})).toBeVisible();
  await shot("correction-day");
  await page.goBack();
  await expect(dates.nth(1)).toBeVisible();

  if (width === 390) await page.locator("header [data-slot=sidebar-trigger]").click();
  const hrGroup = page.getByRole("button", {name: "HR administration", exact: true});
  await hrGroup.click();
  await page.getByRole("link", {name: "Review", exact: true}).click();
  await expect(page).toHaveURL(/\/hr\/review$/);
  const row = page.getByRole("region", {name: "Review queue"}).getByRole("button").first();
  await expect(row).toBeVisible();
  await shot("review-queue");
  await row.click();
  await expect(page).toHaveURL(/employee=/);
  await expect(page.getByTestId("hr-review-recorded")).toBeVisible();
  await shot("review-detail");
  if (width === 390) await page.getByRole("button", {name: "Back to the list"}).click();
  else await page.goBack();
  await expect(row).toBeVisible();
  await expect(page).not.toHaveURL(/employee=/);

  await page.goto("/en/hr/leave");
  await expect(page.getByText("Leave is not ready yet", {exact:true}).or(page.getByRole("heading", {name: "Reconciled leave accounts"})).first()).toBeVisible();
  await shot("leave");
  await page.goto("/en/hr/leave/review");
  await expect(page.getByRole("region", {name: "Review leave requests"})).toBeVisible();
  await expect(page.getByText("No requests waiting for review").or(page.getByRole("button", {name: "Approve"})).first()).toBeVisible();
  await shot("leave-review");
  await page.goto("/en/hr/employees");
  await expect(page.getByRole("button", {name: "Add employee", exact: true})).toBeVisible();
  await shot("employees");
});
