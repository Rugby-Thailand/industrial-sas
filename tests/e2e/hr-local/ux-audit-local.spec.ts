import { test, expect } from "./fixtures";
import type { Locator } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const dir = "/tmp/ux-audit-1128/people";
const requestedPhase = process.env.UX_HR_PHASE ?? "before";
const components = ["HistoryScreen.tsx", "HrActionCard.tsx"].map((file) => `src/features/hr/${file}`);

test("measure real People attendance navigation", async ({ page }, info) => {
  test.setTimeout(210_000);
  const mobile = info.project.name === "hr-mobile";
  const activate = (locator: Locator) => mobile ? locator.tap() : locator.click();
  const widths = mobile ? [390, 320] : [1440, 768];
  await page.goto("/en/hr/today");
  await expect(page.getByTestId("hr-today-state")).toBeVisible();
  await measure(requestedPhase);

  if (mobile && requestedPhase === "after") {
    // Restore the exact checked-in source in this disposable verification
    // worktree. Recompile and capture baseline in the same browser session.
    const updated = components.map((file) => readFileSync(file));
    try {
      components.forEach((file) => writeFileSync(file, execFileSync("git", ["show", `HEAD:${file}`])));
      await measure("before");
    } finally {
      components.forEach((file, index) => writeFileSync(file, updated[index]));
    }
  }

  async function measure(phase: string) {
    const measurements = [];
    const shot = (label: string) => page.screenshot({ path: `${dir}/${phase}-${label}.png`, scale: "css", animations: "disabled" });
    for (const width of widths) {
      await page.setViewportSize({ width, height: width <= 390 ? 844 : 900 });
      for (const lang of width <= 390 ? ["en", "th"] : ["en"]) {
        await page.goto(`/${lang}/hr/time`);
        const dateLinks = page.locator('main a[href*="/hr/time/2"]:visible');
        await expect(dateLinks.first()).toBeVisible();
        const filters = page.locator('main section button[aria-pressed]');
        await expect(filters).toHaveCount(4);
        if (phase === "after") await expect(filters.first()).toHaveClass(/max-sm:p-2/);
        else await expect(filters.first()).not.toHaveClass(/max-sm:p-2/);
        await page.evaluate(() => document.fonts.ready);
        const measure = await dateLinks.first().evaluate((link) => {
          const filters = Array.from(document.querySelectorAll('main section button[aria-pressed]')) as HTMLElement[];
          const box = link.getBoundingClientRect();
          const main = link.closest("main")!;
          return {
            date: link.textContent?.trim(),
            firstRecordTop: Math.round(box.top),
            firstRecordBottom: Math.round(box.bottom),
            scrollForFullFirstRecordLink: Math.max(0, Math.round(box.bottom - main.getBoundingClientRect().bottom)),
            filterRows: new Set(filters.map((el) => Math.round(el.getBoundingClientRect().top))).size,
            filterHeights: filters.map((el) => Math.round(el.getBoundingClientRect().height)),
            filterWidths: filters.map((el) => Math.round(el.getBoundingClientRect().width)),
            filterOverflows: filters.filter((el) => el.scrollWidth > el.clientWidth).length,
            pageOverflow: document.documentElement.scrollWidth - innerWidth,
            mainOverflow: main.scrollWidth - main.clientWidth,
          };
        });
        measurements.push({ lang, width, ...measure });
        writeFileSync(`${dir}/${phase}-${info.project.name}.json`, JSON.stringify(measurements, null, 2));
        await shot(`history-${lang}-${width}`);
        expect(measure.filterRows).toBe(width === 1440 ? 1 : width < 640 && phase === "before" ? 4 : 2);
        expect(measure.filterOverflows).toBe(0);
        expect(Math.min(...measure.filterHeights)).toBeGreaterThanOrEqual(48);
        expect(measure.mainOverflow).toBe(0);
        await activate(filters.nth(2));
        await expect(filters.nth(2)).toHaveAttribute("aria-pressed", "true");
        await expect(page).toHaveURL(/status=EXCEPTION/);
        await activate(filters.first());
        await expect(filters.first()).toHaveAttribute("aria-pressed", "true");
        await dateLinks.first().evaluate((link) => link.scrollIntoView({block: "center"}));
        await activate(dateLinks.first());
        await expect(page).toHaveURL(/\/hr\/time\/\d{4}-\d{2}-\d{2}/);
        await page.goBack();
        await expect(dateLinks.first()).toBeVisible();
      }
    }
  }
});
