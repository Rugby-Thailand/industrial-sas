// Credential-free local server only. No Clerk, app3173, backend or fixture writes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromium } from "@playwright/test";
import { createAccounting, createFencedContext } from "./runtime-guards.mjs";
import { createScopedAuthDrains } from "./context-drain.mjs";
import { createFocusDocuments } from "./document-budget.mjs";
import { loadFocusPlan } from "./focus-plan.mjs";
import { closeOwnedRuntime } from "./session-teardown.mjs";
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
test(
  "actual Chromium exact packing scopes keep sibling live during delayed routed response drain; reload never re-admits",
  { timeout: 30000 },
  async () => {
    const received = deferred(),
      release = deferred(),
      connections = new Set();
    let requests = 0;
    const server = createServer(async (req, res) => {
      assert.equal(req.method, "GET");
      assert.equal(req.headers.cookie, undefined);
      assert.equal(req.headers.authorization, undefined);
      requests++;
      if (req.url === "/delay") {
        received.resolve();
        await release.promise;
      }
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<!doctype html><title>Offline scope</title>");
    });
    server.on("connection", (socket) => {
      connections.add(socket);
      socket.on("close", () => connections.delete(socket));
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${server.address().port}`,
      browser = await chromium.launch(),
      contexts = [],
      accounting = createAccounting(),
      drains = createScopedAuthDrains(accounting),
      plan = loadFocusPlan();
    const auth = { origin: "https://offline.invalid" };
    let cleaned = false;
    try {
      const records = [];
      for (const locale of ["th", "en"]) {
        const scope = drains.createScope();
        const documents = createFocusDocuments(
          base,
          accounting,
          auth,
          plan,
          locale,
        );
        const context = await createFencedContext(browser, {}, contexts, {
          base,
          auth,
          documents,
          accounting: scope.accounting,
          authDrain: scope.drain,
          nextSocketId: () => assert.fail("No sockets"),
        });
        drains.bind(scope, context);
        const page = await context.newPage();
        documents.own(page);
        await page.goto(base + plan.paths[locale]);
        assert.equal(
          await page.evaluate(() => globalThis.__s3DocumentReady),
          true,
        );
        const token = await page.evaluate(() => globalThis.__s3DocumentToken);
        for (const width of plan.widths) {
          await page.setViewportSize({ width, height: 844 });
          assert.equal(
            await page.evaluate(() => globalThis.__s3DocumentToken),
            token,
          );
        }
        assert.equal(documents.summary().admitted, 1);
        records.push({ scope, documents, context, page });
      }
      const [a, b] = records;
      const pending = a.page
        .evaluate(() => fetch("/delay").then((r) => r.text()))
        .catch(() => null);
      await received.promise;
      const closing = drains.close(a.context);
      await Promise.resolve();
      assert.equal(a.page.isClosed(), false);
      assert.equal(accounting.state.authFrozen, false);
      assert.equal(
        await b.page.evaluate(() => fetch("/sibling").then((r) => r.status)),
        200,
      );
      // Fake accounting only: proves the sibling auth delivery boundary remains open.
      const fake = b.scope.accounting.authStart("fake-offline-auth");
      b.scope.accounting.authRespond(fake, 200);
      assert.throws(() => a.scope.accounting.authStart("fake-offline-auth"));
      release.resolve();
      await pending;
      await closing;
      assert.equal(a.page.isClosed(), true);
      assert.equal(b.page.isClosed(), false);
      assert.equal(
        await b.page.evaluate(() => fetch("/still-live").then((r) => r.status)),
        200,
      );
      await b.page.reload();
      assert.equal(
        await b.page.evaluate(() => globalThis.__s3DocumentReady),
        false,
      );
      assert.equal(b.documents.summary().admitted, 1);
      assert.ok(accounting.state.refusals.length > 0);
      await closeOwnedRuntime({
        contexts,
        browser,
        accounting,
        authDrain: drains,
        ownedAuth: {
          close: async () => {
            cleaned = true;
            return [];
          },
        },
      });
      assert.equal(cleaned, true);
      assert.equal(drains.summary().pendingHandlers, 0);
      assert.equal(accounting.safe(), false);
      console.log(
        JSON.stringify({
          localOnly: true,
          backendCalls: 0,
          clerkCalls: 0,
          businessWrites: 0,
          localGetRequests: requests,
          siblingSurvivedScopedClose: true,
          sameTokenAcrossResizes: true,
          reloadRefused: true,
          cleanupReached: cleaned,
          pendingHandlers: drains.summary().pendingHandlers,
        }),
      );
    } finally {
      release.resolve();
      await browser.close();
      for (const s of connections) s.destroy();
      await new Promise((r) => server.close(r));
    }
  },
);
