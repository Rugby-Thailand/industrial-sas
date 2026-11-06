// Actual scrolled catalogue views; run one eight-shot phase under the shared lock.
// The app scrolls inside its shell, so fullPage alone misses this lower section.
import { expect } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { buildEvidence } from "./build-evidence.mjs";
import { withLocalSession, base } from "./local-session.mjs";
import { captureConsistentPair } from "./capture-consistent-pair.mjs";

const loop = process.argv[2];
if (!/^\d+$/.test(loop ?? "") || Number(loop) < 3)
  throw Error("Loops 0–2 are frozen; pass a new loop number from 3 onwards");
const selected = process.argv[3];
if (
  selected &&
  !/^(buildings|buildings-empty)__(th-(mobile|desktop)-light|en-(mobile|desktop)-dark)--registered$/.test(
    selected,
  )
)
  throw Error("Unknown catalogue footer view");
const expected = selected ? 1 : 8;
const dir = `output/ui-loop/s4/loop-${loop}`;
const build = buildEvidence(dir);
const manifestPath =
  "docs/plans/ui-improvement-loop-2026-11-04/stages/s4/screens.json";
const manifest = readFileSync(manifestPath);
const helper = readFileSync(new URL(import.meta.url));
const pairHelperPath = new URL(
  "./capture-consistent-pair.mjs",
  import.meta.url,
);
const pairHelper = readFileSync(pairHelperPath);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const axeSource = readFileSync(
  createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  "utf8",
);
const results = [];
await withLocalSession(async ({ browser, storageState }) => {
  for (const screen of ["buildings", "buildings-empty"])
    for (const [locale, theme] of [
      ["th", "light"],
      ["en", "dark"],
    ])
      for (const viewport of ["mobile", "desktop"]) {
        const messages = JSON.parse(
          readFileSync(`messages/${locale}.json`, "utf8"),
        );
        const filtered = screen === "buildings-empty";
        const search = filtered ? "S4-no-matching-building" : "";
        const emptyBuildingText =
          messages.StorageLayouts.noMatchesSearch.replace("{search}", search);
        const emptyRegisteredText = filtered
          ? messages.JobScan.noRegisteredLocations
          : messages.StorageLayouts.layoutActions.named.empty;
        const name = `${screen}__${locale}-${viewport}-${theme}--registered`;
        if (selected && selected !== name) continue;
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
        const record = {
          name,
          screen,
          locale,
          theme,
          viewport,
          view: "registered",
          consoleErrors: [],
        };
        try {
          const page = await context.newPage();
          page.on("console", (message) => {
            if (message.type() === "error")
              record.consoleErrors.push(message.text().slice(0, 400));
          });
          page.on("pageerror", (error) =>
            record.consoleErrors.push(`pageerror: ${error.message}`),
          );
          await page.goto(`${base}/${locale}/master-data/storage-layouts`, {
            timeout: 180_000,
          });
          await page.locator("main article").first().waitFor();
          if (filtered)
            await page
              .locator("[data-testid=storage-catalogue-filters] input")
              .fill(search);
          if (filtered)
            await expect(
              page.getByText(emptyBuildingText, {
                exact: true,
              }),
            ).toBeVisible({ timeout: 30_000 });
          const section = page.getByRole("region", {
            name: messages.JobScan.registeredLocations,
            exact: true,
          });
          await expect(
            section.getByText(emptyRegisteredText, { exact: true }),
          ).toBeVisible({ timeout: 30_000 });
          await page.evaluate(() => document.fonts.ready);
          // Building and registration queries settle independently. Keep the
          // exact geometry guard, but observe it after both visible states and
          // font layout settle rather than assuming a single scroll is final.
          await expect
            .poll(async () => {
              await section.evaluate((node) =>
                node.scrollIntoView({
                  block: "center",
                  inline: "nearest",
                  behavior: "instant",
                }),
              );
              record.sectionBox = await section.boundingBox();
              return Boolean(
                record.sectionBox &&
                record.sectionBox.y >= 0 &&
                record.sectionBox.y + record.sectionBox.height <=
                  page.viewportSize().height,
              );
            })
            .toBe(true);
          await page.mouse.move(0, 0);
          const sectionBox = await section.boundingBox();
          if (
            !sectionBox ||
            sectionBox.y < 0 ||
            sectionBox.y + sectionBox.height > page.viewportSize().height
          )
            throw Error("Registered-location section is not fully in view");
          record.url = page.url().replace(base, "");
          record.overflowPx = await page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          );
          record.boxes = [{ locator: "main section", box: sectionBox }];
          const attemptDir = `${dir}/capture-attempts/${name}/${randomUUID()}`;
          mkdirSync(attemptDir, { recursive: true });
          record.attemptDirectory = attemptDir;
          const readState = async () => {
            const pending = await page
              .locator(
                'main [data-testid="panel-LOADING"]:visible, main [aria-busy="true"]:visible',
              )
              .count();
            const rows = await page.locator("main article").count();
            const empty = await page
              .getByText(emptyBuildingText, { exact: true })
              .isVisible();
            const registeredEmpty = await section
              .getByText(emptyRegisteredText, { exact: true })
              .isVisible();
            const box = await section.boundingBox();
            return {
              building: pending
                ? "loading"
                : empty
                  ? "empty"
                  : rows
                    ? "data"
                    : "unknown",
              registered: registeredEmpty ? "empty" : "unknown",
              pending,
              rows,
              search: await page
                .locator("[data-testid=storage-catalogue-filters] input")
                .inputValue(),
              registeredInView: Boolean(
                box &&
                box.y >= 0 &&
                box.y + box.height <= page.viewportSize().height,
              ),
            };
          };
          const ready = (state) =>
            state.building === (filtered ? "empty" : "data") &&
            state.registered === "empty" &&
            state.pending === 0 &&
            state.search === search &&
            state.registeredInView;
          record.stateAttempts = await captureConsistentPair({
            waitUntilReady: async () => {
              await expect
                .poll(
                  async () => {
                    await section.evaluate((node) =>
                      node.scrollIntoView({
                        block: "center",
                        inline: "nearest",
                        behavior: "instant",
                      }),
                    );
                    return ready(await readState());
                  },
                  { timeout: 30_000 },
                )
                .toBe(true);
            },
            readState,
            ready,
            readAria: () => page.locator("body").ariaSnapshot(),
            observe: async () => {
              const handle = await page.evaluateHandle(() => {
                const main = document.querySelector("main");
                if (!main) throw Error("Catalogue main element unavailable");
                const initialText = main.textContent;
                const state = { pendingSeen: false, textChanged: false };
                const sample = () => {
                  state.textChanged ||= main.textContent !== initialText;
                  state.pendingSeen ||= [
                    ...main.querySelectorAll(
                      '[data-testid="panel-LOADING"], [aria-busy="true"]',
                    ),
                  ].some(
                    (node) =>
                      node.getClientRects().length > 0 &&
                      getComputedStyle(node).visibility !== "hidden",
                  );
                };
                const observer = new MutationObserver(sample);
                observer.observe(main, {
                  subtree: true,
                  childList: true,
                  characterData: true,
                  attributes: true,
                });
                sample();
                return { state, observer, sample };
              });
              return async () => {
                try {
                  return await handle.evaluate(
                    ({ state, observer, sample }) => {
                      sample();
                      observer.disconnect();
                      return state;
                    },
                  );
                } finally {
                  await handle.dispose();
                }
              };
            },
            screenshot: () =>
              page.screenshot({ fullPage: true, animations: "disabled" }),
            retainAttempt: async (attempt, assets) => {
              const prefix = `${attemptDir}/attempt-${attempt.attempt}`;
              writeFileSync(
                `${prefix}.json`,
                JSON.stringify(attempt, null, 2) + "\n",
              );
              if (assets.png) writeFileSync(`${prefix}.png`, assets.png);
              if (assets.beforeAria !== undefined)
                writeFileSync(`${prefix}.before.aria.yml`, assets.beforeAria);
              if (assets.aria !== undefined)
                writeFileSync(`${prefix}.after.aria.yml`, assets.aria);
            },
            accept: async ({ png, aria }) => {
              writeFileSync(`${dir}/${name}.png`, png);
              writeFileSync(`${dir}/${name}.aria.yml`, aria);
            },
          });
          record.overflowPx = await page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          );
          record.boxes = [
            { locator: "main section", box: await section.boundingBox() },
          ];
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
          record.axe = axe.violations.map((violation) => ({
            id: violation.id,
            impact: violation.impact,
            help: violation.help,
            nodes: violation.nodes.slice(0, 5).map((n) => n.target.join(" ")),
            count: violation.nodes.length,
          }));
        } catch (error) {
          record.error = String(error.message).slice(0, 500);
        } finally {
          await context.close();
        }
        results.push(record);
        console.log(
          `${record.error ? "FAIL" : "ok"} ${name} overflow=${record.overflowPx} serious=${(record.axe ?? []).filter((v) => ["serious", "critical"].includes(v.impact)).length} console=${record.consoleErrors.length}${record.error ? " " + record.error : ""}`,
        );
      }
});
if (
  JSON.stringify(buildEvidence(dir)) !== JSON.stringify(build) ||
  !manifest.equals(readFileSync(manifestPath)) ||
  !helper.equals(readFileSync(new URL(import.meta.url))) ||
  !pairHelper.equals(readFileSync(pairHelperPath))
)
  throw Error("Source, build, manifest or helper changed during capture");
