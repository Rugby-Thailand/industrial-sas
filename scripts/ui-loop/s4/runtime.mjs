// Real browser Back/draft checks. Run through the shared machine lock.
import { expect } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { buildEvidence } from "./build-evidence.mjs";
import { capturePair } from "./capture-pair.mjs";
import { withLocalSession, fixture, base } from "./local-session.mjs";
const loop = process.argv[2] ?? "0";
const dir = `output/ui-loop/s4/loop-${loop}`;
const build = buildEvidence(dir);
const helperBytes = readFileSync(new URL(import.meta.url));
const helperSha256 = createHash("sha256").update(helperBytes).digest("hex");
const selected = process.argv[3];
if (!/^(th|en)-(mobile|desktop)$/.test(selected ?? ""))
  throw Error("Pass one locale-viewport variant per bounded phase");
const checks = [];
const runtimeCaptures = [];
const axeSource = readFileSync(
  createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  "utf8",
);
const labels = Object.fromEntries(
  ["th", "en"].map((locale) => [
    locale,
    JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")),
  ]),
);
await withLocalSession(async ({ browser, storageState }) => {
  for (const [locale, theme] of [
    ["th", "light"],
    ["en", "dark"],
  ])
    for (const viewport of ["mobile", "desktop"]) {
      if (`${locale}-${viewport}` !== selected) continue;
      const t = (key, args = {}) => {
        let value = labels[locale].StorageLayouts;
        for (const part of key.split(".")) value = value[part];
        for (const [key, v] of Object.entries(args))
          value = value.replace(`{${key}}`, v);
        return value;
      };
      const origin = `/${locale}/master-data/storage-layouts?s4-origin=1#catalogue`;
      const building = `/${locale}/master-data/storage-layouts/${fixture.buildingId}`;
      async function test(name, run) {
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
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        page.on("console", (message) => {
          if (message.type() === "error")
            errors.push(message.text().slice(0, 1000));
        });
        const record = { name, locale, theme, viewport, passed: false };
        try {
          await run(page, record, errors);
          expect(errors).toEqual([]);
          record.passed = true;
        } catch (error) {
          record.error = String(error.message).slice(0, 1500);
          await page
            .screenshot({
              path: `${dir}/runtime-failed-${locale}-${viewport}-${checks.length}.png`,
            })
            .catch(() => {});
        }
        checks.push(record);
        await context.close();
        console.log(
          `${record.passed ? "PASS" : "FAIL"} ${locale}/${viewport} ${name}${record.error ? " " + record.error.split("\n")[0] : ""}`,
        );
      }
      const openBuilding = async (page) => {
        await page.goto(base + origin);
        await page.locator(`main a[href="${building}"]`).first().click();
        await page.locator("[data-workspace-toolbar]").waitFor();
      };
      const edit = (page) =>
        page
          .getByRole("button", {
            name: t("editFloor", { floor: 1 }),
            exact: true,
          })
          .click();
      const back = async (page) => {
        await page.goBack().catch(() => {});
      };
      const editing = (page) => new URL(page.url()).searchParams.get("editing");
      const headerBack = (page) =>
        page
          .locator("main")
          .getByRole("button", { name: labels[locale].App.back, exact: true })
          .first()
          .click();
      await test("Loading building keeps its heading and header Back restores the actual origin", async (page) => {
        let held = 0;
        await page.routeWebSocket(/127\.0\.0\.1:\d+\/api\//, (ws) => {
          const server = ws.connectToServer();
          const ids = new Set();
          ws.onMessage((message) => {
            const value = JSON.parse(message);
            if (value.type === "ModifyQuerySet")
              for (const q of value.modifications)
                if (
                  q.type === "Add" &&
                  q.udfPath.replace(".js:", ":") ===
                    "storageLayouts/catalogue:getStorageBuildingLayout"
                )
                  ids.add(q.queryId);
            server.send(message);
          });
          server.onMessage((message) => {
            const value = JSON.parse(message);
            if (value.type === "Transition")
              value.modifications = value.modifications.filter((q) => {
                if (!ids.has(q.queryId)) return true;
                held++;
                return false;
              });
            ws.send(JSON.stringify(value));
          });
        });
        await page.goto(base + origin);
        await page.locator(`main a[href="${building}"]`).first().click();
        await expect.poll(() => held).toBeGreaterThan(0);
        await expect(
          page.getByRole("heading", {
            level: 1,
            name: t("buildingCrumb"),
            exact: true,
          }),
        ).toBeVisible();
        await expect(page.getByTestId("panel-LOADING")).toBeVisible();
        await headerBack(page);
        await expect(page).toHaveURL(base + origin);
      });
      await test("New form Cancel consumes the task and restores locale/query/hash", async (page) => {
        await page.goto(base + origin);
        await page.getByTestId("new-building-action").click();
        await page.locator('input[name="code"]').waitFor();
        await page
          .getByRole("button", { name: t("back"), exact: true })
          .click();
        await expect(page).toHaveURL(base + origin);
      });
      await test("Native Back closes floor editing before restoring the actual catalogue origin", async (page) => {
        await openBuilding(page);
        await edit(page);
        await expect.poll(() => editing(page)).toBe("1");
        await back(page);
        await expect.poll(() => editing(page)).toBeNull();
        await back(page);
        await expect(page).toHaveURL(base + origin);
      });
      await test("Explicit Find and view consumes editing before the next native Back", async (page) => {
        await openBuilding(page);
        await edit(page);
        await page
          .getByRole("button", {
            name: t("layoutActions.task.view"),
            exact: true,
          })
          .click();
        await expect.poll(() => editing(page)).toBeNull();
        await back(page);
        await expect(page).toHaveURL(base + origin);
      });
      await test("Header Back closes offset editor then floor editor then returns to the catalogue", async (page) => {
        await openBuilding(page);
        await edit(page);
        await page
          .getByRole("button", { name: t("mapEditFloorOffset"), exact: true })
          .click();
        await page.getByLabel(t("volumeLabel"), { exact: true }).waitFor();
        await headerBack(page);
        await expect(
          page.getByLabel(t("volumeLabel"), { exact: true }),
        ).toHaveCount(0);
        await expect.poll(() => editing(page)).toBe("1");
        await headerBack(page);
        await expect.poll(() => editing(page)).toBeNull();
        await headerBack(page);
        await expect(page).toHaveURL(base + origin);
      });
      await test("Direct editor closure preserves floor/query/hash on the same building", async (page) => {
        const path = building + "?floor=1&editing=1&s4-kept=yes#map";
        await page.goto(base + path);
        await page.locator("[data-workspace-toolbar]").waitFor();
        await page
          .getByRole("button", {
            name: t("layoutActions.task.view"),
            exact: true,
          })
          .click();
        await expect.poll(() => editing(page)).toBeNull();
        expect(new URL(page.url()).searchParams.get("floor")).toBe("1");
        expect(new URL(page.url()).searchParams.get("s4-kept")).toBe("yes");
        expect(new URL(page.url()).hash).toBe("#map");
      });
      await test("Forward and refresh retain owned editor state; Back consumes it", async (page) => {
        await openBuilding(page);
        await edit(page);
        await back(page);
        await expect.poll(() => editing(page)).toBeNull();
        await page.goForward();
        await expect.poll(() => editing(page)).toBe("1");
        await page.reload();
        await page.locator("[data-workspace-toolbar]").waitFor();
        await back(page);
        await expect.poll(() => editing(page)).toBeNull();
      });
      await test("Dirty floor Back asks consent, Keep editing retains dimensions, Discard closes only editing", async (page, _record, errors) => {
        await openBuilding(page);
        await edit(page);
        const disclosure = page.getByTestId("floor-dimensions-toggle");
        if ((await disclosure.getAttribute("aria-expanded")) !== "true")
          await disclosure.click();
        await expect(disclosure).toHaveAttribute("aria-expanded", "true");
        const width = page.getByLabel(t("width"), { exact: true });
        await width.fill("19.999");
        await back(page);
        const guard = page.getByRole("dialog");
        const keep = guard.getByRole("button", {
          name: locale === "th" ? "แก้ไขต่อ" : "Keep editing",
          exact: true,
        });
        await keep.focus();
        await expect(keep).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(
          guard.getByRole("button", {
            name: locale === "th" ? "ละทิ้งการเปลี่ยนแปลง" : "Discard changes",
            exact: true,
          }),
        ).toBeFocused();
        await page.keyboard.press("Shift+Tab");
        await expect(keep).toBeFocused();
        expect(
          await keep.evaluate((element) => element.matches(":focus-visible")),
        ).toBe(true);
        if (Number(loop) >= 3) {
          const name = `floor-editor__${locale}-${viewport}-${theme}--dirty`;
          const pair = await capturePair({
            page,
            locale,
            name,
            out: dir,
            screen: {
              id: "floor-editor",
              state: "dirty-floor-dialog",
              captureState: {
                name: "dirty-floor-dialog",
                checks: [
                  { name: "dirty-guard", selector: "[role=dialog]", max: 1 },
                  {
                    name: "retained-draft",
                    selector:
                      "[data-testid=floor-dimensions-toggle] + div > div:first-child input",
                    value: "19.999",
                    max: 1,
                  },
                  {
                    name: "keep-action",
                    selector: "[role=dialog] button",
                    text: locale === "th" ? "แก้ไขต่อ" : "Keep editing",
                    exactText: true,
                    max: 1,
                  },
                ],
                forbidden: [
                  "main [aria-busy=true]",
                  "main [data-testid=panel-LOADING]",
                ],
              },
            },
            screenshotOptions: {
              path: `${dir}/${name}.png`,
              fullPage: false,
              animations: "disabled",
            },
          });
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
          runtimeCaptures.push({
            name,
            screen: "floor-editor",
            locale,
            theme,
            viewport,
            view: "dirty",
            ...pair.measurements,
            capturePair: pair,
            consoleErrors: errors,
            axe: axe.violations.map((v) => ({
              id: v.id,
              impact: v.impact,
              help: v.help,
              nodes: v.nodes.map((n) => n.target.join(" ")),
              count: v.nodes.length,
            })),
          });
        }
        await page.keyboard.press("Enter");
        await expect(width).toHaveValue("19.999");
        await page
          .getByRole("button", {
            name: t("layoutActions.task.view"),
            exact: true,
          })
          .click();
        await page
          .getByRole("dialog")
          .getByRole("button", {
            name: locale === "th" ? "ละทิ้งการเปลี่ยนแปลง" : "Discard changes",
            exact: true,
          })
          .click();
        await expect.poll(() => editing(page)).toBeNull();
        await back(page);
        await expect(page).toHaveURL(base + origin);
      });
    }
});
if (
  JSON.stringify(buildEvidence(dir)) !== JSON.stringify(build) ||
  !helperBytes.equals(readFileSync(new URL(import.meta.url)))
)
  throw Error("Build/server identity changed during runtime checks");
