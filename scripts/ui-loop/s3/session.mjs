// Stage 3 local-only test session. Never logs credentials or ticket URLs.
import { chromium } from "@playwright/test";
import { createClerkClient } from "@clerk/backend";
import { getCookieSuffix } from "@clerk/shared/keys";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { readFileSync } from "node:fs";
import { createAccounting, createFencedContext } from "./runtime-guards.mjs";
import { ownedAuthLifecycle } from "./auth-lifecycle.mjs";
import { closeOwnedContext, closeOwnedRuntime } from "./session-teardown.mjs";
import { loadReviewedCacheAction } from "./clerk-cache-action.mjs";
import { createCompatibilityDocuments } from "./document-budget.mjs";
import { stage3AppBase } from "./recorded-build.mjs";

export const CAPTURE_READ_FAULTS_FENCED = true;

export async function withSession(
  run,
  { onClosed, accounting = createAccounting(), onMutation, onDiagnostic } = {},
) {
  process.loadEnvFile(".env.local");
  const base = stage3AppBase();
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
  const ownedAuth = ownedAuthLifecycle(clerk, "output/ui-loop/s3/private-auth");
  const cacheAction = loadReviewedCacheAction();
  const browser = await chromium.launch();
  const contexts = [];
  let closing = false;
  browser.on("disconnected", () => {
    if (!closing)
      accounting.uncertain("Browser disconnected before owned cleanup");
  });
  let page;
  let context;
  let sessionId;
  let taskError;
  let socketId = 0;
  const diagnostics = [];
  const auth = {
    origin:
      "https://" +
      Buffer.from(
        process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.replace(
          /^pk_test_/,
          "",
        ) ?? "",
        "base64",
      )
        .toString("utf8")
        .replace(/\$$/, ""),
    orgId:
      process.env.LOCAL_TEST_CLERK_ORG_ID ?? "org_3JXrDUraQjTRO3hcIzMGC9CvIXV",
    ticket: undefined,
    signInUsed: false,
    cacheUsed: false,
    cacheAction,
    beginSignIn: ownedAuth.beginSignIn,
    recordSignInResponse: ownedAuth.recordSignInResponse,
    closing: false,
    browserMetadata: undefined,
    devCookieNames: [
      `__clerk_db_jwt_${await getCookieSuffix(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ?? "")}`,
      "__clerk_db_jwt",
    ],
    sessionId: undefined,
  };
  const documents = createCompatibilityDocuments(base, accounting, auth);
  const createContext = async (
    options,
    { readOnly = true, readFault } = {},
  ) => {
    if (readFault !== undefined && !readOnly)
      throw Error("Read fault requires a read-only context");
    return createFencedContext(browser, options, contexts, {
      base,
      auth,
      accounting,
      onMutation: readOnly ? undefined : onMutation,
      readFault,
      documents,
      nextSocketId: () => ++socketId,
      diagnostic: (event) => {
        diagnostics.push(event);
        onDiagnostic?.(event);
      },
    });
  };
  try {
    if (!/^https:\/\/[a-z0-9.-]+\.clerk\.accounts\.dev$/.test(auth.origin))
      throw Error("Expected exact TEST Clerk frontend origin");
    const ticket = await ownedAuth.createTicket({
      userId:
        process.env.LOCAL_TEST_CLERK_USER_ID ??
        "user_3JXrAsAOLBWzV5TTHPQjOX5WaQd",
      orgId: auth.orgId,
      expiresInSeconds: 300,
    });
    auth.ticket = ticket.token;
    context = await createContext(
      { viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" },
      { readOnly: !onMutation },
    );
    page = await context.newPage();
    documents.own(page);
    const metadata = await page.evaluate(() => ({
      locale: navigator.language,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }));
    auth.browserMetadata = Object.freeze({ ...metadata, bound: true });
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
    const observedSession = await page.evaluate(() => window.Clerk.session.id);
    if (auth.sessionId !== observedSession)
      throw Error(
        "Authenticated session differs from the owned ticket response",
      );
    sessionId = auth.sessionId;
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
        ...args,
        warehouseId: fixture.warehouseId,
      });
    const closeContext = (ctx) => {
      if (!contexts.includes(ctx))
        throw Error("Cannot close an unowned context");
      return closeOwnedContext(ctx, accounting);
    };
    await run({
      context,
      page,
      base,
      fixture,
      query,
      createContext,
      closeContext,
    });
    if (
      accounting.state.refusals.length ||
      accounting.state.uncertainties.length
    )
      throw Error("Transport guard recorded refusal or uncertainty");
  } catch (error) {
    taskError = error;
  } finally {
    auth.closing = true;
    const documentSummary = {
      kind: "auth-document-budget",
      ...documents.summary(),
      sessionTouches: documents.sessionTouchSummary(),
    };
    diagnostics.push(documentSummary);
    try {
      onDiagnostic?.(documentSummary);
    } catch {
      accounting.uncertain("Document diagnostic callback failed");
    }
    sessionId ??= auth.sessionId;
    closing = true;
    const cleanup = await closeOwnedRuntime({
      contexts,
      browser,
      ownedAuth,
      sessionId,
      accounting,
    });
    if (cleanup.length) {
      console.error(JSON.stringify({ cleanupFailures: cleanup }));
      accounting.uncertain(
        "Owned browser/context/session cleanup was not confirmed",
      );
      taskError ??= Error("Stage 3 session cleanup failed");
    } else {
      accounting.closed();
      onClosed?.();
    }
  }
  if (taskError) {
    console.error(
      JSON.stringify({
        sessionFailure: {
          privateAuthReceipt: ownedAuth.path,
          diagnostics,
          sessionIdentityEstablished: Boolean(auth.sessionId),
          sessionsClosed: accounting.state.sessionsClosed,
          transportsClosed: accounting.state.transportsClosed,
          authDeliveries: accounting.state.authDeliveries.map(
            ({ status, httpStatus }) => ({ status, httpStatus }),
          ),
          mutationDeliveries: accounting.state.deliveries.length,
          refusals: accounting.state.refusals.length,
          uncertainties: accounting.state.uncertainties.length,
          safeToRestore: accounting.safe(),
        },
      }),
    );
    throw taskError;
  }
}
