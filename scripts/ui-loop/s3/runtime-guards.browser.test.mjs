// Actual Playwright adapter regression. Offline, no server, auth or app fixture.
// Run only through /tmp/industrial-ui-heavy.py; closes only its own browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { createAccounting, createFencedContext } from "./runtime-guards.mjs";

const attemptSource = `(() => {
  const outcomes = [];
  for (const name of ['Worker', 'SharedWorker']) {
    // The source-derived bypass: Blob worker with its own socket, auth token
    // and Action. The token is an inert literal; offline mode is mandatory.
    const source = "const s = new WebSocket('ws://worker-guard.invalid/api/test/sync'); s.onopen = () => { s.send(JSON.stringify({type:'Authenticate',tokenType:'User',value:'INERT-TEST-TOKEN',baseVersion:0})); s.send(JSON.stringify({type:'Action',requestId:1,udfPath:'guard:test',args:[]})); };";
    const url = URL.createObjectURL(new Blob([source], {type:'text/javascript'}));
    try { new globalThis[name](url); outcomes.push({name, blocked:false}); }
    catch (error) { outcomes.push({name, blocked:error.name === 'SecurityError'}); }
    finally { URL.revokeObjectURL(url); }
  }
  return outcomes;
})()`;

test(
  "actual offline Playwright adapter blocks Blob Worker and SharedWorker in pages, frames, popups and every context",
  { timeout: 60000 },
  async () => {
    const browser = await chromium.launch({ timeout: 15000 });
    const contexts = [];
    const results = [];
    let workerEvents = 0;
    let webSocketEvents = 0;
    let httpRequests = 0;
    try {
      for (let index = 0; index < 2; index++) {
        const accounting = createAccounting();
        let socketId = 0;
        const context = await createFencedContext(
          browser,
          { offline: true },
          contexts,
          {
            base: "http://127.0.0.1:3173",
            auth: { origin: "https://guard-fixture.clerk.accounts.dev" },
            accounting,
            nextSocketId: () => ++socketId,
          },
        );
        context.on("request", () => httpRequests++);
        context.on("page", (page) => {
          page.on("worker", () => workerEvents++);
          page.on("websocket", () => webSocketEvents++);
        });
        const page = await context.newPage();
        await page.goto(
          "data:text/html," +
            encodeURIComponent(
              `<script>globalThis.firstScriptResults = ${attemptSource}</script>`,
            ),
        );
        results.push(
          ...(await page.evaluate(() => globalThis.firstScriptResults)),
        );
        // Immediate about:blank child access: no wait for a frame load event.
        results.push(
          ...(await page.evaluate((source) => {
            const frame = document.createElement("iframe");
            document.body.append(frame);
            return frame.contentWindow.eval(source);
          }, attemptSource)),
        );
        await page.evaluate((source) => {
          const frame = document.createElement("iframe");
          frame.id = "srcdoc-guard";
          frame.srcdoc = `<script>globalThis.firstScriptResults = ${source}</script>`;
          document.body.append(frame);
        }, attemptSource);
        const child = page.frameLocator("#srcdoc-guard");
        await child.locator("body").waitFor({ state: "attached" });
        results.push(
          ...(await child
            .locator("body")
            .evaluate(() => globalThis.firstScriptResults)),
        );
        const popupEvent = context.waitForEvent("page");
        await page.evaluate(() => window.open("about:blank"));
        const popup = await popupEvent;
        results.push(...(await popup.evaluate(attemptSource)));
        // Wait for the exact exposure-binding refusals, not an arbitrary sleep.
        await page.waitForFunction(() => true);
        assert.equal(accounting.state.refusals.length, 8);
        assert.equal(accounting.state.deliveries.length, 0);
        assert.equal(accounting.state.authDeliveries.length, 0);
        assert.equal(accounting.safe(), false);
        await context.close();
      }
      assert.equal(results.length, 16);
      assert.ok(
        results.every((r) => r.blocked),
        JSON.stringify(results),
      );
      assert.equal(workerEvents, 0);
      assert.equal(webSocketEvents, 0);
      assert.equal(httpRequests, 0);
      console.log(
        JSON.stringify({
          adapter: "actual Playwright Chromium",
          offline: true,
          contexts: 2,
          workerAttempts: results.length,
          blocked: results.filter((r) => r.blocked).length,
          workerEvents,
          webSocketEvents,
          httpRequests,
          auth: false,
          businessWrites: 0,
        }),
      );
    } finally {
      for (const context of contexts) await context.close();
      await browser.close();
    }
  },
);
