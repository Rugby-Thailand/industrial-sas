#!/usr/bin/env node
// This code is reserved for Stage 2; never broaden the search or delete seed rows.
import { chromium, expect } from "@playwright/test";
import { createClerkClient } from "@clerk/backend";
import { writeFileSync } from "node:fs";
process.loadEnvFile(".env.local");
if (
  !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(
    process.env.NEXT_PUBLIC_CONVEX_URL ?? "",
  ) ||
  !process.env.CLERK_SECRET_KEY?.startsWith("sk_test_") ||
  process.env.ALLOW_LOCAL_TEST_SEED !== "true"
)
  throw Error("Local TEST environment required");
const out = process.argv[2];
if (!out?.startsWith("output/ui-loop/s2/"))
  throw Error("Stage 2 output path required");
const base = "http://localhost:3172";
const client = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
const browser = await chromium.launch();
const context = await browser.newContext();
const page = await context.newPage();
let session;
const result = {
  code: "FO99990001",
  startedAt: new Date().toISOString(),
  removed: 0,
  verifiedEmpty: false,
};
try {
  const t = await client.signInTokens.createSignInToken({
    userId:
      process.env.LOCAL_TEST_CLERK_USER_ID ??
      "user_3JXrAsAOLBWzV5TTHPQjOX5WaQd",
    orgId:
      process.env.LOCAL_TEST_CLERK_ORG_ID ?? "org_3JXrDUraQjTRO3hcIzMGC9CvIXV",
    expiresInSeconds: 300,
  });
  const u = new URL("/en/sign-in", base);
  u.searchParams.set("__clerk_ticket", t.token);
  u.searchParams.set("__clerk_status", "sign_in");
  u.searchParams.set("redirect_url", "/en/finished-goods");
  await page.goto(u.href, { timeout: 120000 });
  await page.waitForURL("**/en/finished-goods", { timeout: 120000 });
  await page.waitForFunction(() => window.Clerk?.session);
  session = await page.evaluate(() => window.Clerk.session.id);
  const q = encodeURIComponent(
    JSON.stringify({ filter: "ALL", search: result.code }),
  );
  await page.goto(base + "/en/finished-goods/scan/records?scans=" + q);
  const empty = page.getByText("No records match “FO99990001”.", {
    exact: true,
  });
  const rows = page.locator("main ul[aria-busy] > li");
  await expect(rows.first().or(empty)).toBeVisible({ timeout: 60000 });
  if (await rows.count()) {
    // Match both unique capture codes before deleting anything.
    for (const row of await rows.all()) {
      await expect(row).toContainText("FO99990001");
      await expect(row).toContainText("UILOOP-PRODUCT-01");
    }
    result.removed = await rows.count();
    await page
      .getByRole("checkbox", { name: "Select all on this page", exact: true })
      .check();
    await page.getByRole("button", { name: /^Delete \d+ selected/ }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Delete", exact: true })
      .click();
  }
  await expect(empty).toBeVisible({ timeout: 30000 });
  result.verifiedEmpty = true;
} catch (e) {
  result.error = String(e).replace(
    /__clerk_ticket=[^&\s]+/g,
    "__clerk_ticket=[redacted]",
  );
  process.exitCode = 1;
} finally {
  if (session) await client.sessions.revokeSession(session).catch(() => {});
  await browser.close();
  writeFileSync(
    out,
    JSON.stringify(
      { ...result, finishedAt: new Date().toISOString() },
      null,
      2,
    ) + "\n",
  );
  console.log(
    `Stage 2 fixture cleanup: removed ${result.removed}; empty=${result.verifiedEmpty}`,
  );
}
