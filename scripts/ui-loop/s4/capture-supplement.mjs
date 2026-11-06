// Deterministic loading/pending screenshots from the real app. No query data is
// fabricated. A named query response or outbound mutation is held, never sent.
// Run with the shared machine lock after the standard capture batch.
import { makeFunctionReference } from "convex/server";
import { expect } from "@playwright/test";
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { buildEvidence } from "./build-evidence.mjs";
import { capturePair, captureContract } from "./capture-pair.mjs";
const loop = process.argv[2] ?? "0";
if (!/^\d+$/.test(loop) || Number(loop) < 3)
  throw Error("Loops 0–2 are frozen; pass a new loop number from 3 onwards");
const selected = process.argv[3];
const states = [
  "building-loading",
  "building-new-pending",
  ...(Number(loop) >= 1 ? ["building-new-footer"] : []),
];
if (selected && !states.includes(selected))
  throw Error("Unknown supplemental state");
const manifestPath =
  "docs/plans/ui-improvement-loop-2026-11-04/stages/s4/screens.json";
const manifestBytes = readFileSync(manifestPath);
const manifest = JSON.parse(manifestBytes);
const pairScreens = Object.fromEntries(
  states
    .filter((state) => !selected || state === selected)
    .map((state) => {
      const footer = state === "building-new-footer";
      const spec = manifest.screens.find(
        (screen) => screen.id === (footer ? "building-new" : state),
      );
      if (!spec) throw Error(`Missing supplemental manifest state: ${state}`);
      for (const locale of ["th", "en"]) captureContract(spec, locale);
      return [
        state,
        footer
          ? {
              ...spec,
              captureState: {
                ...spec.captureState,
                checks: [
                  ...spec.captureState.checks,
                  {
                    name: "form action in viewport",
                    selector: 'form button:not([type="button"])',
                    inViewport: true,
                  },
                ],
              },
            }
          : spec,
      ];
    }),
);
const pairHelperPaths = [
  new URL("./capture-pair.mjs", import.meta.url),
  new URL("./capture-consistent-pair.mjs", import.meta.url),
];
const pairHelpers = Object.fromEntries(
  pairHelperPaths.map((path) => [
    path.pathname,
    createHash("sha256").update(readFileSync(path)).digest("hex"),
  ]),
);
const dir = resolve(`output/ui-loop/s4/loop-${loop}`);
mkdirSync(dir, { recursive: true });
const build = loop === "0" ? null : buildEvidence(dir);
const helperBytes = readFileSync(new URL(import.meta.url));
const axeSource = readFileSync(
  createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  "utf8",
);
const changes = readdirSync(dir)
  .filter((name) => /^changes(-.*)?\.json$/.test(name))
  .flatMap((name) => JSON.parse(readFileSync(`${dir}/${name}`, "utf8")));
