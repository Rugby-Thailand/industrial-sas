// Local TEST-only Stage 4 evidence helpers. Every caller runs under the machine lock.
import { chromium } from "@playwright/test";
import { createClerkClient } from "@clerk/backend";
import { readFileSync } from "node:fs";
import { ConvexHttpClient } from "convex/browser";
process.loadEnvFile(".env.local");
export const base = "http://127.0.0.1:3174";
export const fixture = JSON.parse(
  readFileSync("output/local-test-data.json", "utf8"),
);
if (
  !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(
    process.env.NEXT_PUBLIC_CONVEX_URL ?? "",
  ) ||
  !process.env.CLERK_SECRET_KEY?.startsWith("sk_test_") ||
  process.env.ALLOW_LOCAL_TEST_SEED !== "true"
)
  throw Error("Stage 4 requires loopback Convex and Clerk TEST seed flags");
export async function withLocalSession(run) {
  const client = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
  const browser = await chromium.launch();
  let sessionId;
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const ticket = await client.signInTokens.createSignInToken({
      userId:
        process.env.LOCAL_TEST_CLERK_USER_ID ??
        "user_3JXrAsAOLBWzV5TTHPQjOX5WaQd",
      orgId:
        process.env.LOCAL_TEST_CLERK_ORG_ID ??
        "org_3JXrDUraQjTRO3hcIzMGC9CvIXV",
      expiresInSeconds: 300,
    });
    const url = new URL("/en/sign-in", base);
    url.searchParams.set("__clerk_ticket", ticket.token);
    url.searchParams.set("__clerk_status", "sign_in");
    url.searchParams.set("redirect_url", "/en/master-data/storage-layouts");
    // Never log this URL or auth state.
    await page.goto(url.href, { timeout: 180_000 }).catch(() => {
      throw Error("Local TEST sign-in navigation failed (ticket URL omitted)");
    });
    await page
      .waitForURL("**/en/master-data/storage-layouts", { timeout: 180_000 })
      .catch(() => {
        throw Error("Local TEST sign-in did not finish (ticket URL omitted)");
      });
    await page.waitForFunction(() => window.Clerk?.session, null, {
      timeout: 60_000,
    });
    sessionId = await page.evaluate(() => window.Clerk.session.id);
    const token = await page.evaluate(() =>
      window.Clerk.session.getToken({ template: "convex" }),
    );
    const convex = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL);
    convex.setAuth(token);
    const refreshAuth = async () => {
      const current = await page.evaluate(() =>
        window.Clerk.session.getToken({ template: "convex" }),
      );
      convex.setAuth(current);
    };
    const storageState = await context.storageState();
    await run({ browser, context, page, convex, storageState, refreshAuth });
  } finally {
    if (sessionId)
      await client.sessions.revokeSession(sessionId).catch(() => {});
    await browser.close();
  }
}
