// Only called within root's snapshot window, reusing the runner's owned session.
// Mirrors the established capture harness's pixels, ARIA and axe settings.
import { expect } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

export async function captureReserved({
  browser,
  context,
  base,
  unitId,
  dir,
  provenance,
}) {
  const out = `${dir}/reserved-captures`;
  mkdirSync(out, { recursive: true });
  const auth = await context.storageState();
  const axeSource = readFileSync(
    createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
    "utf8",
  );
  const results = [];
  for (const screen of [
    "fg-pallet-reserved-resolved",
    "fg-destination-denied",
    "fg-destination-manual",
  ])
    for (const [locale, theme] of [
      ["th", "light"],
      ["en", "dark"],
    ])
      for (const viewport of ["mobile", "desktop"]) {
        const name = `${screen}__${locale}-${viewport}-${theme}`;
        const ctx = await browser.newContext({
          storageState: auth,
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
        const result = {
          name,
          screen,
          locale,
          theme,
          viewport,
          consoleErrors: [],
        };
        try {
          const page = await ctx.newPage();
          page.on("console", (m) => {
            if (m.type() === "error")
              result.consoleErrors.push(m.text().slice(0, 400));
          });
          page.on("pageerror", (e) =>
            result.consoleErrors.push(`pageerror: ${e.message}`),
          );
          await page.routeWebSocket(
            /(?:127\.0\.0\.1|localhost):3370\/api\//,
            (ws) => {
              const server = ws.connectToServer();
              ws.onMessage((message) => {
                if (JSON.parse(message).type === "Mutation") {
                  result.error =
                    "Supplemental capture refused an unexpected mutation";
                  ws.close();
                } else server.send(message);
              });
              server.onMessage((message) => ws.send(message));
            },
          );
          if (screen === "fg-destination-denied")
            await ctx.addInitScript(() =>
              Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
                value: () =>
                  Promise.reject(new DOMException("Denied", "NotAllowedError")),
              }),
            );
          await page.goto(`${base}/${locale}/finished-goods/pallets/${unitId}`);
          const start = page.getByRole("button", {
            name: locale === "en" ? "Start camera" : "เปิดกล้อง",
            exact: true,
          });
          await expect(start).toBeVisible({ timeout: 30000 });
          if (screen === "fg-destination-denied") {
            await start.click();
            const messages = JSON.parse(
              readFileSync(`messages/${locale}.json`, "utf8"),
            );
            await expect(
              page
                .getByRole("alert")
                .filter({ hasText: messages.JobScan.cameraPermission }),
            ).toBeVisible();
          }
          if (screen !== "fg-pallet-reserved-resolved")
            await page
              .locator("main input[placeholder]")
              .first()
              .scrollIntoViewIfNeeded();
          await page.evaluate(() => document.fonts.ready);
          await page.mouse.move(0, 0);
          result.url = page.url().replace(base, "");
          result.overflowPx = await page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth,
          );
          await page.screenshot({
            path: `${out}/${name}.png`,
            animations: "disabled",
          });
          writeFileSync(
            `${out}/${name}.aria.yml`,
            await page.locator("body").ariaSnapshot(),
          );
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
          result.axe = axe.violations.map((v) => ({
            id: v.id,
            impact: v.impact,
            help: v.help,
            nodes: v.nodes.slice(0, 5).map((n) => n.target.join(" ")),
            count: v.nodes.length,
          }));
        } catch (error) {
          result.error = String(error.message).replace(
            /__clerk_ticket=[^&\s]+/g,
            "__clerk_ticket=[redacted]",
          );
        } finally {
          await ctx.close();
          results.push(result);
          writeFileSync(
            `${out}/captures.json`,
            JSON.stringify(
              { ...provenance, capturedAt: new Date().toISOString(), results },
              null,
              2,
            ) + "\n",
          );
        }
      }
  const problems = results.filter(
    (r) =>
      r.error ||
      r.overflowPx > 0 ||
      r.consoleErrors.length ||
      r.axe?.some((v) => ["serious", "critical"].includes(v.impact)),
  );
  if (problems.length)
    throw Error(
      `Reserved capture health failed: ${problems.map((p) => p.name).join(", ")}`,
    );
  return { out, count: results.length, contextsClosed: true };
}
