// Existing six-shot proof: exactly two owned locale pages, three resizes each.
import { expect } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { assertFocusPlan } from "./focus-plan.mjs";
import { enlargeFocusText } from "./focus-text-scale.mjs";
import { safeErrorType } from "./session-diagnostics.mjs";
export async function runFocusProof(
  session,
  { out, privateOut, axeSource, assertHealthy, results },
) {
  const { createContext, context, base, closeContext, ownPage, focusPlan } =
    session;
  assertFocusPlan(focusPlan);
  const storageState = await context.storageState(); // Memory only; never persisted.
  for (const [locale, colorScheme] of [
    ["th", "light"],
    ["en", "dark"],
  ]) {
    assertHealthy();
    const messages = JSON.parse(
      readFileSync(`messages/${locale}.json`, "utf8"),
    );
    const fg = (key) => messages.FinishedGoods.copy[key];
    const raw = [];
    const ctx = await createContext(
      {
        storageState,
        viewport: { width: 390, height: 844 },
        colorScheme,
        locale: locale === "th" ? "th-TH" : "en-US",
        timezoneId: "Asia/Bangkok",
        reducedMotion: "reduce",
      },
      { focusLocale: locale, readOnly: true },
    );
    let failure;
    try {
      const page = await ctx.newPage();
      ownPage(ctx, page);
      page.on("console", (m) => {
        if (m.type() === "error") raw.push(m.text());
      });
      page.on("pageerror", (e) => raw.push(e.message));
      await page.goto(base + focusPlan.paths[locale]);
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

      await page.addScriptTag({ content: axeSource });
      for (const width of focusPlan.widths) {
        assertHealthy();
        await page.setViewportSize({
          width,
          height: width === 1440 ? 900 : 844,
        });
        const result = {
          locale,
          colorScheme,
          width,
          physicalKeyboard: false,
          scenario: width === 320 ? "text200" : "normal",
          browserZoomClaim: false,
        };
        results.push(result);
        if (width === 320) {
          result.textScale = await enlargeFocusText(page);
          expect(result.textScale.allDoubled).toBe(true);
          expect(result.textScale.rootFontAfter).toBe(
            result.textScale.rootFontBefore,
          );
        }
        const height = page.getByRole("spinbutton", {
          name: `${fg("height")} (${fg("m")})`,
          exact: true,
        });
        await height.fill("1");
        await height.focus();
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
        assertHealthy();
        const appearance = await page.evaluate(() => ({
          dark: document.documentElement.classList.contains("dark"),
          lang: document.documentElement.lang,
        }));
        expect(appearance.dark).toBe(colorScheme === "dark");
        expect(appearance.lang).toBe(locale);
        result.appearance = appearance;
        await page.screenshot({
          path: `${out}/packing-focus-${locale}-${width}-${result.scenario}-${colorScheme}.png`,
          animations: "disabled",
        });
        result.consoleErrorCount = raw.length;
        expect(result.consoleErrorCount).toBe(0);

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
        if (width === 320) expect(result.actionsWrapped).toBe(true);
        result.passed = true;
      }
    } catch (error) {
      failure = error;
      results.push({ locale, failed: true, errorType: safeErrorType(error) });
      raw.push(error?.stack ?? String(error));
    } finally {
      try {
        await closeContext(ctx);
      } catch (error) {
        failure ??= error;
      }
      if (raw.length) failure ??= Error("Focus console or page error");
      if (raw.length)
        writeFileSync(
          `${privateOut}/${locale}-errors.json`,
          JSON.stringify(raw),
          { mode: 0o600, flag: "wx" },
        );
    }
    if (failure) throw Error("Focus locale failed; private evidence retained");
    assertHealthy();
  }
  if (
    results.length !== 6 ||
    !results.every((r) => r.passed) ||
    !results
      .filter((r) => r.width === 320)
      .every((r) => r.actionsWrapped && r.textScale?.allDoubled)
  )
    throw Error("Incomplete six-shot focus proof");
}
