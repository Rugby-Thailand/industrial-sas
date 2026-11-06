// Read-only packing focus proof after the next frozen-source UI boundary.
// Run under the shared heavy lock. This does not establish physical keyboard UX.
import { expect } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { withSession } from "./session.mjs";
const loop = process.argv[2];
if (!/^\d+$/.test(loop ?? "")) throw Error("Expected numeric loop");
const dir = `output/ui-loop/s3/loop-${loop}`;
const build = JSON.parse(readFileSync(`${dir}/build-source.json`, "utf8"));
const hash = (value) => createHash("sha256").update(value).digest("hex");
if (
  readFileSync(".next-loop/BUILD_ID", "utf8").trim() !== build.buildId ||
  Object.entries(build.files).some(
    ([path, expected]) => hash(readFileSync(path)) !== expected,
  )
)
  throw Error("Focus evidence requires the recorded production source/build");
const results = [];
const axeSource = readFileSync(
  createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  "utf8",
);
await withSession(async ({ createContext, context, fixture, base }) => {
  const storageState = await context.storageState();
  for (const [locale, colorScheme] of [
    ["th", "light"],
    ["en", "dark"],
  ]) {
    const messages = JSON.parse(
      readFileSync(`messages/${locale}.json`, "utf8"),
    );
    const fg = (key) => messages.FinishedGoods.copy[key];
    for (const width of [390, 1440, 320]) {
      const ctx = await createContext({
        storageState,
        viewport: { width, height: width === 1440 ? 900 : 844 },
        colorScheme,
        reducedMotion: "reduce",
      });
      const result = {
        locale,
        colorScheme,
        width,
        physicalKeyboard: false,
        consoleErrors: [],
      };
      try {
        const page = await ctx.newPage();
        page.on("console", (message) => {
          if (message.type() === "error")
            result.consoleErrors.push(message.text().slice(0, 400));
        });
        page.on("pageerror", (error) =>
          result.consoleErrors.push(error.message),
        );
        await page.goto(
          `${base}/${locale}/finished-goods/products/${fixture.s3.product}/packing`,
        );
        await page
          .getByRole("button", {
            name: fg("exact-measurements-optional"),
            exact: true,
          })
          .click();
        await page
          .getByRole("spinbutton", {
            name: fg("batch-total-quantity"),
            exact: true,
          })
          .fill("50");
        await page
          .getByRole("spinbutton", {
            name:
              fg("quantity-per") +
              (locale === "th" ? "" : " ") +
              fg("pallet-4bb673").toLowerCase(),
            exact: true,
          })
          .fill("50");
        for (const key of ["length", "width", "height"])
          await page
            .getByRole("spinbutton", {
              name: `${fg(key)} (${fg("m")})`,
              exact: true,
            })
            .fill("1");
        const height = page.getByRole("spinbutton", {
          name: `${fg("height")} (${fg("m")})`,
          exact: true,
        });
        await expect(height).toHaveValue("1");
        await expect(height).toBeFocused();
        await expect
          .poll(() =>
            height.evaluate((input) => {
              const rect = input.getBoundingClientRect();
              const points = [
                [rect.left + 4, rect.top + 4],
                [rect.left + rect.width / 2, rect.top + rect.height / 2],
                [rect.right - 4, rect.bottom - 4],
              ];
              return (
                rect.top >= 0 &&
                rect.bottom <= innerHeight &&
                points.every(([x, y]) => {
                  const hit = document.elementFromPoint(x, y);
                  return hit === input || input.contains(hit);
                })
              );
            }),
          )
          .toBe(true);
        const review = page.getByRole("button", {
          name: fg("review-and-create"),
          exact: true,
        });
        const save = page.getByRole("button", {
          name: fg("save-draft"),
          exact: true,
        });
        const [reviewRect, saveRect] = await Promise.all([
          review.boundingBox(),
          save.boundingBox(),
        ]);
        result.actionsWrapped = Math.abs(reviewRect.y - saveRect.y) > 4;
        result.heightRect = await height.boundingBox();
        result.reviewRect = reviewRect;
        result.saveRect = saveRect;
        result.overflowPx = await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        );
        expect(result.overflowPx).toBe(0);
        await page.screenshot({
          path: `${dir}/packing-focus-${locale}-${width}-${colorScheme}.png`,
          animations: "disabled",
        });
        expect(result.consoleErrors).toEqual([]);
        await page.addScriptTag({ content: axeSource });
        const axe = await page.evaluate(() =>
          window.axe.run(document, {
            resultTypes: ["violations"],
            runOnly: [
              "wcag2a",
              "wcag2aa",
              "wcag21aa",
              "wcag22aa",
              "best-practice",
            ],
          }),
        );
        result.axe = axe.violations.map(({ id, impact }) => ({ id, impact }));
        expect(
          result.axe.filter((v) => ["serious", "critical"].includes(v.impact)),
        ).toEqual([]);
        result.passed = true;
      } catch (error) {
        result.passed = false;
        result.error = String(error.message).replace(
          /__clerk_ticket=[^&\s]+/g,
          "__clerk_ticket=[redacted]",
        );
      } finally {
        await ctx.close();
        results.push(result);
      }
    }
  }
});
const report = {
  buildId: build.buildId,
  buildFingerprint: hash(JSON.stringify(build)),
  results,
  writes: 0,
  limits: [
    "Admin persona only",
    "No physical/software keyboard claim",
    "320px is an additional narrow-layout stress capture",
  ],
};
writeFileSync(
  `${dir}/runtime-focus.json`,
  JSON.stringify(report, null, 2) + "\n",
);
console.log(JSON.stringify(report));
if (results.some((r) => !r.passed) || !results.some((r) => r.actionsWrapped))
  process.exitCode = 1;
