// Credential-free component fixture. Actual shared controls, current Tailwind CSS,
// preserved production fonts. It is not an authenticated PackingScreen capture.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, expect } from "@playwright/test";
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { enlargeFocusText } from "./focus-text-scale.mjs";
import { sha256 } from "./recorded-build.mjs";
test(
  "real packing controls wrap at 320 with computed 200% text, fixed root geometry, and visible focused Height in both locales",
  { timeout: 120000 },
  async () => {
    const repo = process.cwd();
    // Keep the fixture's actual Button row tied to the exact owned caller classes.
    const production = readFileSync(
      "src/features/finishedGoods/PackingScreen.tsx",
      "utf8",
    );
    const fixture = readFileSync(
      "scripts/ui-loop/s3/focus-fixture/main.tsx",
      "utf8",
    );
    assert.equal(
      production.match(
        /className="([^"]+)"\s+aria-label=\{t\("copy.dimension-units"\)\}/,
      )?.[1],
      fixture.match(
        /className="([^"]+)"\s+aria-label=\{t\("dimension-units"\)\}/,
      )?.[1],
    );
    assert.equal(
      readFileSync("src/features/finishedGoods/shared.tsx", "utf8").match(
        /export const panel = "([^"]+)"/,
      )?.[1],
      fixture.match(/const panel = "([^"]+)"/)?.[1],
    );
    const extraControls = process.env.S3_FIXTURE_CONTROLS === "1";
    const out = `output/ui-loop/s3/loop-4/text-scale-offline-${Date.now()}`;
    mkdirSync(out, { recursive: true });
    const staticRoot = resolve(
      "output/ui-loop/s3/frozen-loop-1-585262da/app-build/static",
    );
    const fontName = readdirSync(`${staticRoot}/css`).find((name) =>
      readFileSync(`${staticRoot}/css/${name}`, "utf8").includes(
        "--font-geist:",
      ),
    );
    const fonts = readFileSync(`${staticRoot}/css/${fontName}`, "utf8");
    const fontClasses = [...fonts.matchAll(/\.([a-zA-Z0-9_]+)\{--font-/g)].map(
      (m) => m[1],
    );
    const server = await createServer({
      configFile: false,
      root: resolve("scripts/ui-loop/s3/focus-fixture"),
      plugins: [
        react(),
        {
          name: "exact-production-fonts",
          configureServer(s) {
            s.middlewares.use((req, res, next) => {
              if (req.url === "/fonts.css") {
                res.setHeader("Content-Type", "text/css");
                res.end(fonts);
                return;
              }
              if (
                /^\/_next\/static\/media\/[\w-]+\.woff2$/.test(req.url ?? "")
              ) {
                res.setHeader("Content-Type", "font/woff2");
                res.end(
                  readFileSync(
                    `${staticRoot}/media/${req.url.split("/").at(-1)}`,
                  ),
                );
                return;
              }
              next();
            });
          },
          transformIndexHtml: (html) =>
            html
              .replace(
                "<head>",
                '<head><link rel="stylesheet" href="/fonts.css">',
              )
              .replace("<html>", `<html class="${fontClasses.join(" ")}">`),
        },
      ],
      resolve: { alias: { "@": resolve(repo, "src") } },
      server: {
        host: "127.0.0.1",
        port: 0,
        strictPort: true,
        fs: { allow: [repo] },
      },
    });
    await server.listen();
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    const browser = await chromium.launch();
    const receipt = {
      kind: "credential-free real-control fixture; not app route evidence",
      fontsSha256: sha256(fonts),
      extraControls,
      runnerSha256: sha256(readFileSync(import.meta.filename)),
      sourceHashes: Object.fromEntries(
        [
          "scripts/ui-loop/s3/focus-text-scale.mjs",
          "scripts/ui-loop/s3/focus-fixture/main.tsx",
          "src/components/ui/ButtonControl.tsx",
          "src/components/ui/buttonVariants.ts",
          "src/components/ui/input.tsx",
          "src/components/ui/FormField.tsx",
          "src/components/ui/StickyActionBar.tsx",
          "src/app/globals.css",
          "src/features/finishedGoods/PackingScreen.tsx",
          "src/features/finishedGoods/PackingActionScope.tsx",
        ].map((p) => [p, sha256(readFileSync(p))]),
      ),
      results: [],
      violations: [],
      closed: false,
    };
    const contexts = [];
    try {
      for (const locale of ["th", "en"]) {
        const messages = JSON.parse(
          readFileSync(`messages/${locale}.json`, "utf8"),
        ).FinishedGoods.copy;
        const ctx = await browser.newContext({
          viewport: { width: 390, height: 844 },
          colorScheme: locale === "th" ? "light" : "dark",
          reducedMotion: "reduce",
        });
        contexts.push(ctx);
        await ctx.route("**/*", (route) => {
          const req = route.request();
          if (new URL(req.url()).origin !== origin || req.method() !== "GET") {
            receipt.violations.push("unexpected-network");
            return route.abort();
          }
          return route.continue();
        });
        const page = await ctx.newPage();
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.name));
        page.on("console", (m) => {
          if (m.type() === "error") errors.push("console-error");
        });
        await page.goto(
          `${origin}/?locale=${locale}${extraControls ? "&controls=1" : ""}`,
        );
        const height = page.getByRole("spinbutton");
        await expect(height).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const save = page.getByRole("button", {
          name: messages["save-draft"],
          exact: true,
        });
        const review = page.getByRole("button", {
          name: messages["review-and-create"],
          exact: true,
        });
        const geometry = () =>
          save.evaluate((el) => {
            const p = el.parentElement,
              bar = p.parentElement,
              s = getComputedStyle(p);
            return {
              barWidth: bar.getBoundingClientRect().width,
              groupClass: p.className,
              barClass: bar.className,
              flexDirection: s.flexDirection,
              flexWrap: s.flexWrap,
              labels: [...p.children].map((c) => c.textContent),
              root: getComputedStyle(document.documentElement).fontSize,
            };
          });
        // Match the live operation: retain the same already-focused input
        // across the normal390, desktop1440, then text200/320 resizes.
        for (const width of [390, 1440]) {
          await page.setViewportSize({
            width,
            height: width === 1440 ? 900 : 844,
          });
          await height.fill("1");
          await height.focus();
          await expect(height).toBeFocused();
          await expect(height).toHaveValue("1");
        }
        await page.setViewportSize({ width: 320, height: 844 });
        const before = await geometry();
        const normalSaveRect = await save.boundingBox();
        const normalReviewRect = await review.boundingBox();
        const scale = await enlargeFocusText(page);
        receipt.scaleDiagnostic = { locale, before, scale };
        if (!scale.allDoubled)
          await page.screenshot({ path: `${out}/${locale}-scale-failure.png` });
        assert.equal(scale.allDoubled, true);
        assert.equal(scale.rootFontBefore, scale.rootFontAfter);
        assert.deepEqual(await geometry(), before);
        await assert.rejects(enlargeFocusText(page));
        await height.fill("1");
        await height.focus();
        await expect(height).toHaveValue("1");
        await expect(height).toBeFocused();
        receipt.focusDiagnostic = {
          locale,
          heightRect: await height.boundingBox(),
          saveRect: await save.boundingBox(),
          reviewRect: await review.boundingBox(),
          layout: await height.evaluate((el) => ({
            viewportHeight: innerHeight,
            scrollY,
            scrollMarginBottom: getComputedStyle(el).scrollMarginBottom,
            actionInset: getComputedStyle(
              el.closest("[data-action-scope]"),
            ).getPropertyValue("--sticky-action-height"),
          })),
        };
        await page.screenshot({
          path: `${out}/${locale}-focused-before-check.png`,
        });
        await expect
          .poll(() =>
            height.evaluate((el) => {
              const r = el.getBoundingClientRect();
              return (
                r.top >= 0 &&
                r.bottom <= innerHeight &&
                [
                  [r.left + 4, r.top + 4],
                  [r.left + r.width / 2, r.top + r.height / 2],
                  [r.right - 4, r.bottom - 4],
                ].every(([x, y]) => document.elementFromPoint(x, y) === el)
              );
            }),
          )
          .toBe(true);
        const saveRect = await save.boundingBox(),
          reviewRect = await review.boundingBox();
        const result = {
          locale,
          normalSaveRect,
          normalReviewRect,
          controls: await page
            .locator("fieldset button")
            .evaluateAll((elements) =>
              elements.map((el) => ({
                width: el.getBoundingClientRect().width,
                right: el.getBoundingClientRect().right,
                fontSize: getComputedStyle(el).fontSize,
                whiteSpace: getComputedStyle(el).whiteSpace,
                maxWidth: getComputedStyle(el).maxWidth,
              })),
            ),
          unitRow: extraControls
            ? await page.getByTestId("dimension-units").evaluate((el) => {
                const row = el.getBoundingClientRect();
                return {
                  width: row.width,
                  wrap: getComputedStyle(el).flexWrap,
                  children: [...el.children].map((child) => {
                    const r = child.getBoundingClientRect();
                    return {
                      left: r.left - row.left,
                      right: r.right - row.left,
                      top: r.top - row.top,
                      width: r.width,
                      fullyInside:
                        r.left >= row.left && r.right <= row.right + 0.5,
                    };
                  }),
                };
              })
            : null,
          footerWhiteSpace: await save.evaluate(
            (el) => getComputedStyle(el).whiteSpace,
          ),
          normalActionsWrapped:
            Math.abs(normalSaveRect.y - normalReviewRect.y) > 4,
          scale,
          before,
          after: await geometry(),
          saveRect,
          reviewRect,
          heightRect: await height.boundingBox(),
          actionsWrapped: Math.abs(saveRect.y - reviewRect.y) > 4,
          overflow: await page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          ),
          errors,
        };
        receipt.results.push(result);
        await page.screenshot({ path: `${out}/${locale}-320-text200.png` });
        await page.addScriptTag({
          content: readFileSync(
            createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
            "utf8",
          ),
        });
        result.axe = await page.evaluate(async () =>
          (await window.axe.run(document)).violations.map(({ id, impact }) => ({
            id,
            impact,
          })),
        );
        result.theme = await page.evaluate(() => ({
          dark: document.documentElement.classList.contains("dark"),
          lang: document.documentElement.lang,
        }));
        assert.deepEqual(result.theme, { dark: locale === "en", lang: locale });
        if (extraControls) {
          assert.equal(
            result.unitRow.children.every((c) => c.fullyInside),
            true,
            "Both actual unit controls fit their padded panel without local clipping",
          );
          assert.equal(result.unitRow.width, 262);
        }
        assert.equal(result.footerWhiteSpace, "nowrap");
        assert.equal(result.actionsWrapped, true);
        assert.equal(result.overflow, 0);
        assert.deepEqual(
          result.axe.filter((v) => ["serious", "critical"].includes(v.impact)),
          [],
        );
        assert.deepEqual(errors, []);
        if (extraControls) {
          const unitRow = page.getByTestId("dimension-units");
          await unitRow.scrollIntoViewIfNeeded();
          await unitRow
            .locator("..")
            .screenshot({ path: `${out}/${locale}-unit-row-text200.png` });
        }
        await ctx.close();
        contexts.pop();
      }
      assert.deepEqual(receipt.violations, []);
      for (const [path, hash] of Object.entries(receipt.sourceHashes))
        assert.equal(sha256(readFileSync(path)), hash);
    } finally {
      for (const ctx of contexts) await ctx.close();
      await browser.close();
      await server.close();
      receipt.closed = true;
      writeFileSync(
        `${out}/receipt.json`,
        JSON.stringify(receipt, null, 2) + "\n",
      );
      console.log("Offline text-scale evidence:", out);
    }
  },
);
