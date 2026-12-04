import { expect, test } from "@playwright/test";

import {
  finishedGoodsAtLocationPath,
  jobScanRecordsPath,
} from "../../../src/lib/navigation";
import en from "../../../messages/en.json";
import th from "../../../messages/th.json";

for (const locale of ["en", "th"] as const) {
  test(`Finished Goods scopes translate direct and client entry in ${locale}`, async ({
    page,
  }, info) => {
    test.skip(
      info.project.name !== "desktop-chromium",
      "Exercise the desktop shell",
    );

    const catalogue = locale === "th" ? th : en;
    const alternate = locale === "th" ? en : th;
    const nextLocale = locale === "th" ? "en" : "th";
    const fg = catalogue.FinishedGoods.copy;
    const { JobScan, StorageLayouts } = catalogue;
    const translationErrors: string[] = [];
    const recordError = (message: string) => {
      if (/MISSING_MESSAGE|INVALID_MESSAGE|FORMATTING_ERROR/.test(message)) {
        translationErrors.push(message);
      }
    };
    page.on("console", (message) => recordError(message.text()));
    page.on("pageerror", (error) => recordError(error.message));

    await page.addInitScript(() => {
      Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
        value: async () => {
          await new Promise((resolve) => setTimeout(resolve, 50));
          throw new DOMException(
            "Fixture denied camera access",
            "NotAllowedError",
          );
        },
      });
    });

    const root = `/${locale}/finished-goods`;
    await page.goto(`${root}/scan`);
    await expect(
      page.getByRole("heading", {
        name: JobScan.locationStepTitle,
        exact: true,
      }),
    ).toBeVisible();

    const locationCode = "FG-CI-L01";
    await page.goto(
      `/${locale}${finishedGoodsAtLocationPath("other-warehouse", {
        locationId: "fixture-location",
        code: locationCode,
      })}`,
    );
    await expect(
      page.getByText(
        StorageLayouts.locationInAnotherWarehouse.replace(
          "{code}",
          locationCode,
        ),
      ),
    ).toBeVisible();

    await page.goto(root);
    await expect(page.getByTestId("navigation-ready")).toHaveAttribute(
      "data-ready",
      "true",
    );
    await expect(
      page.getByRole("heading", { name: fg["finished-goods"], exact: true }),
    ).toBeVisible();
    const main = page.getByRole("main");
    const documentRequests: string[] = [];
    page.on("request", (request) => {
      if (request.resourceType() === "document")
        documentRequests.push(request.url());
    });

    await page
      .getByRole("button", { name: fg["storage-units-965913"], exact: true })
      .click();
    await page
      .getByRole("button", { name: StorageLayouts.filterByLocation })
      .click();
    const locationPicker = page.getByRole("dialog", {
      name: StorageLayouts.filterByLocation,
    });
    await expect(
      locationPicker.getByText(StorageLayouts.locationLookupDescription),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(locationPicker).toBeHidden();

    await page
      .getByRole("navigation", { name: catalogue.Navigation.primary })
      .getByRole("link", { name: catalogue.Navigation.jobScan, exact: true })
      .click();
    await expect(page).toHaveURL(`${root}/scan`);
    await expect(
      main.getByRole("heading", {
        name: JobScan.locationStepTitle,
        exact: true,
      }),
    ).toBeVisible();
    await page.goBack();

    await main
      .getByRole("link", { name: fg["add-finished-good"], exact: true })
      .click();
    await expect(page).toHaveURL(`${root}/new`);
    await expect(
      page.getByRole("heading", {
        name: fg["create-finished-good"],
        exact: true,
      }),
    ).toBeVisible();
    await page.goBack();

    await main
      .getByRole("link", { name: fg["scan-packages-27bf0c"], exact: true })
      .click();
    await expect(page).toHaveURL(`${root}/packages/scan`);
    await page
      .getByRole("button", {
        name: locale === "th" ? "สแกนบรรจุภัณฑ์" : "Scan packages",
        exact: true,
      })
      .click();
    const scanner = page.getByRole("dialog");
    await expect(scanner.getByRole("alert")).toHaveText(
      JobScan.cameraPermission,
    );
    await page.keyboard.press("Escape");
    await expect(scanner).toBeHidden();
    await page.goBack();

    await main
      .getByRole("link", { name: JobScan.scannedFinishedGoods, exact: true })
      .click();
    await expect(page).toHaveURL(`/${locale}${jobScanRecordsPath()}`);
    await expect(
      page.getByRole("heading", { name: JobScan.records, exact: true }),
    ).toBeVisible();
    expect(documentRequests).toEqual([]);

    await page.getByTestId("locale-select").click();
    await expect(page).toHaveURL(`/${nextLocale}${jobScanRecordsPath()}`);
    await expect(
      page.getByRole("heading", {
        name: alternate.JobScan.records,
        exact: true,
      }),
    ).toBeVisible();
    expect(translationErrors).toEqual([]);
  });
}