// Only load TEST credentials after all capture-only preflight checks.
const { withLocalSession, base, fixture } = await import("./local-session.mjs");
const results = [];
const checks = [];
await withLocalSession(
  async ({ browser, storageState, convex, refreshAuth }) => {
    // Read-only baseline count; no writes may pass the pending-state interceptor.
    const query = makeFunctionReference(
      "storageLayouts/catalogue:listStorageBuildingsPage",
    );
    const initial = await convex.query(query, {
      warehouseId: fixture.warehouseId,
      search: "S4-NEVER-SENT",
      pageSize: 25,
    });
    for (const screen of states.filter((s) => !selected || s === selected)) {
      for (const [locale, theme] of [
        ["th", "light"],
        ["en", "dark"],
      ])
        for (const viewport of ["mobile", "desktop"]) {
          const footer = screen === "building-new-footer";
          if (footer && viewport !== "mobile") continue;
          const screenId = footer ? "building-new" : screen;
          const name = `${screenId}__${locale}-${viewport}-${theme}${footer ? "--footer" : ""}`;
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
          });
          const page = await context.newPage();
          const consoleErrors = [];
          let held = 0;
          page.on("console", (m) => {
            if (m.type() === "error")
              consoleErrors.push(m.text().slice(0, 400));
          });
          page.on("pageerror", (e) =>
            consoleErrors.push(`pageerror: ${e.message}`),
          );
          const paths =
            screen === "building-loading"
              ? ["storageLayouts/catalogue:getStorageBuildingLayout"]
              : [];
          await page.routeWebSocket(/127\.0\.0\.1:\d+\/api\//, (ws) => {
            const server = ws.connectToServer();
            const ids = new Set();
            ws.onMessage((message) => {
              let m;
              try {
                m = JSON.parse(message);
              } catch {
                server.send(message);
                return;
              }
              if (m.type === "ModifyQuerySet")
                for (const q of m.modifications)
                  if (
                    q.type === "Add" &&
                    paths.includes(q.udfPath.replace(".js:", ":"))
                  )
                    ids.add(q.queryId);
              if (
                screen === "building-new-pending" &&
                m.type === "Mutation" &&
                m.udfPath.replace(".js:", ":") ===
                  "storageLayouts/writes:createStorageBuilding"
              ) {
                held++;
                return;
              }
              server.send(message);
            });
            server.onMessage((message) => {
              let m;
              try {
                m = JSON.parse(message);
              } catch {
                ws.send(message);
                return;
              }
              if (m.type === "Transition")
                m.modifications = m.modifications.filter((q) => {
                  if (ids.has(q.queryId)) {
                    held++;
                    return false;
                  }
                  return true;
                });
              ws.send(JSON.stringify(m));
            });
          });
          const record = {
            name,
            screen: screenId,
            locale,
            theme,
            viewport,
            ...(footer ? { view: "footer" } : {}),
          };
          try {
            const path =
              screen === "building-loading"
                ? `/master-data/storage-layouts/${fixture.buildingId}`
                : "/master-data/storage-layouts/new";
            await page.goto(`${base}/${locale}${path}`, { timeout: 180_000 });
            if (screen === "building-new-pending") {
              await page.locator('input[name="code"]').waitFor();
              for (const [key, value] of Object.entries({
                code: "S4-NEVER-SENT",
                name: "S4 held pending evidence",
                width: "10",
                depth: "10",
                height: "4",
                floors: "1",
              }))
                await page.locator(`input[name="${key}"]`).fill(value);
              await page.locator('form button:not([type="button"])').click();
              await page.waitForFunction(() =>
                Array.from(document.querySelectorAll("form button")).some(
                  (b) =>
                    b.disabled && /Creating|กำลังสร้าง/.test(b.textContent),
                ),
              );
            } else if (footer) {
              await page.locator('input[name="floors"]').waitFor();
              await page
                .locator('form button:not([type="button"])')
                .scrollIntoViewIfNeeded();
            } else
              await page
                .locator('[data-testid="panel-LOADING"]')
                .waitFor({ timeout: 60000 });
            await page.evaluate(() => document.fonts.ready);
            if (!footer)
              await expect
                .poll(() => held, { timeout: 60000 })
                .toBeGreaterThan(0);
            await page.waitForTimeout(800);
            if (!footer && !held)
              throw Error(
                "No matching request was held; screenshot would not prove its state",
              );
            record.url = page.url().replace(base, "");
            record.overflowPx = await page.evaluate(
              () => document.documentElement.scrollWidth - innerWidth,
            );
            record.boxes = await Promise.all(
              changes
                .filter((c) => c.screen === screenId)
                .map(async (c) => ({
                  locator: c.locator,
                  box: await page
                    .locator(c.locator)
                    .first()
                    .boundingBox({ timeout: 2000 })
                    .catch(() => null),
                })),
            );
            record.prePairMeasurements = {
              url: record.url,
              overflowPx: record.overflowPx,
              boxes: record.boxes,
            };
            record.capturePair = await capturePair({
              page,
              screen: pairScreens[screen],
              locale,
              name,
              out: dir,
              screenshotOptions: {
                path: `${dir}/${name}.png`,
                fullPage: true,
                animations: "disabled",
              },
            });
            if (
              !record.capturePair.accepted ||
              !record.capturePair.measurements
            )
              throw Error("Supplemental pair was not accepted");
            Object.assign(record, record.capturePair.measurements);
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
              nodes: v.nodes.slice(0, 5).map((n) => n.target.join(" ")),
              count: v.nodes.length,
            }));
            checks.push({
              name,
              interception: footer
                ? "Scroll the real new-building form action row into view; no interception"
                : screen === "building-loading"
                  ? "Hold named query delivery"
                  : "Hold outbound create mutation without sending",
              held,
              matchingCreateCommandsForwarded: 0,
            });
          } catch (e) {
            record.error = String(e.message).slice(0, 500);
          }
          record.consoleErrors = consoleErrors;
          results.push(record);
          await context.close();
          console.log(
            `${record.error ? "FAIL" : "ok"} ${name} held=${held} overflow=${record.overflowPx} serious=${(record.axe ?? []).filter((v) => ["serious", "critical"].includes(v.impact)).length} console=${consoleErrors.length}${record.error ? " " + record.error : ""}`,
          );
        }
    }
    await refreshAuth();
    const after = await convex.query(query, {
      warehouseId: fixture.warehouseId,
      search: "S4-NEVER-SENT",
      pageSize: 25,
    });
    if (JSON.stringify(initial.value) !== JSON.stringify(after.value))
      throw Error("Catalogue changed during held pending captures");
  },
);
if (build && JSON.stringify(buildEvidence(dir)) !== JSON.stringify(build))
  throw Error("Build/server identity changed during held-state capture");