const capturesPath = `${dir}/captures.json`;
const captures = JSON.parse(readFileSync(capturesPath, "utf8"));
const names = new Set(results.map((r) => r.name));
captures.results = [
  ...captures.results.filter((r) => !names.has(r.name)),
  ...results,
];
writeFileSync(capturesPath, JSON.stringify(captures, null, 2) + "\n");
writeFileSync(
  `${dir}/catalogue-footer-evidence${selected ? `-${selected}` : ""}.json`,
  JSON.stringify(
    {
      build,
      manifestHash: hash(manifest),
      helperHash: hash(helper),
      pairHelperHash: hash(pairHelper),
      sourceUnchanged: true,
      expected,
      recorded: results.length,
      workflowWriteActionsExercised: 0,
      results,
      limits: [
        "Scrolls existing real catalogue content without creating fixture data.",
        "Admin persona and Chromium emulation only; not physical-device evidence.",
        "Does not measure all transport mutations or backend scheduled writes.",
      ],
    },
    null,
    2,
  ) + "\n",
);
if (
  results.length !== expected ||
  results.some(
    (r) =>
      r.error ||
      r.overflowPx > 0 ||
      r.consoleErrors.length ||
      r.axe.some((v) => ["serious", "critical"].includes(v.impact)),
  )
)
  process.exitCode = 1;
