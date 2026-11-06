// Two read-only supplemental views, eight captures in one bounded shared slot.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { buildEvidence } from "./build-evidence.mjs";
import { capturePair, captureContract } from "./capture-pair.mjs";
const loop = process.argv[2];
if (!/^\d+$/.test(loop ?? "") || Number(loop) < 3)
  throw Error("Pass a nonfrozen loop from3 onwards");
const dir = `output/ui-loop/s4/loop-${loop}`,
  build = buildEvidence(dir);
const manifestPath =
    "docs/plans/ui-improvement-loop-2026-11-04/stages/s4/screens.json",
  manifestBytes = readFileSync(manifestPath),
  manifest = JSON.parse(manifestBytes),
  helperBytes = readFileSync(new URL(import.meta.url));
const views = [
  ["review-draft", "table", "main table"],
  ["building-vacant", "footer", "[data-floor-map-footer]"],
];
const screens = views.map(([id, view, selector]) => {
  const screen = manifest.screens.find((s) => s.id === id);
  if (!screen?.supplementalViews?.some((v) => v.id === view))
    throw Error("Missing declared scroll view");
  const spec = {
    ...screen,
    captureState: {
      ...screen.captureState,
      checks: [
        ...screen.captureState.checks,
        { name: "supplement-in-viewport", selector, inViewport: true, max: 1 },
      ],
    },
  };
  for (const locale of ["th", "en"]) captureContract(spec, locale);
  return { screen: spec, view, selector };
});
const axeSource = readFileSync(
    createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
    "utf8",
  ),
  results = [];
const { withLocalSession, base, fixture } = await import("./local-session.mjs");
await withLocalSession(async ({ browser, storageState }) => {
  for (const { screen, view, selector } of screens)
    for (const [locale, theme] of [
      ["th", "light"],
      ["en", "dark"],
    ])
      for (const viewport of ["mobile", "desktop"]) {
        const context = await browser.newContext({
            storageState,
            viewport:
              viewport === "mobile"
                ? { width: 390, height: 844 }
                : { width: 1440, height: 900 },
            deviceScaleFactor: viewport === "mobile" ? 2 : 1,
            colorScheme: theme,
            locale: locale === "th" ? "th-TH" : "en-US",
            timezoneId: "Asia/Bangkok",
            reducedMotion: "reduce",
          }),
          page = await context.newPage(),
          consoleErrors = [];
        page.on("pageerror", (e) => consoleErrors.push(e.message));
        page.on("console", (m) => {
          if (m.type() === "error") consoleErrors.push(m.text().slice(0, 1000));
        });
        const name = `${screen.id}__${locale}-${viewport}-${theme}--${view}`,
          record = {
            name,
            screen: screen.id,
            locale,
            theme,
            viewport,
            view,
            consoleErrors,
          };
        try {
          const path = screen.path.replace(/\{([^}]+)\}/g, (_, key) =>
            key.split(".").reduce((v, k) => v[k], fixture),
          );
          await page.goto(`${base}/${locale}${path}`, { timeout: 120000 });
          await page.locator(selector).waitFor();
          await page.evaluate(() => document.fonts.ready);
          await page.locator(selector).scrollIntoViewIfNeeded();
          const pair = await capturePair({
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
          Object.assign(record, pair.measurements, { capturePair: pair });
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
          record.axe = axe.violations.map((v) => ({
            id: v.id,
            impact: v.impact,
            help: v.help,
            nodes: v.nodes.map((n) => n.target.join(" ")),
            count: v.nodes.length,
          }));
        } catch (error) {
          record.error = String(error.message).slice(0, 1500);
          process.exitCode = 1;
        } finally {
          await context.close();
        }
        results.push(record);
        console.log(
          `${record.error ? "FAIL" : "ok"} ${name} overflow=${record.overflowPx} serious=${(record.axe ?? []).filter((v) => ["serious", "critical"].includes(v.impact)).length} console=${consoleErrors.length}${record.error ? " " + record.error : ""}`,
        );
      }
});
if (
  JSON.stringify(buildEvidence(dir)) !== JSON.stringify(build) ||
  !manifestBytes.equals(readFileSync(manifestPath)) ||
  !helperBytes.equals(readFileSync(new URL(import.meta.url)))
)
  throw Error("Bound inputs changed");
const path = `${dir}/captures.json`,
  captures = JSON.parse(readFileSync(path)),
  names = new Set(results.map((r) => r.name));
captures.results = [
  ...captures.results.filter((r) => !names.has(r.name)),
  ...results,
];
writeFileSync(path, JSON.stringify(captures, null, 2) + "\n");
writeFileSync(
  `${dir}/scroll-view-evidence.json`,
  JSON.stringify(
    {
      build,
      helperSha256: createHash("sha256").update(helperBytes).digest("hex"),
      manifestSha256: createHash("sha256").update(manifestBytes).digest("hex"),
      results: results.map((r) => ({ name: r.name, error: r.error })),
      limits: [
        "Actual scrolled application viewport, not inferred content below an earlier PNG.",
        "Read-only admin TEST persona; no business writes or physical device coverage.",
      ],
    },
    null,
    2,
  ) + "\n",
);