if (!helperBytes.equals(readFileSync(new URL(import.meta.url))))
  throw Error("Supplemental capture helper changed during execution");
if (!manifestBytes.equals(readFileSync(manifestPath)))
  throw Error("Supplemental manifest changed during execution");
for (const path of pairHelperPaths)
  if (
    createHash("sha256").update(readFileSync(path)).digest("hex") !==
    pairHelpers[path.pathname]
  )
    throw Error("Supplemental pair helper changed during execution");
const path = `${dir}/captures.json`;
const captures = JSON.parse(readFileSync(path, "utf8"));
const ids = new Set(results.map((r) => r.name));
captures.results = [
  ...captures.results.filter((r) => !ids.has(r.name)),
  ...results,
];
writeFileSync(path, JSON.stringify(captures, null, 2) + "\n");
let previousChecks = [];
try {
  const previous = JSON.parse(
    readFileSync(`${dir}/held-state-evidence.json`, "utf8"),
  );
  if (build && previous.build?.appHash !== build.appHash)
    throw Error("Cannot combine supplemental evidence from different sources");
  previousChecks = previous.checks.filter((c) => !ids.has(c.name));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
writeFileSync(
  `${dir}/held-state-evidence.json`,
  JSON.stringify(
    {
      build,
      helperHash: createHash("sha256").update(helperBytes).digest("hex"),
      pairHelpers,
      manifestHash: createHash("sha256").update(manifestBytes).digest("hex"),
      checks: [...previousChecks, ...checks],
      filteredTestMarkerCatalogueUnchanged: true,
      limits: [
        "Pending state is a real UI state with its outbound command held in the browser. This batch proves presentation only and does not establish completion coverage.",
        "Only the named WebSocket create command is held. The unchanged catalogue check uses the S4-NEVER-SENT filter; it is not a full database comparison or proof of backend quiescence. Crons and scheduled writes are not measured.",
      ],
    },
    null,
    2,
  ) + "\n",
);
if (results.some((r) => r.error)) process.exitCode = 1;
