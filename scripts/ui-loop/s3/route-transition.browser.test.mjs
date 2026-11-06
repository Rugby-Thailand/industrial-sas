import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromium } from "@playwright/test";
import { createAccounting, createFencedContext } from "./runtime-guards.mjs";
import { createCompatibilityDocuments } from "./document-budget.mjs";

test(
  "actual offline Chromium consumes two planned phases in one immutable document and rejects reload or third route",
  { timeout: 60000 },
  async () => {
    let localGets = 0;
    const server = createServer((request, response) => {
      assert.equal(request.method, "GET");
      localGets++;
      response.writeHead(200, { "content-type": "text/html" });
      response.end("<!doctype html><body>Offline finite route fixture</body>");
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const browser = await chromium.launch();
    const contexts = [];
    try {
      for (const invalid of ["reload", "third-path"]) {
        const accounting = createAccounting();
        const auth = {
          origin: "https://fake.clerk.accounts.dev",
          sessionId: "sess_owned",
          durableSessionId: "sess_owned",
          orgId: "FAKE_ORG",
        };
        const documents = createCompatibilityDocuments(base, accounting, auth);
        const context = await createFencedContext(browser, {}, contexts, {
          base,
          auth,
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
        const before = await page.evaluate(() => globalThis.__s3DocumentToken);
        const request = { frame: () => page.mainFrame() };
        const env = await documents.capture(request);
        documents.consume(env);
        await page.evaluate(() => {
          const owned = {
            id: "sess_owned",
            lastActiveOrganizationId: "FAKE_ORG",
            lastActiveToken: { getRawString: () => "FAKE_JWT" },
          };
          globalThis.Clerk = {
            session: owned,
            client: { sessions: [owned] },
            __internal_environment: { authConfig: { sessionMinter: true } },
          };
          history.pushState({}, "", "/th/finished-goods");
        });
        const capture = () =>
          documents.capture(request, {
            purpose: "tokens",
            sessionId: "sess_owned",
            orgId: "FAKE_ORG",
            suppliedToken: "FAKE_JWT",
          });
        const [one, two] = await Promise.all([capture(), capture()]);
        assert.ok(one);
        assert.ok(two);
        assert.equal(await documents.verify(one), true);
        assert.equal(await documents.verify(two), true);
        assert.equal(
          await page.evaluate(() => globalThis.__s3DocumentToken),
          before,
        );
        assert.equal(documents.summary().admitted, 1);
        assert.equal(documents.summary().routePhasesConsumed, 2);
        assert.equal(documents.summary().transitionKind, "same-document");
        assert.equal(documents.summary().touches, 1);
        assert.equal(await documents.capture(request), undefined);
        assert.equal(accounting.state.refusals.length, 0);
        if (invalid === "reload") {
          await page.reload();
          assert.equal(
            await page.evaluate(() => globalThis.__s3DocumentReady),
            false,
          );
          assert.notEqual(
            await page.evaluate(() => globalThis.__s3DocumentToken),
            before,
          );
        } else {
          await page.evaluate(() =>
            history.pushState({}, "", "/th/master-data/storage-layouts"),
          );
          await page.evaluate(() =>
            history.replaceState({}, "", "/th/finished-goods"),
          );
        }
        assert.equal(await capture(), undefined);
        assert.equal(await documents.verify(one), false);
        assert.ok(accounting.state.refusals.length > 0);
        assert.equal(documents.summary().admitted, 1);
        assert.equal(documents.summary().routePhasesConsumed, 2);
        assert.equal(accounting.state.authDeliveries.length, 0);
        assert.equal(accounting.state.deliveries.length, 0);
        await context.close();
      }
      console.log(
        JSON.stringify({
          adapter: "actual Chromium",
          fakeSdkOnly: true,
          localGets,
          spaDocumentAdmissions: 1,
          routePhasesConsumed: 2,
          concurrentCapabilities: 2,
          environmentTouches: 1,
          reloadAndThirdRouteRefused: true,
          authCalls: 0,
          businessWrites: 0,
        }),
      );
    } finally {
      for (const context of contexts) await context.close();
      await browser.close();
      await new Promise((resolve) => server.close(resolve));
    }
  },
);
