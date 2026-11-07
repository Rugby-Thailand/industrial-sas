// Disposable HTTP only, no Clerk/backend/auth. Fake SDK objects, no credentials.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { chromium } from "@playwright/test";
import { createAccounting, createFencedContext } from "./runtime-guards.mjs";
import { createUnitsCardsDocuments } from "./document-budget.mjs";
import { loadSetupBatch } from "./setup-series-plan.mjs";
import {
  prepareLocalState,
  localStateCheckpoint,
} from "./setup-local-state.mjs";
const sdk = () => {
  const session = { id: "fake-session", lastActiveOrganizationId: "fake-org" };
  globalThis.Clerk = { session, client: { sessions: [session] } };
};
async function fixture(run) {
  const server = createServer((_, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(
      "<!doctype html><html><body><main><h1>Disposable fixture</h1></main></body></html>",
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const contexts = [];
  try {
    await run({ base, browser, contexts });
  } finally {
    for (const c of contexts) await c.close();
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}
test(
  "Chromium exact owned draft failure, absent lease and preference restoration do not touch unrelated keys",
  { timeout: 60000 },
  () =>
    fixture(async ({ base, browser, contexts }) => {
      for (const failWrite of [false, true]) {
        const accounting = createAccounting();
        const ctx = await createFencedContext(browser, {}, contexts, {
          base,
          auth: { origin: "https://fake.clerk.accounts.dev" },
          accounting,
          nextSocketId: () => 1,
        });
        await ctx.addInitScript(() => {
          localStorage.setItem("unrelated", "keep");
          sessionStorage.setItem("exact-preference", "prior");
        });
        await prepareLocalState(ctx, {
          base,
          entries: failWrite
            ? [
                {
                  area: "local",
                  intent: "draft",
                  key: "fg-product:fake:fake:new",
                },
              ]
            : [
                {
                  area: "local",
                  intent: "draft",
                  key: "fg-product:fake:fake:new",
                },
                {
                  area: "session",
                  intent: "preference",
                  key: "exact-preference",
                },
              ],
          failWrite,
        });
        const page = await ctx.newPage();
        await page.goto(base);
        const result = await page.evaluate(() => {
          let failed = false;
          try {
            localStorage.setItem("fg-product:fake:fake:new", "owned");
          } catch (e) {
            failed = e.name === "QuotaExceededError";
          }
          return failed;
        });
        assert.equal(result, failWrite);
        if (!failWrite)
          await page.evaluate(() =>
            sessionStorage.setItem("exact-preference", "changed"),
          );
        const r = await localStateCheckpoint(page, true);
        assert.ok(r.closed);
        assert.ok(r.entries.every((e) => e.restored));
        assert.equal(r.entries[0].failedWrites, failWrite ? 1 : 0);
        assert.equal(
          await page.evaluate(() => localStorage.getItem("unrelated")),
          "keep",
        );
        assert.equal(
          await page.evaluate(() => sessionStorage.getItem("exact-preference")),
          "prior",
        );
        assert.equal(accounting.state.deliveries.length, 0);
        assert.equal(accounting.state.refusals.length, 0);
        await ctx.close();
      }
    }),
);
test(
  "Chromium actual same-document route preserves token/admission and refuses later reload",
  { timeout: 60000 },
  () =>
    fixture(async ({ base, browser, contexts }) => {
      const plan = loadSetupBatch(10),
        shot = plan.shots[0],
        accounting = createAccounting(),
        auth = {
          origin: "https://fake.clerk.accounts.dev",
          sessionId: "fake-session",
          durableSessionId: "fake-session",
          orgId: "fake-org",
        };
      const documents = createUnitsCardsDocuments(
        base,
        accounting,
        auth,
        plan,
        shot.role,
      );
      const ctx = await createFencedContext(browser, {}, contexts, {
        base,
        auth,
        accounting,
        documents,
        nextSocketId: () => 1,
      });
      await ctx.addInitScript(sdk);
      const page = await ctx.newPage();
      documents.own(page);
      await page.goto(base + shot.path);
      await page.evaluate(() => globalThis.__s3DocumentReady);
      const token = await page.evaluate(() => globalThis.__s3DocumentToken);
      await documents.armSetupTransition();
      await page.evaluate(
        (path) => history.pushState({}, "", path),
        shot.finalPath,
      );
      await documents.finishSetupTransition();
      assert.equal(
        await page.evaluate(() => globalThis.__s3DocumentToken),
        token,
      );
      assert.equal(documents.summary().admitted, 1);
      assert.equal(documents.summary().routePhasesConsumed, 2);
      assert.equal(accounting.state.refusals.length, 0);
      await page.reload();
      await page.evaluate(() => globalThis.__s3DocumentReady);
      assert.equal(documents.summary().admitted, 1);
      assert.ok(accounting.state.refusals.length);
      assert.equal(accounting.state.deliveries.length, 0);
    }),
);
test(
  "Chromium unplanned raw query and immutable SDK reference replacement cannot acquire route permission",
  { timeout: 60000 },
  () =>
    fixture(async ({ base, browser, contexts }) => {
      for (const change of ["query", "sdk"]) {
        const plan = loadSetupBatch(10),
          shot = plan.shots[0],
          accounting = createAccounting(),
          auth = {
            origin: "https://fake.clerk.accounts.dev",
            sessionId: "fake-session",
            durableSessionId: "fake-session",
            orgId: "fake-org",
          };
        const documents = createUnitsCardsDocuments(
          base,
          accounting,
          auth,
          plan,
          shot.role,
        );
        const ctx = await createFencedContext(browser, {}, contexts, {
          base,
          auth,
          accounting,
          documents,
          nextSocketId: () => 1,
        });
        await ctx.addInitScript(sdk);
        const page = await ctx.newPage();
        documents.own(page);
        await page.goto(base + shot.path);
        await page.evaluate(() => globalThis.__s3DocumentReady);
        await documents.armSetupTransition();
        await page.evaluate(
          ({ path, change }) => {
            if (change === "sdk")
              globalThis.Clerk.client.sessions = [
                { ...globalThis.Clerk.session },
              ];
            history.pushState(
              {},
              "",
              path + (change === "query" ? "?unexpected=1" : ""),
            );
          },
          { path: shot.finalPath, change },
        );
        await assert.rejects(() => documents.finishSetupTransition());
        assert.equal(documents.summary().routePhasesConsumed, 1);
        assert.equal(accounting.state.deliveries.length, 0);
        await ctx.close();
      }
    }),
);

test(
  "Chromium finite foreground binds trusted exact opener/history/title, preserves caps and rejects unrelated entries",
  { timeout: 120000 },
  () =>
    fixture(async ({ base, browser, contexts }) => {
      for (const variant of [
        "valid",
        "filters",
        "batch",
        "wrong-key",
        "wrong-scope",
        "wrong-title",
        "wrong-index",
        "extra-query",
        "duplicate",
        "reencoded",
        "hash",
        "sdk",
        "untrusted",
        "other-opener",
        "prior-refusal",
        "reload",
        "second-entry",
      ]) {
        const plan = loadSetupBatch(
            variant === "filters" ? 1 : variant === "batch" ? 4 : 2,
          ),
          shot = plan.shots[0];
        const spec = shot.entry.foreground,
          accounting = createAccounting(),
          auth = {
            origin: "https://fake.clerk.accounts.dev",
            sessionId: "fake-session",
            durableSessionId: "fake-session",
            orgId: "fake-org",
          };
        const documents = createUnitsCardsDocuments(
          base,
          accounting,
          auth,
          plan,
          shot.role,
        );
        const ctx = await createFencedContext(browser, {}, contexts, {
          base,
          auth,
          accounting,
          documents,
          nextSocketId: () => 1,
        });
        await ctx.addInitScript(sdk);
        const page = await ctx.newPage();
        documents.own(page);
        await page.goto(base + shot.path);
        await page.evaluate(() => globalThis.__s3DocumentReady);
        await page.evaluate(
          ({ step, spec, locale, variant }) => {
            history.replaceState({ appNavigationIndex: 0 }, "");
            const b = document.createElement("button");
            if (typeof step === "string") {
              const article = document.createElement("article");
              article.textContent = "DEMO-R26-CREATED";
              b.innerHTML = '<svg class="lucide-map-pin"></svg>';
              article.append(b);
              document.querySelector("main").append(article);
            } else {
              b.textContent = step.name[locale];
              document.body.append(b);
            }
            const other = document.createElement("button");
            other.textContent = "Foreign opener";
            document.body.append(other);
            const open = () => {
              const d = document.createElement("div");
              d.setAttribute("role", "dialog");
              d.dataset.slot = spec.slot;
              d.setAttribute("aria-labelledby", "title");
              const h = document.createElement("h2");
              h.id = "title";
              h.textContent =
                variant === "wrong-title"
                  ? "Foreign dialog"
                  : spec.title[locale];
              d.append(h);
              if (spec.bodyText)
                d.append(document.createTextNode(spec.bodyText));
              document.body.append(d);
              const key = variant === "wrong-key" ? "other" : "overlay_r_77_";
              const scope =
                variant === "wrong-scope"
                  ? "foreign"
                  : spec.scopeKind === "batch"
                    ? "foreground:_r_76_"
                    : "foreground:_r_77_";
              const state = {
                appNavigationIndex: variant === "wrong-index" ? 3 : 1,
                [`${key}Origin`]: scope,
                [`${key}OriginIndex`]: 0,
              };
              let q = `?${key}=1`;
              if (variant === "extra-query") q += "&extra=1";
              if (variant === "duplicate") q += `&${key}=1`;
              if (variant === "reencoded")
                q = q.replace("overlay", "%6Fverlay");
              if (variant === "hash") q += "#extra";
              if (variant === "sdk")
                globalThis.Clerk.client.sessions = [
                  { ...globalThis.Clerk.session },
                ];
              history.pushState(state, "", location.pathname + q);
            };
            b.onclick = open;
            other.onclick = open;
          },
          {
            step: shot.screen.steps[spec.openingStep].click,
            spec,
            locale: shot.locale,
            variant,
          },
        );
        const request = { frame: () => page.mainFrame() };
        const before = await documents.capture(request);
        assert.ok(before, variant);
        documents.consume(before);
        await documents.armSetupForeground(spec.openingStep);
        if (variant === "prior-refusal")
          accounting.refuse("offline prior refusal");
        if (variant === "untrusted")
          await page.evaluate(() => document.querySelector("button").click());
        else if (variant === "other-opener")
          await page.getByRole("button", { name: "Foreign opener" }).click();
        else if (typeof shot.screen.steps[spec.openingStep].click === "string")
          await page.locator(shot.screen.steps[spec.openingStep].click).click();
        else
          await page
            .getByRole("button", {
              name: shot.screen.steps[spec.openingStep].click.name[shot.locale],
              exact: true,
            })
            .click();
        if (
          ["valid", "filters", "batch", "reload", "second-entry"].includes(
            variant,
          )
        ) {
          await documents.finishSetupForeground();
          assert.equal(documents.summary().foregroundEntries, 1);
          assert.equal(documents.summary().admitted, 1);
          assert.equal(documents.summary().routePhasesConsumed, 1);
          assert.equal(documents.summary().touches, 1);
          assert.equal(
            await documents.capture(request),
            undefined,
            "environment cap must not reset",
          );
          assert.equal(await documents.setupCaptureUrl(), page.url());
          assert.equal(accounting.state.refusals.length, 0);
          if (variant === "reload") {
            await page.reload();
            await page.evaluate(() => globalThis.__s3DocumentReady);
            await assert.rejects(() => documents.setupCaptureUrl());
          }
          if (variant === "second-entry") {
            await page.evaluate(() =>
              history.pushState(history.state, "", location.href + "&extra=1"),
            );
            await assert.rejects(() => documents.setupCaptureUrl());
          }
        } else {
          await assert.rejects(
            () => documents.finishSetupForeground(),
            variant,
          );
          assert.equal(documents.summary().foregroundEntries, 0, variant);
        }
        assert.equal(accounting.state.deliveries.length, 0);
        await ctx.close();
      }
    }),
);
