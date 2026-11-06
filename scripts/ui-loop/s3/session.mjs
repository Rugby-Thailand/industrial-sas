// Stage 3 local-only test session. Never logs credentials or ticket URLs.
import { chromium } from "@playwright/test";
import { createClerkClient } from "@clerk/backend";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { readFileSync } from "node:fs";

export async function withSession(run, { onClosed } = {}) {
  process.loadEnvFile(".env.local");
  const base = process.env.UI_LOOP_BASE_URL ?? "http://127.0.0.1:3173";
  if (
    ![base, process.env.NEXT_PUBLIC_CONVEX_URL].every((url) =>
      /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(url ?? ""),
    ) ||
    !/^http:\/\/(localhost|127\.0\.0\.1):3370$/.test(
      process.env.NEXT_PUBLIC_CONVEX_URL ?? "",
    ) ||
    !/^(local|anonymous):/.test(process.env.CONVEX_DEPLOYMENT ?? "") ||
    !process.env.CLERK_SECRET_KEY?.startsWith("sk_test_") ||
    process.env.ALLOW_LOCAL_TEST_SEED !== "true"
  )
    throw Error("Stage 3 requires loopback and Clerk TEST");
  const fixture = JSON.parse(
    readFileSync("output/local-test-data.json", "utf8"),
  );
  const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  let sessionId;
  let taskError;
  try {
    const ticket = await clerk.signInTokens.createSignInToken({
      userId:
        process.env.LOCAL_TEST_CLERK_USER_ID ??
        "user_3JXrAsAOLBWzV5TTHPQjOX5WaQd",
      orgId:
        process.env.LOCAL_TEST_CLERK_ORG_ID ??
        "org_3JXrDUraQjTRO3hcIzMGC9CvIXV",
      expiresInSeconds: 300,
    });
    const url = new URL("/th/sign-in", base);
    url.searchParams.set("__clerk_ticket", ticket.token);
    url.searchParams.set("__clerk_status", "sign_in");
    url.searchParams.set("redirect_url", "/th/finished-goods");
    try {
      await page.goto(url.href, { timeout: 180000 });
      await page.waitForURL("**/th/finished-goods", { timeout: 180000 });
    } catch {
      throw Error("Local test sign-in navigation failed; URL suppressed");
    }
    await page.waitForFunction(() => window.Clerk?.session);
    sessionId = await page.evaluate(() => window.Clerk.session.id);
    await page
      .locator("main a[href*='/finished-goods/products/']")
      .first()
      .waitFor({ timeout: 60000 });
    const token = await page.evaluate(() =>
      window.Clerk.session.getToken({ template: "convex" }),
    );
    const convex = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL);
    convex.setAuth(token);
    const query = (name, args) =>
      convex.query(makeFunctionReference(name), {
        warehouseId: fixture.warehouseId,
        ...args,
      });
    await run({ browser, context, page, base, fixture, query });
  } catch (error) {
    taskError = error;
  } finally {
    sessionId ??= await page
      .evaluate(() => window.Clerk?.session?.id)
      .catch(() => undefined);
    // Close sequentially; closing the browser concurrently can reject its
    // context-close promise even though both resources were successfully closed.
    await context.close().catch(() => {});
    const cleanup = [];
    try {
      await browser.close();
    } catch (error) {
      cleanup.push({ resource: "browser", name: error.name });
    }
    if (sessionId) {
      try {
        await clerk.sessions.revokeSession(sessionId);
      } catch (error) {
        cleanup.push({
          resource: "session",
          name: error.name,
          status: error.status,
          code: error.errors?.[0]?.code,
        });
      }
    } else cleanup.push({ resource: "session", name: "OwnershipUnconfirmed" });
    if (cleanup.length) {
      console.error(JSON.stringify({ cleanupFailures: cleanup }));
      taskError ??= Error("Stage 3 session cleanup failed");
    } else onClosed?.();
  }
  if (taskError) throw taskError;
}
