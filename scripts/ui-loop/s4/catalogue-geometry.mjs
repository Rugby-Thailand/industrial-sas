// Existing-state row geometry/identity/navigation only. Run under the heavy lock.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { expect } from "@playwright/test";
import { buildEvidence } from "./build-evidence.mjs";
import { capturePair } from "./capture-pair.mjs";
import { withLocalSession, base } from "./local-session.mjs";
const loop = Number(process.argv[2]);
if (!Number.isSafeInteger(loop) || loop < 5)
  throw Error("Pass a new loop from5 onwards; old inputs are frozen");
const dir = `output/ui-loop/s4/loop-${loop}`,
  build = buildEvidence(dir),
  helper = readFileSync(new URL(import.meta.url));
const manifestPath =
    "docs/plans/ui-improvement-loop-2026-11-04/stages/s4/screens.json",
  manifest = readFileSync(manifestPath);
const spec = JSON.parse(manifest);
const screen = spec.screens.find((s) => s.id === "buildings");
const axeSource = readFileSync(
  createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  "utf8",
);
const checks = [];
let failure,
  blocked = 0;
await withLocalSession(async ({ browser, storageState }) => {
  for (const locale of ["th", "en"])
    for (const width of [390, 768, 1024, 1280, 1440]) {
      const mobile = width === 390,
        theme = locale === "th" ? "light" : "dark",
        height = mobile ? 844 : 900;
      const messages = JSON.parse(readFileSync(`messages/${locale}.json`));
      const context = await browser.newContext({
        storageState,
        viewport: { width, height },
        deviceScaleFactor: mobile ? 2 : 1,
        colorScheme: theme,
        locale: locale === "th" ? "th-TH" : "en-US",
        reducedMotion: "reduce",
      });
      await context.route(/\/api\/(mutation|action)(\?|$)/, (route) => {
        blocked++;
        return route.abort();
      });
      await context.routeWebSocket(/127\.0\.0\.1:3370|localhost:3370/, (ws) => {
        const server = ws.connectToServer();
        ws.onMessage((message) => {
          let m;
          try {
            m = JSON.parse(message);
          } catch {
            server.send(message);
            return;
          }
          if (["Mutation", "Action"].includes(m.type)) {
            blocked++;
            return;
          }
          server.send(message);
        });
        server.onMessage((m) => ws.send(m));
      });
      const page = await context.newPage(),
        errors = [],
        record = { locale, theme, width, height, passed: false };
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => {
        if (m.type() === "error") errors.push(m.text().slice(0, 1000));
      });
      try {
        const origin = `${base}/${locale}/master-data/storage-layouts?s4-row=1#catalogue`;
        await page.goto(origin, { timeout: 120000 });
        await page.locator("main article").first().waitFor();
        await expect(
          page.getByRole("textbox", {
            name: messages.StorageLayouts.search,
            exact: true,
          }),
        ).toBeVisible();
        await expect(
          page.locator("main article [data-testid=panel-LOADING]"),
        ).toHaveCount(0);
        const measureRows = () =>
          page.locator("main article").evaluateAll((articles) =>
            articles.map((article) => {
              const link = article.querySelector("a"),
                h2 = link.querySelector("h2"),
                code = link.querySelector("span"),
                r = link.getBoundingClientRect();
              const bounds = (n) => {
                const b = n.getBoundingClientRect();
                return {
                  x: b.x,
                  y: b.y,
                  width: b.width,
                  height: b.height,
                  right: b.right,
                  bottom: b.bottom,
                };
              };
              const textRects = (n) => {
                const range = document.createRange();
                range.selectNodeContents(n);
                return [...range.getClientRects()].map((b) => ({
                  x: b.x,
                  right: b.right,
                  y: b.y,
                  bottom: b.bottom,
                }));
              };
              return {
                code: code.textContent,
                name: h2.textContent,
                href: link.getAttribute("href"),
                link: bounds(link),
                article: bounds(article),
                nameRects: textRects(h2),
                codeRects: textRects(code),
                iconHidden: link
                  .querySelector("svg")
                  ?.getAttribute("aria-hidden"),
                columnTemplate: getComputedStyle(article).gridTemplateColumns,
                linkOverflow: link.scrollWidth - link.clientWidth,
                articleOverflow: article.scrollWidth - article.clientWidth,
                linkTextClip: getComputedStyle(h2).textOverflow,
                rectWidth: r.width,
              };
            }),
          );
        record.rows = await measureRows();
        expect(record.rows.length).toBeGreaterThan(0);
        for (const row of record.rows) {
          expect(row.code.trim()).not.toBe("");
          expect(row.name.trim()).not.toBe("");
          expect(row.link.height).toBeGreaterThanOrEqual(48);
          expect(row.link.width).toBeGreaterThanOrEqual(48);
          expect(row.iconHidden).toBe("true");
          expect(row.linkOverflow).toBeLessThanOrEqual(1);
          expect(row.articleOverflow).toBeLessThanOrEqual(1);
          for (const b of [...row.nameRects, ...row.codeRects]) {
            expect(b.x).toBeGreaterThanOrEqual(row.link.x - 1);
            expect(b.right).toBeLessThanOrEqual(row.link.right + 1);
          }
        }
        const name = `buildings__${locale}-${mobile ? "mobile" : "desktop"}-${theme}--row-width${width}`;
        record.pair = await capturePair({
          page,
          screen,
          locale,
          name,
          out: dir,
          screenshotOptions: {
            path: `${dir}/${name}.png`,
            fullPage: false,
            animations: "disabled",
          },
        });
        record.image = `${dir}/${name}.png`;
        expect(record.pair.measurements.overflowPx).toBe(0);
        record.afterRows = await measureRows();
        expect(record.afterRows).toEqual(record.rows);
        await page.addScriptTag({ content: axeSource });
        const axe = await page.evaluate(() =>
          window.axe.run(document, {
            runOnly: [
              "wcag2a",
              "wcag2aa",
              "wcag21aa",
              "wcag22aa",
              "best-practice",
            ],
          }),
        );
        record.axe = axe.violations.map((v) => ({
          id: v.id,
          impact: v.impact,
          targets: v.nodes.map((n) => n.target),
        }));
        expect(
          record.axe.filter((v) => ["serious", "critical"].includes(v.impact)),
        ).toEqual([]);
        if (width === 390 || width === 1440) {
          const link = page.locator("main article a").first();
          await link.focus();
          await expect(link).toBeFocused();
          await page.keyboard.press("Enter");
          await page.locator("[data-workspace-toolbar]").waitFor();
          await page
            .locator("main")
            .getByRole("button", { name: messages.App.back, exact: true })
            .first()
            .click();
          await expect(page).toHaveURL(origin);
          record.identityEnterAndHeaderBack = true;
        }
        expect(errors).toEqual([]);
        record.passed = true;
      } catch (e) {
        record.error = String(e.message).slice(0, 2000);
        record.consoleErrors = errors;
        await page
          .screenshot({
            path: `${dir}/catalogue-geometry-failed-${locale}-${width}.png`,
          })
          .catch(() => {});
        process.exitCode = 1;
      } finally {
        await context.close();
        checks.push(record);
      }
      console.log(
        `${record.passed ? "PASS" : "FAIL"} ${locale}/${width}${record.error ? " " + record.error : ""}`,
      );
    }
  expect(blocked).toBe(0);
}).catch((e) => {
  failure = String(e.message).slice(0, 2000);
  process.exitCode = 1;
});
expect(readFileSync(manifestPath)).toEqual(manifest);
expect(buildEvidence(dir)).toEqual(build);
expect(readFileSync(new URL(import.meta.url))).toEqual(helper);
writeFileSync(
  `${dir}/catalogue-geometry.json`,
  JSON.stringify(
    {
      build,
      manifestSha256: createHash("sha256").update(manifest).digest("hex"),
      rowMeasurements: "Before and after the accepted pair; equality required",
      helperSha256: createHash("sha256").update(helper).digest("hex"),
      checks,
      failure,
      passed: !failure && checks.length === 10 && checks.every((c) => c.passed),
      observedMutationOrActionAttemptsRefused: blocked,
      limits: [
        "Actual existing fixture rows only; maximum-length identities additionally have localized caller tests, not fabricated browser rows.",
        "Long identity DOM ranges establish clipping/overflow, not a subjective visual score.",
        "Current-source primary phone/desktop screenshots and independent audits remain separate.",
        "Admin TEST/emulation only; instrumented transport counts are not global quiescence.",
      ],
    },
    null,
    2,
  ) + "\n",
);
