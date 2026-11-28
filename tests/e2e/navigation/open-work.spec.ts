import { expect, test } from "@playwright/test";

for (const locale of ["en", "th"] as const) {
  test(`open work labels each move without a pickup time and Back restores the queue (${locale})`, async ({
    page,
    isMobile,
  }) => {
    const th = locale === "th";
    const label = th
      ? "ไม่ได้บันทึกเวลายกออก · นับอายุจากเวลาที่เตรียมงานย้าย"
      : "No pickup time recorded · age from when the move was prepared";
    const url = `/${locale}/finished-goods/work?origin=home#queue`;
    await page.goto(url);
    await expect(page.getByTestId("navigation-ready")).toHaveAttribute(
      "data-ready",
      "true",
    );
    const section = (name: RegExp) => page.getByRole("region", { name });
    const moving = section(th ? /^กำลังย้าย/ : /^Moving/);
    const issues = section(th ? /^มีปัญหา/ : /^Issues/);
    const labelled = (region: typeof moving) =>
      region.getByRole("listitem").filter({ hasText: label });
    // Only the move without a pickup time carries the label, in Moving and
    // in Issues; the picked-up move does not.
    await expect(labelled(moving)).toHaveCount(1);
    await expect(labelled(moving)).toContainText("P-101");
    await expect(
      moving.getByRole("listitem").filter({ hasText: "P-102" }),
    ).not.toContainText(label);
    await expect(labelled(issues)).toHaveCount(1);
    await expect(labelled(issues)).toContainText("Forklift down");
    // Cut-off windows say so: Moving shows the oldest 50; Issues only
    // searched the moves it read.
    await expect(moving).toContainText(
      th ? "แสดงเฉพาะ 50 รายการที่เก่าที่สุด" : "only the 50 oldest",
    );
    await expect(issues).toContainText(
      th ? "อาจมีปัญหาที่ไม่แสดง" : "an issue may be missing",
    );
    // No link leaves for a screen this release does not ship.
    const hrefs = await page
      .getByRole("link")
      .evaluateAll((links) =>
        links.flatMap((link) => link.getAttribute("href") ?? []),
      );
    expect(hrefs.length).toBeGreaterThan(8);
    for (const href of hrefs)
      expect(href).toMatch(
        /^\/(en|th)\/finished-goods(\/pallets\/[\w-]+(\/(move|storage))?|\/packages\/scan\?unitId=[\w-]+)?$/,
      );

    // My work: a hidden move takes its label with it.
    await page
      .getByRole("button", { name: th ? "งานของฉัน" : "My work" })
      .click();
    await expect(moving.getByRole("listitem")).toHaveCount(1);
    await expect(moving).toContainText("P-102");
    await expect(labelled(moving)).toHaveCount(0);
    await expect(labelled(issues)).toHaveCount(1);

    if (isMobile) {
      await page.setViewportSize({ width: 320, height: 720 });
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
      // The queue's own filters, row text and actions reflow. The shared
      // breadcrumb trail and status badge do not wrap; they are excluded
      // here and belong to their shared components.
      const overflowing = await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            "section li p, section li a, section h2, [role=group] button, label, [role=combobox]",
          ),
        ]
          .filter(
            (element) =>
              element.getBoundingClientRect().right >
              document.documentElement.clientWidth + 1,
          )
          .map((element) => (element.textContent ?? "").trim()),
      );
      expect(overflowing).toEqual([]);
    }

    // Resume opens the existing screen; Back returns to the actual origin.
    await section(th ? /^จองแล้ว/ : /^Reserved/)
      .getByRole("link", {
        name: th ? "ดำเนินการจัดเก็บต่อ" : "Continue placement",
      })
      .click();
    await expect(page).toHaveURL(
      `/${locale}/finished-goods/pallets/fixture-intake-stored`,
    );
    await page.goBack();
    await expect(page).toHaveURL(url);
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: th ? "งานค้าง" : "Open work",
      }),
    ).toBeVisible();
  });
}