let previous = [];
try {
  const prior = JSON.parse(readFileSync(`${dir}/runtime-qa.json`, "utf8"));
  if (
    prior.build?.appHash !== build.appHash ||
    prior.build?.buildId !== build.buildId
  )
    throw Error("Cannot combine runtime evidence from different builds");
  previous = prior.checks;
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const combined = [
  ...previous.filter((c) => `${c.locale}-${c.viewport}` !== selected),
  ...checks,
];
writeFileSync(
  `${dir}/runtime-qa.json`,
  JSON.stringify(
    {
      sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], {
        encoding: "utf8",
      }).trim(),
      build,
      helperSha256,
      checks: combined,
      passed: combined.filter((c) => c.passed).length,
      total: combined.length,
      expectedTotal: 32,
      workflowWriteActionsExercised: 0,
      limits: [
        "Admin persona only",
        "Chromium phone emulation is not physical keyboard/device testing",
        "These cases do not verify pending or successful writes; separate runtime-write reports are required for completion coverage",
        "No save action is exercised; this is not a transport-wide mutation count or proof of backend quiescence. Crons and scheduled writes are not measured.",
      ],
    },
    null,
    2,
  ) + "\n",
);
if (runtimeCaptures.length) {
  const path = `${dir}/captures.json`;
  const captures = JSON.parse(readFileSync(path, "utf8"));
  const names = new Set(runtimeCaptures.map((r) => r.name));
  captures.results = [
    ...captures.results.filter((r) => !names.has(r.name)),
    ...runtimeCaptures,
  ];
  writeFileSync(path, JSON.stringify(captures, null, 2) + "\n");
}
if (checks.some((c) => !c.passed)) process.exitCode = 1;
