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
    catch (error) {
      const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
      let overwriteFailed = false, redefineFailed = false;
      try { (() => { 'use strict'; globalThis[name] = function() {}; })(); }
      catch (e) { overwriteFailed = e.name === 'TypeError'; }
      try { Object.defineProperty(globalThis, name, {value:function(){}}); }
      catch (e) { redefineFailed = e.name === 'TypeError'; }
      outcomes.push({name, blocked:error.name === 'TypeError',
        unavailable: typeof globalThis[name] === 'undefined',
        immutable: descriptor.value === undefined && descriptor.writable === false && descriptor.configurable === false,
        overwriteFailed, redefineFailed});
    }
    finally { URL.revokeObjectURL(url); }
  }
  return outcomes;
})()`;

test(
  "actual offline Playwright adapter makes Worker and SharedWorker immutably unavailable in pages, frames, popups and every context",
  { timeout: 60000 },
  async () => {
    const browser = await chromium.launch({ timeout: 15000 });
    const contexts = [];
    const results = [];
    let workerEvents = 0;
    let serviceWorkerEvents = 0;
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
        context.on("serviceworker", () => serviceWorkerEvents++);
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
        const fallback = await page.evaluate(async () => {
          const timerWorker =
            typeof Worker === "undefined" ? null : new Worker("never");
          return (
            timerWorker === null &&
            (await new Promise((resolve) => setTimeout(() => resolve(true), 0)))
          );
        });
        assert.equal(fallback, true);
        // No synthetic refusal: SDK typeof feature detection takes the timer fallback.
        await page.waitForFunction(() => true);
        assert.equal(accounting.state.refusals.length, 0);
        assert.equal(accounting.state.deliveries.length, 0);
        assert.equal(accounting.state.authDeliveries.length, 0);
        assert.equal(accounting.safe(), false);
        await context.close();
      }
      assert.equal(results.length, 16);
      assert.ok(
        results.every(
          (r) =>
            r.blocked &&
            r.unavailable &&
            r.immutable &&
            r.overwriteFailed &&
            r.redefineFailed,
        ),
        JSON.stringify(results),
      );
      assert.equal(workerEvents, 0);
      assert.equal(serviceWorkerEvents, 0);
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
          serviceWorkerEvents,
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

test(
  "actual committed main-frame documents bind the two-document compatibility touch budget",
  { timeout: 60000 },
  async () => {
    const { createServer } = await import("node:http");
    const { createCompatibilityDocuments } =
      await import("./document-budget.mjs");
    const server = createServer((request, response) => {
      assert.equal(request.method, "GET");
      response.writeHead(200, { "content-type": "text/html" });
      response.end(
        "<!doctype html><body>Disposable document budget fixture</body>",
      );
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const browser = await chromium.launch();
    const contexts = [];
    const accounting = createAccounting();
    const documents = createCompatibilityDocuments(base, accounting);
    try {
      const context = await createFencedContext(browser, {}, contexts, {
        base,
        auth: { origin: "https://fake.clerk.accounts.dev" },
        accounting,
        documents,
        nextSocketId: () => 1,
      });
      const page = await context.newPage();
      documents.own(page);
      await page.goto(base + "/th/sign-in");
      assert.equal(
        await page.evaluate(() => globalThis.__s3DocumentReady),
        true,
      );
      const first = await documents.capture({ frame: () => page.mainFrame() });
      assert.equal(await documents.verify(first), true);
      documents.consume(first);
      const cacheView = await documents.capture(
        { frame: () => page.mainFrame() },
        { purpose: "cache" },
      );
      assert.equal(cacheView.matchesUrl(base + "/th/sign-in"), true);
      assert.equal(cacheView.signIn(), true);
      assert.equal(await documents.verify(cacheView), true);
      const tokenView = await documents.capture(
        { frame: () => page.mainFrame() },
        { purpose: "tokens" },
      );
      assert.ok(["focused", "visible", "hidden"].includes(tokenView.tabState));
      assert.equal(await documents.verify(tokenView), true);
      await page.evaluate(() => history.replaceState({}, "", "?changed=fake"));
      assert.equal(await documents.verify(cacheView), false);
      assert.equal(await documents.verify(tokenView), false);
      await page.evaluate(() => history.replaceState({}, "", "/th/sign-in"));
      assert.equal(
        await documents.capture({ frame: () => page.mainFrame() }),
        undefined,
      );
      await page.evaluate(() => {
        const f = document.createElement("iframe");
        f.srcdoc = "<body>subframe</body>";
        document.body.append(f);
      });
      await page.frameLocator("iframe").locator("body").waitFor();
      const child = page.frames().find((f) => f !== page.mainFrame());
      assert.equal(await documents.capture({ frame: () => child }), undefined);
      assert.equal(documents.summary().admitted, 1);
      // A same-document URL change cannot admit another document or reset its cap.
      await page.evaluate(() =>
        history.pushState({}, "", "/th/finished-goods"),
      );
      assert.equal(documents.summary().admitted, 1);
      assert.equal(
        await documents.capture({ frame: () => page.mainFrame() }),
        undefined,
      );
      const diagnostic = await documents.diagnose({
        frame: () => page.mainFrame(),
        url: () => base + "/th/finished-goods",
      });
      assert.equal(diagnostic.currentPathClass, "/th/finished-goods");
      assert.equal(diagnostic.recordPathClass, "/th/sign-in");
      assert.equal(diagnostic.currentOriginMatches, true);
      assert.equal(diagnostic.expectedDestinationMatches, true);
      assert.equal(diagnostic.immutableDocumentTokenMatch, true);
      assert.equal(diagnostic.documentReady, true);
      assert.equal(diagnostic.documentAdmitted, true);
      assert.equal(diagnostic.stickyRefusal, false);
      assert.equal(diagnostic.sdk.documentTokenMatches, true);
      assert.equal(
        diagnostic.navigationHistory.firstSameDocumentTransition.pathClass,
        "/th/finished-goods",
      );
      assert.equal(
        diagnostic.navigationHistory.firstSameDocumentTransition.sameDocument,
        true,
      );
      await page.evaluate(() => {
        for (let i = 0; i < 20; i++)
          history.pushState(
            {},
            "",
            "/PRIVATE_DYNAMIC_ID?secret=FAKE_SECRET#SECRET",
          );
      });
      const redacted = await documents.diagnose({
        frame: () => page.mainFrame(),
        url: () => base + "/PRIVATE_DYNAMIC_ID?secret=FAKE_SECRET#SECRET",
      });
      assert.equal(redacted.currentPathClass, "[redacted]");
      assert.equal(redacted.expectedDestinationMatches, false);
      assert.equal(redacted.navigationHistory.events.length, 12);
      assert.equal(
        redacted.navigationHistory.firstSameDocumentTransition.pathClass,
        "/th/finished-goods",
      );
      assert.ok(!JSON.stringify(redacted).includes("PRIVATE_DYNAMIC_ID"));
      assert.ok(!JSON.stringify(redacted).includes("FAKE_SECRET"));
      await page.evaluate(() =>
        history.replaceState({}, "", "/th/finished-goods"),
      );
      await page.reload();
      assert.equal(
        await page.evaluate(() => globalThis.__s3DocumentReady),
        true,
      );
      const second = await documents.capture({ frame: () => page.mainFrame() });
      assert.equal(await documents.verify(second), true);
      documents.consume(second);
      assert.equal(documents.summary().touches, 2);
      await page.reload();
      assert.equal(
        await page.evaluate(() => globalThis.__s3DocumentReady),
        false,
      );
      assert.equal(
        await documents.capture({ frame: () => page.mainFrame() }),
        undefined,
      );
      assert.equal(documents.summary().admitted, 2);
      assert.equal(accounting.state.refusals.length, 1);
      assert.equal(accounting.state.authDeliveries.length, 0);
      assert.equal(accounting.state.deliveries.length, 0);
      console.log(
        JSON.stringify({
          adapter: "actual Playwright Chromium",
          operation: "document-budget",
          ...documents.summary(),
          auth: false,
          deliveredAuthWrites: 0,
          businessWrites: 0,
          expectedRefusals: 1,
        }),
      );
    } finally {
      for (const context of contexts) await context.close();
      await browser.close();
      await new Promise((resolve) => server.close(resolve));
    }
  },
);
