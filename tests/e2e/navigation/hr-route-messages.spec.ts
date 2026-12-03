import { expect, test } from "@playwright/test";

import en from "../../../messages/en.json";
import th from "../../../messages/th.json";

test("HR pages translate on direct entry, client navigation and locale switch", async ({
  page,
}, info) => {
  test.skip(
    info.project.name !== "desktop-chromium",
    "Exercise the desktop sidebar",
  );

  const translationErrors: string[] = [];
  const recordError = (message: string) => {
    if (/MISSING_MESSAGE|INVALID_MESSAGE|FORMATTING_ERROR/.test(message)) {
      translationErrors.push(message);
    }
  };
  page.on("console", (message) => recordError(message.text()));
  page.on("pageerror", (error) => recordError(error.message));

  await page.goto("/en/hr/today");
  await expect(page.getByTestId("navigation-ready")).toHaveAttribute(
    "data-ready",
    "true",
  );
  await expect(
    page.getByRole("heading", { name: en.Hr.today.title, exact: true }),
  ).toBeVisible();
  const documentRequests: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "document")
      documentRequests.push(request.url());
  });

  await page
    .getByRole("navigation", { name: en.Navigation.primary })
    .getByRole("link", { name: en.Navigation.hrTime, exact: true })
    .click();
  await expect(page).toHaveURL("/en/hr/time");
  await expect(
    page.getByRole("heading", { name: en.Hr.history.title, exact: true }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: en.Hr.history.closedPeriods, exact: true })
    .click();
  await expect(page).toHaveURL("/en/hr/time/periods");
  await expect(
    page.getByText(en.Hr.frozen.empty, { exact: true }),
  ).toBeVisible();
  expect(documentRequests).toEqual([]);

  await page.getByTestId("locale-select").click();
  await expect(page).toHaveURL("/th/hr/time/periods");
  await expect(
    page.getByText(th.Hr.frozen.empty, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: th.Navigation.primary }),
  ).toBeVisible();

  await page.goto("/th/hr/settings?section=policy#settings");
  await expect(
    page.getByRole("heading", { name: th.Hr.settings.title, exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("hr-denied")).toContainText(th.Hr.gate.denied);
  await page.getByTestId("locale-select").click();
  await expect(page).toHaveURL("/en/hr/settings?section=policy#settings");
  await expect(
    page.getByRole("heading", { name: en.Hr.settings.title, exact: true }),
  ).toBeVisible();
  expect(translationErrors).toEqual([]);
});
