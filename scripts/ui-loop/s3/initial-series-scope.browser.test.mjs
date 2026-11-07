import { loadInitialSeriesPlan, initialBatch } from "./initial-state-plan.mjs";
// Credential-free Chromium: exact 9 contexts/10 documents, owned adapter/drain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromium } from "@playwright/test";
import { writeFileSync, mkdirSync } from "node:fs";
import { createUnitsCardsAllocation } from "./units-cards-plan.mjs";
import {
  createCompatibilityDocuments,
  createUnitsCardsDocuments,
} from "./document-budget.mjs";
import { createAccounting, createFencedContext } from "./runtime-guards.mjs";
import { createScopedAuthDrains } from "./context-drain.mjs";
import { closeOwnedRuntime } from "./session-teardown.mjs";
for (const batchNumber of [2, 9])
  test(
    `actual Chromium initial series batch ${batchNumber} preserves exact query/ID entries and scoped drain ceilings; reload refuses`,
    { timeout: 60000 },
    async () => {
      const requests = [];
      const server = createServer((req, res) => {
        assert.equal(req.method, "GET");
        assert.equal(req.headers.cookie, undefined);
        assert.equal(req.headers.authorization, undefined);
        requests.push(req.url);
        res.writeHead(200, { "content-type": "text/html" });
        res.end(
          "<!doctype html><title>Offline units-cards</title><main>Fixture</main>",
        );
      });
      await new Promise((r) => server.listen(0, "127.0.0.1", r));
      const base = `http://127.0.0.1:${server.address().port}`,
        browser = await chromium.launch(),
        contexts = [],
        accounting = createAccounting(),
        plan = initialBatch(loadInitialSeriesPlan(), batchNumber),
        allocation = createUnitsCardsAllocation(plan, accounting),
        drains = createScopedAuthDrains(accounting, () => {}, plan),
        auth = { origin: "https://offline.invalid" },
        records = [];
      let closed = false;
      const out = `output/ui-loop/s3/loop-5/initial-series/batch-${batchNumber}-offline-${Date.now()}.json`;
      try {
        for (const shot of [null, ...plan.shots]) {
          const role = shot?.role ?? "bootstrap",
            options = shot
              ? {
                  viewport: { width: shot.width, height: shot.height },
                  deviceScaleFactor: shot.deviceScaleFactor,
                  colorScheme: shot.theme,
                  locale: shot.locale === "th" ? "th-TH" : "en-US",
                  timezoneId: "Asia/Bangkok",
                  reducedMotion: "reduce",
                }
              : {};
          allocation.allocate(role, options);
          const scope = drains.createScope(),
            documents = shot
              ? createUnitsCardsDocuments(base, accounting, auth, plan, role)
              : createCompatibilityDocuments(base, accounting, auth);
          const ctx = await createFencedContext(browser, options, contexts, {
            base,
            auth,
            documents,
            accounting: scope.accounting,
            authDrain: scope.drain,
            nextSocketId: () => assert.fail("No sockets"),
          });
          drains.bind(scope, ctx);
          const page = await ctx.newPage();
          allocation.own(role, page);
          documents.own(page);
          await page.goto(base + (shot?.path ?? "/th/sign-in"));
          assert.equal(
            await page.evaluate(() => globalThis.__s3DocumentReady),
            true,
          );
          if (!shot) {
            await page.goto(base + "/th/finished-goods");
            assert.equal(
              await page.evaluate(() => globalThis.__s3DocumentReady),
              true,
            );
          }
          assert.equal(documents.summary().admitted, shot ? 1 : 2);
          if (shot)
            assert.equal(
              await page.evaluate(() => location.href),
              base + shot.path,
            );
          records.push({ role, ...documents.summary() });
          if (shot === plan.shots.at(-1)) {
            assert.deepEqual(allocation.summary(), {
              contexts: plan.contexts,
              pages: plan.contexts,
            });
            assert.equal(
              records.reduce((n, r) => n + r.admitted, 0),
              plan.documents,
            );
            assert.equal(accounting.state.refusals.length, 0);
            await page.reload();
            assert.equal(
              await page.evaluate(() => globalThis.__s3DocumentReady),
              false,
            );
            assert.equal(documents.summary().admitted, 1);
            assert.equal(accounting.state.refusals.length, 1);
            await assert.rejects(drains.close(ctx));
          } else await drains.close(ctx);
          assert.equal(page.isClosed(), true);
          assert.equal(accounting.state.authFrozen, false);
        }
        assert.throws(() => allocation.allocate("extra"));
      } finally {
        await closeOwnedRuntime({
          contexts,
          browser,
          ownedAuth: { close: async () => [] },
          accounting,
          authDrain: drains,
          beforeBrowserClose: () => {},
        });
        server.closeAllConnections();
        await new Promise((r) => server.close(r));
        closed =
          contexts.every((c) => c.pages().length === 0) &&
          !browser.isConnected();
        mkdirSync("output/ui-loop/s3/loop-5/initial-series", {
          recursive: true,
        });
        writeFileSync(
          out,
          JSON.stringify(
            {
              kind: "credential-free local fixed-series allocation/drain; intentional final reload refusal",
              batchNumber,
              records,
              allocation: allocation.summary(),
              drains: drains.summary(),
              requests: requests.length,
              refusals: accounting.state.refusals.length,
              uncertainties: accounting.state.uncertainties.length,
              authDeliveries: accounting.state.authDeliveries.length,
              businessWrites: accounting.state.deliveries.length,
              closed,
            },
            null,
            2,
          ) + "\n",
        );
        console.log(out);
      }
      assert.equal(closed, true);
      assert.equal(accounting.state.authDeliveries.length, 0);
      assert.equal(accounting.state.deliveries.length, 0);
      assert.equal(accounting.state.uncertainties.length, 0);
    },
  );
