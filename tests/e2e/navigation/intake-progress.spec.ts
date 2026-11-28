import { expect, test } from "@playwright/test";

for (const locale of ["en", "th"] as const) {
  test(`intake progress opens the next unit and Back restores the stored unit (${locale})`, async ({
    page,
    isMobile,
  }) => {
    const th = locale === "th";
    const steps = th ? "ขั้นตอนสร้างสินค้า" : "Creation steps";
    const storedCount = th ? "จัดเก็บ 2/6" : "Stored 2/6";
    const continueLabel = th ? "ต่อ: P-003 · แถว 3" : "Next: P-003 · row 3";
    const url = `/${locale}/finished-goods/pallets/fixture-intake-stored?origin=packing#unit`;
    await page.goto(url);
    const list = page.getByRole("list", { name: steps });
    await expect(list.locator('[aria-current="step"]')).toHaveText(storedCount);
    await expect(list.getByRole("listitem")).toHaveCount(5);
    await expect(page.getByTestId("navigation-ready")).toHaveAttribute(
      "data-ready",
      "true",
    );
    if (isMobile) {
      await page.setViewportSize({ width: 320, height: 720 });
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
      expect(
        await list.evaluate(
          (element) => element.scrollWidth <= element.clientWidth + 1,
        ),
      ).toBe(true);
    }

    await page.getByRole("link", { name: continueLabel }).click();
    await expect(page).toHaveURL(
      `/${locale}/finished-goods/pallets/fixture-intake-next/storage`,
    );
    await expect(
      page.getByRole("heading", {
        name: th ? "พื้นที่จัดเก็บที่แนะนำ" : "Recommended storage",
      }),
    ).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(url);
    await expect(page.getByRole("link", { name: continueLabel })).toBeVisible();
  });
}

for (const locale of ["en", "th"] as const) {
  const th = locale === "th";
  const batchId = "fixture-intake-batch";
  const scan = `/${locale}/finished-goods/packages/scan`;
  const next = `${scan}?unitId=fixture-intake-next&batchId=${batchId}`;

  test(`resumes a saved batch from its printed labels after reload (${locale})`, async ({
    page,
  }) => {
    const labels = `/${locale}/finished-goods/batches/${batchId}/labels?origin=batch#labels`;
    await page.goto(labels);
    await page.reload();
    await expect(
      page.getByText(th ? "จัดเก็บ 2/6" : "Stored 2/6"),
    ).toBeVisible();
    await page
      .getByRole("link", { name: th ? "ต่อที่ P-003" : "Continue with P-003" })
      .click();
    await expect(page).toHaveURL(next);
    await expect(page.getByText(/P-003/).first()).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(labels);
  });

  test(`scoped scan receipt continues without reopening a completed assignment (${locale})`, async ({
    page,
  }) => {
    const prior = `/${locale}/previous?origin=packing#labels`;
    const assignment = `${scan}?batchId=${batchId}#assignment`;
    await page.goto(prior);
    await page.goto(assignment);
    const packageCode = page.getByRole("textbox", {
      name: th ? "รหัสบรรจุภัณฑ์" : "Package code",
    });
    const add = page.getByRole("button", {
      name: th ? "เพิ่มบรรจุภัณฑ์" : "Add package",
      exact: true,
    });
    await packageCode.fill("P-002");
    await add.click();
    await expect(page.getByText(/1\. P-002/)).toBeVisible();
    await packageCode.fill("OTHER");
    await add.click();
    await expect(page.getByRole("alert").first()).toBeVisible();
    await expect(page.getByRole("spinbutton")).toHaveCount(1);

    await page
      .getByRole("textbox", {
        name: th ? "รหัสตำแหน่งจัดเก็บ" : "Storage location code",
      })
      .fill("ZONE-02");
    await page
      .getByRole("button", {
        name: th ? "ตรวจตำแหน่ง" : "Verify location",
        exact: true,
      })
      .click();
    const review = page.getByRole("button", {
      name: th ? "ตรวจรายการจัดเก็บ" : "Review storage assignment",
      exact: true,
    });
    await review.click();
    const dialog = page.getByRole("dialog", {
      name: th ? "ยืนยันการจัดเก็บบรรจุภัณฑ์" : "Confirm package storage",
    });
    await expect(dialog).toBeVisible();
    await page.goBack();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(assignment);
    await review.click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("checkbox").check();
    await dialog
      .getByRole("button", {
        name: th ? "ยืนยันจัดเก็บแล้ว" : "Confirm stored",
      })
      .click();

    const continueLink = page.getByRole("link", {
      name: th ? "ต่อ: P-003 · แถว 3" : "Next: P-003 · row 3",
    });
    await expect(continueLink).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(assignment);
    await continueLink.click();
    await expect(page).toHaveURL(next);
    await expect(page.getByText(/P-003/).first()).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(prior);
    await page.goForward();
    await expect(page).toHaveURL(next);
    await page.reload();
    await expect(page.getByText(/P-003/).first()).toBeVisible();
  });
}
