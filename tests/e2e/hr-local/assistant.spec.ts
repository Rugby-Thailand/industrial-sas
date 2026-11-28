import { test, expect } from "./fixtures";

test("HR assistant keeps attendance first, restores Today on Back, and opens a typed request route", async ({
  page,
}, info) => {
  test.skip(
    process.env.NEXT_PUBLIC_HR_ASSISTANT_ENABLED !== "true",
    "Requires the HR assistant flag",
  );
  const origin = "/en/hr/today?source=self#schedule";
  await page.goto(origin);
  const assistant = page.getByTestId("hr-assistant-entry");
  const attendance = page.locator("#hr-today-heading");
  await expect(attendance).toBeVisible();
  await expect(assistant).toBeVisible();
  expect(
    await attendance.evaluate((heading) => {
      const entry = document.querySelector(
        '[data-testid="hr-assistant-entry"]',
      );
      return (
        !!entry &&
        Boolean(
          heading.compareDocumentPosition(entry) &
          Node.DOCUMENT_POSITION_FOLLOWING,
        )
      );
    }),
  ).toBe(true);
  await assistant.click();
  let dialog = page.getByRole("dialog", { name: "HR Assistant" });
  await expect(dialog).toHaveAttribute(
    "data-slot",
    info.project.name === "hr-mobile" ? "sheet-content" : "dialog-content",
  );
  await page.goBack();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(origin);

  await assistant.click();
  dialog = page.getByRole("dialog", { name: "HR Assistant" });
  await dialog
    .getByRole("textbox", { name: "What do you need?" })
    .fill("เช็กสถานะคำขอ");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByText("Select to open in Yongkit")).toBeVisible();
  await expect(page).toHaveURL(/\/en\/hr\/today/);
  // The first matching button is the result, above the persistent shortcuts.
  await dialog
    .getByRole("button", { name: "My requests", exact: true })
    .first()
    .click();
  await expect(page).toHaveURL("/en/hr/requests?tab=leave");
  await expect(
    page.getByRole("link", { name: "Leave", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await page.goBack();
  await expect(page).toHaveURL(origin);
  await expect(dialog).toBeHidden();
});

test("an expired LINE button returns a neutral screen after signed-in access", async ({
  page,
}) => {
  test.skip(
    process.env.NEXT_PUBLIC_HR_ASSISTANT_ENABLED !== "true",
    "Requires the HR assistant flag",
  );
  await page.goto("/en/hr/line?ref=abcdefghijklmnopqrstuv");
  await expect(page.getByText("This LINE link is unavailable")).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page).toHaveURL("/en/hr/profile");
});
