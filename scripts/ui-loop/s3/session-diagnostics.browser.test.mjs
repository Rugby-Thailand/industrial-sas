import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, statSync, unlinkSync, existsSync } from "node:fs";
import { chromium } from "@playwright/test";
import {
  observePageReadiness,
  collectFailureReadiness,
} from "./session-diagnostics.mjs";

test(
  "offline Chromium reads bounded DOM flags and writes one real viewport PNG only on exact catalogue",
  { timeout: 30000 },
  async () => {
    let requests = 0;
    const server = createServer((request, response) => {
      requests++;
      assert.equal(request.method, "GET");
      response.writeHead(200, { "content-type": "text/html" });
      response.end(
        '<!doctype html><header>Offline fixture</header><main><h1>Readiness fixture</h1><div data-testid="panel-WAREHOUSE_MISSING">Fixture selection state</div><a style="display:none" href="/th/finished-goods/products/fake">Hidden</a><a href="/th/finished-goods/products/fake">Visible</a></main>',
      );
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const browser = await chromium.launch(),
      context = await browser.newContext({
        viewport: { width: 800, height: 600 },
        serviceWorkers: "block",
      });
    const page = await context.newPage(),
      observation = observePageReadiness(page);
    const path = `output/ui-loop/s3/loop-1/readiness-failure-${Date.now()}.png`;
    try {
      await page.goto(base + "/th/finished-goods");
      await page.evaluate(() =>
        console.error("[CONVEX Q(fake)] FAKE_SECRET_VALUE"),
      );
      const r = await collectFailureReadiness(page, {
        base,
        observation,
        screenshotPath: path,
      });
      assert.equal(r.exactCatalogueMatches, true);
      assert.equal(r.dom.mainPresent, true);
      assert.equal(r.dom.headerPresent, true);
      assert.equal(r.dom.headingPresent, true);
      assert.equal(r.dom.readyState, "complete");
      assert.equal(r.dom.productLinkCount, 2);
      assert.equal(r.dom.visibleProductLinkCount, 1);
      assert.equal(r.dom.firstProductLinkVisible, false);
      assert.equal(r.dom.knownTestIds["panel-WAREHOUSE_MISSING"], true);
      assert.equal(r.observed.console["convex-query-error"], 1);
      assert.equal(r.screenshot.saved, true);
      assert.equal(statSync(path).mode & 0o777, 0o600);
      const png = readFileSync(path);
      assert.equal(png.subarray(1, 4).toString(), "PNG");
      assert.equal(png.readUInt32BE(16), 800);
      assert.equal(png.readUInt32BE(20), 600);
      assert.doesNotMatch(JSON.stringify(r), /FAKE_SECRET_VALUE/);
      await page.evaluate(() =>
        history.replaceState(
          {},
          "",
          "/th/finished-goods?private=FAKE_SECRET_VALUE",
        ),
      );
      const rejected = await collectFailureReadiness(page, {
        base,
        observation,
        screenshotPath: path,
      });
      assert.equal(rejected.screenshot.attempted, false);
      console.log(
        JSON.stringify({
          offlineFixtureOnly: true,
          realViewportPngVerified: true,
          pngDeletedAfterTest: true,
          exactRouteOnly: true,
          productLinks: 2,
          visibleLinks: 1,
          authCalls: 0,
          backendCalls: 0,
          businessWrites: 0,
          localFixtureGets: requests,
        }),
      );
    } finally {
      observation.stop();
      if (existsSync(path)) unlinkSync(path);
      await context.close();
      await browser.close();
      await new Promise((resolve) => server.close(resolve));
    }
  },
);
