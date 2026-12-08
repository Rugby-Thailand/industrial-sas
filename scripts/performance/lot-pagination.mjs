// Measure the actual Units filter against a disposable loopback Convex database.
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as pause } from "node:timers/promises";
import { chromium } from "@playwright/test";
import { createClerkClient } from "@clerk/backend";
import { withLocalConvex } from "../lib/with-local-convex.mjs";
import { measurementOptions, summarize } from "./measurement.mjs";

process.loadEnvFile(process.env.PERFORMANCE_ENV_FILE ?? ".env.local");
const issuer = process.env.CLERK_JWT_ISSUER_DOMAIN;
assert(issuer && process.env.CLERK_SECRET_KEY?.startsWith("sk_test_"));
assert.equal(process.env.ALLOW_LOCAL_TEST_SEED, "true");
const options = measurementOptions();
const userId =
  process.env.LOCAL_TEST_CLERK_USER_ID ?? "user_3JXrAsAOLBWzV5TTHPQjOX5WaQd";
const orgId =
  process.env.LOCAL_TEST_CLERK_ORG_ID ?? "org_3JXrDUraQjTRO3hcIzMGC9CvIXV";
await withLocalConvex(
  {
    issuer,
    allowLocalSeed: true,
    fixture: {
      source: new URL("./fixtures/lot-pagination.ts.txt", import.meta.url),
      module: "lotAcceptance.ts",
    },
  },
  async ({ admin, url }) => {
    const fixture = await admin.mutation(
      "staging/localBootstrap:bootstrapLocalDemo",
      {
        clerkUserId: userId,
        clerkOrganizationId: orgId,
        displayName: "Lot filter tester",
        email: "fixture@example.invalid",
        confirmation: "SEED_DEMO_ANNEX_REALISTIC_2026_09",
        allowLocalTestSeed: true,
      },
    );
    await admin.mutation("lotAcceptance:seed", {
      orgId: fixture.organizationId,
      userId: fixture.userId,
      warehouseId: fixture.warehouseId,
    });
    const socket = createServer();
    socket.listen(0, "127.0.0.1");
    await once(socket, "listening");
    const port = socket.address().port;
    await new Promise((done) => socket.close(done));
    const base = "http://localhost:" + port;
    const app = spawn(
      process.execPath,
      [
        "node_modules/next/dist/bin/next",
        "dev",
        "--webpack",
        "--hostname",
        "localhost",
        "--port",
        String(port),
      ],
      {
        env: {
          ...process.env,
          NEXT_DIST_DIR: ".next-e2e",
          NEXT_PUBLIC_APP_URL: base,
          NEXT_PUBLIC_CONVEX_URL: url,
          NEXT_TELEMETRY_DISABLED: "1",
        },
        stdio: "ignore",
      },
    );
    const closed = once(app, "close");
    try {
      let ready = false;
      for (let retry = 0; retry < 120 && app.exitCode === null; retry++) {
        try {
          const response = await fetch(base + "/barcode/zxing_reader.wasm", {
            redirect: "manual",
            signal: AbortSignal.timeout(5000),
          });
          await response.body?.cancel();
          if (response.ok) {
            ready = true;
            break;
          }
        } catch {
          /* Starting the local app. */
        }
        await pause(250);
      }
      assert(ready, "Loopback Next app did not become ready");
      await measure(base);
    } finally {
      app.kill("SIGTERM");
      await closed;
    }
  },
);

async function measure(base) {
  const browser = await chromium.launch();
  const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
  let sessionId;
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    const ticket = await clerk.signInTokens.createSignInToken({
      userId,
      orgId,
      expiresInSeconds: 300,
    });
    const login = new URL("/en/sign-in", base);
    login.searchParams.set("__clerk_ticket", ticket.token);
    login.searchParams.set("__clerk_status", "sign_in");
    const target =
      "/en/finished-goods?fg=" +
      encodeURIComponent(JSON.stringify({ tab: "pallets" }));
    login.searchParams.set("redirect_url", target);
    let calls = 0,
      resets = 0;
    page.on("websocket", (socket) => {
      socket.on("framesent", ({ payload }) => {
        if (
          typeof payload !== "string" ||
          !payload.includes("finishedGoods/catalogue:page")
        )
          return;
        const message = JSON.parse(payload);
        calls += (message.modifications ?? []).filter(
          (m) =>
            m.type === "Add" &&
            m.udfPath === "finishedGoods/catalogue:page" &&
            m.args?.[0]?.filters?.lot?.trim(),
        ).length;
      });
      socket.on("framereceived", ({ payload }) => {
        if (typeof payload !== "string" || !payload.includes('"reset"')) return;
        const message = JSON.parse(payload);
        resets += (message.modifications ?? []).filter(
          (m) => m.value?.value?.status === "reset",
        ).length;
      });
    });
    // Do not include ticket URLs or browser state in failure output.
    try {
      await page.goto(login.href, {
        waitUntil: "domcontentloaded",
        timeout: 90000,
      });
    } catch {
      throw Error("Test sign-in navigation failed");
    }
    await page.waitForFunction(
      () => Boolean(window.Clerk?.session),
      undefined,
      { timeout: 60000 },
    );
    sessionId = await page.evaluate(() => window.Clerk.session.id);
    await page.goto(base + target);
    await page
      .getByRole("link", { name: "PERF-0", exact: true })
      .waitFor({ timeout: 60000 });
    const samples = [];
    for (let i = 0; i < options.warmups + options.samples; i++) {
      for (const [term, count] of [
        ["sparse", 19],
        ["dense", 20],
      ]) {
        await page
          .getByRole("button", { name: "Filter and sort Lot", exact: true })
          .click();
        const dialog = page.getByRole("dialog", { name: "Lot", exact: true });
        // Distinct query args avoid reusing an earlier live subscription.
        await dialog.getByRole("textbox").fill(term + " ".repeat(i));
        await page.evaluate(() => {
          window.addEventListener(
            "click",
            () => {
              window.lotStart = performance.now();
            },
            { once: true, capture: true },
          );
        });
        const before = calls,
          beforeResets = resets;
        await dialog
          .getByRole("button", { name: "Apply", exact: true })
          .click();
        const ready = await page.waitForFunction(
          ({ count, term }) => {
            const criteria = JSON.parse(
              new URL(location.href).searchParams.get("fg") ?? "{}",
            );
            if (criteria.pallets?.lot?.trim() !== term) return false;
            const rows = [...document.querySelectorAll("a")].filter(
              (a) =>
                /^PERF-\d+$/.test(a.textContent.trim()) &&
                a.checkVisibility() &&
                !a.closest(
                  '[hidden], [aria-hidden="true"], [aria-busy="true"]',
                ),
            );
            if (
              rows.length !== count ||
              rows.some((a, j) => a.textContent.trim() !== "PERF-" + j)
            )
              return false;
            return performance.now() - window.lotStart;
          },
          { count, term },
          { timeout: 120000, polling: "raf" },
        );
        const duration = await ready.jsonValue();
        assert(calls > before, "Missing observed catalogue subscription");
        assert.equal(resets, beforeResets);
        if (i >= options.warmups)
          samples.push({
            flow: term,
            width: 1440,
            locale: "en",
            cache: "warm",
            status: "completed",
            dataReadyMs: duration,
            calls: calls - before,
          });
      }
    }
    console.log(
      JSON.stringify(
        {
          summary: summarize(samples),
          calls: [...new Set(samples.map((s) => s.flow + "=" + s.calls))],
          resets,
        },
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
    if (sessionId) await clerk.sessions.revokeSession(sessionId);
  }
}
