import {
  recordSetupDiagnostic,
  setupDiagnosticSummary,
} from "./setup-diagnostics.mjs";
import { claimInitialBatchPlan } from "./initial-state-plan.mjs";
import { claimSetupBatch, setupShot } from "./setup-series-plan.mjs";
import { setupReadFault } from "./setup-read-fault.mjs";
import { prepareLocalState } from "./setup-local-state.mjs";
import {
  loadUnitsCardsPlan,
  createUnitsCardsAllocation,
} from "./units-cards-plan.mjs";
import {
  loadCalibrationPlan,
  createCalibrationAllocation,
} from "./calibration-plan.mjs";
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
import {
  createCompatibilityDocuments,
  createFocusDocuments,
  createCalibrationDocuments,
  createUnitsCardsDocuments,
} from "./document-budget.mjs";
import {
  loadFocusPlan,
  createFocusAllocation,
  assertFocusBootstrap,
} from "./focus-plan.mjs";
import { createScopedAuthDrains } from "./context-drain.mjs";
import { stage3AppBase } from "./recorded-build.mjs";
import { grantAppLocalNetwork } from "./local-network.mjs";
import { createAuthDrain } from "./auth-drain.mjs";
import {
  createSessionProgress,
  observePageReadiness,
  collectFailureReadiness,
  safeErrorType,
} from "./session-diagnostics.mjs";

export const CAPTURE_READ_FAULTS_FENCED = true;

export async function withSession(
  run,
  {
    onClosed,
    accounting = createAccounting(),
    onMutation,
    onDiagnostic,
    failureScreenshotPath,
    operation = "compatibility",
    initialBatchPlan,
    setupBatchPlan,
  } = {},
) {
  if (
    ![
      "compatibility",
      "focus",
      "calibration",
      "units-cards",
      "initial-series",
      "setup-series",
    ].includes(operation) ||
    (operation !== "compatibility" && onMutation) ||
    (operation !== "initial-series" && initialBatchPlan !== undefined) ||
    (operation !== "setup-series" && setupBatchPlan !== undefined)
  )
    throw Error("Unsupported session operation");
  if (operation === "initial-series") claimInitialBatchPlan(initialBatchPlan);
  if (operation === "setup-series") claimSetupBatch(setupBatchPlan);
  const focusPlan = operation === "focus" ? loadFocusPlan() : undefined;
  const calibrationPlan =
    operation === "calibration" ? loadCalibrationPlan() : undefined;
  const unitsCardsPlan =
    operation === "units-cards"
      ? loadUnitsCardsPlan()
      : operation === "initial-series"
        ? initialBatchPlan
        : operation === "setup-series"
          ? setupBatchPlan
          : undefined;
  const visualPlan = focusPlan ?? calibrationPlan ?? unitsCardsPlan;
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
  let readinessObservation;
  const emitSessionDiagnostic = (event) => {
    diagnostics.push(event);
    try {
      onDiagnostic?.(event);
    } catch {
      accounting.uncertain("Session diagnostic callback failed");
    }
  };
  const progress = createSessionProgress(emitSessionDiagnostic);
  const authDrain = visualPlan
    ? createScopedAuthDrains(
        accounting,
        emitSessionDiagnostic,
        calibrationPlan ?? unitsCardsPlan,
      )
    : createAuthDrain(accounting, emitSessionDiagnostic);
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
  const visualAllocation = focusPlan
    ? createFocusAllocation(focusPlan, accounting)
    : calibrationPlan
      ? createCalibrationAllocation(calibrationPlan, accounting)
      : unitsCardsPlan
        ? createUnitsCardsAllocation(unitsCardsPlan, accounting)
        : undefined;
  const contextRecords = new Map();
  let focusReady = false;
  const createContext = async (
    options,
    {
      readOnly = true,
      readFault,
      focusLocale,
      calibrationRole,
      unitsCardsRole,
    } = {},
  ) => {
    if (readFault !== undefined && !readOnly)
      throw Error("Read fault requires a read-only context");
    if (visualPlan && (!readOnly || readFault !== undefined))
      throw Error("Focus requires read-only unfaulted context");
    if (
      (calibrationRole !== undefined && !calibrationPlan) ||
      (focusLocale !== undefined && !focusPlan) ||
      (unitsCardsRole !== undefined && !unitsCardsPlan)
    )
      throw Error("Mismatched visual context role");
    const role =
      unitsCardsRole ?? calibrationRole ?? focusLocale ?? "bootstrap";
    const setup =
      operation === "setup-series" && role !== "bootstrap"
        ? setupShot(setupBatchPlan, role)
        : undefined;
    const readFaultEvents = [];
    if (
      visualPlan &&
      role !== "bootstrap" &&
      (!focusReady ||
        !auth.durableSessionId ||
        auth.durableSessionId !== auth.sessionId)
    )
      throw Error("Focus bootstrap ownership incomplete");
    visualAllocation?.allocate(role, options);
    const scope = visualPlan ? authDrain.createScope() : undefined;
    const contextDocuments =
      focusPlan && role !== "bootstrap"
        ? createFocusDocuments(base, accounting, auth, focusPlan, role)
        : calibrationPlan && role !== "bootstrap"
          ? createCalibrationDocuments(
              base,
              accounting,
              auth,
              calibrationPlan,
              role,
            )
          : unitsCardsPlan && role !== "bootstrap"
            ? createUnitsCardsDocuments(
                base,
                accounting,
                auth,
                unitsCardsPlan,
                role,
              )
            : documents;
    const ownedContext = await createFencedContext(browser, options, contexts, {
      base,
      auth,
      accounting: scope?.accounting ?? accounting,
      onMutation: readOnly ? undefined : onMutation,
      readFault: setup ? setupReadFault(setup) : readFault,
      documents: contextDocuments,
      authDrain: scope?.drain ?? authDrain,
      nextSocketId: () => ++socketId,
      diagnostic: (event) => {
        if (event.kind === "capture-read-fault") readFaultEvents.push(event);
        diagnostics.push(event);
        onDiagnostic?.(event);
      },
    });
    if (scope) authDrain.bind(scope, ownedContext);
    contextRecords.set(ownedContext, {
      role,
      documents: contextDocuments,
      readFaultEvents,
    });
    await grantAppLocalNetwork(ownedContext, base);
    if (setup)
      await prepareLocalState(ownedContext, {
        base,
        entries: setup.localState,
      });
    return ownedContext;
  };
  const ownPage = (ctx, ownedPage) => {
    const record = contextRecords.get(ctx);
    if (!record || ownedPage.context() !== ctx)
      throw Error("Unowned focus page");
    visualAllocation?.own(record.role, ownedPage);
    record.documents.own(ownedPage);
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
    if (visualPlan) ownPage(context, page);
    else documents.own(page);
    readinessObservation = observePageReadiness(page);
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
      await progress.step("goto", () =>
        page.goto(url.href, { timeout: 180000 }),
      );
      await progress.step(
        "catalogue-url",
        () => page.waitForURL("**/th/finished-goods", { timeout: 180000 }),
        () => ({
          exactCatalogueMatches: page.url() === base + "/th/finished-goods",
        }),
      );
    } catch {
      throw Error("Local test sign-in navigation failed; URL suppressed");
    }
    await progress.step("clerk-session", () =>
      page.waitForFunction(() => window.Clerk?.session),
    );
    await progress.step(
      "session-binding",
      async () => {
        const observedSession = await page.evaluate(
          () => window.Clerk.session.id,
        );
        if (auth.sessionId !== observedSession)
          throw Error(
            "Authenticated session differs from the owned ticket response",
          );
        return (
          typeof auth.durableSessionId === "string" &&
          auth.durableSessionId.length > 0 &&
          observedSession === auth.durableSessionId
        );
      },
      (durableOwnedMatches) => ({ durableOwnedMatches }),
    );
    sessionId = auth.sessionId;
    await progress.step("product-link", () =>
      page
        .locator("main a[href*='/finished-goods/products/']")
        .first()
        .waitFor({ timeout: 60000 }),
    );
    const token = await progress.step(
      "convex-token",
      () =>
        page.evaluate(() =>
          window.Clerk.session.getToken({ template: "convex" }),
        ),
      (value) => ({
        tokenPresent: typeof value === "string" && value.length > 0,
      }),
    );
    if (visualPlan)
      assertFocusBootstrap({ base, url: page.url(), token, auth, documents });
    progress.begin("callback-setup");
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
      return visualPlan
        ? authDrain.close(ctx)
        : closeOwnedContext(ctx, accounting);
    };
    focusReady = true;
    progress.callbackEntered();
    await run({
      context,
      page,
      base,
      fixture,
      query,
      createContext,
      closeContext,
      ownPage,
      focusPlan,
      calibrationPlan,
      unitsCardsPlan,
      setupDiagnosticStart: () =>
        recordSetupDiagnostic(accounting, "setup-start"),
      setupDiagnostics: () => setupDiagnosticSummary(accounting),
      armSetupForeground: (ctx, index) => {
        const record = contextRecords.get(ctx);
        if (
          operation !== "setup-series" ||
          !record ||
          !setupShot(setupBatchPlan, record.role).entry.foreground
        )
          throw Error("Unplanned foreground context");
        return record.documents.armSetupForeground(index);
      },
      finishSetupForeground: (ctx) => {
        const record = contextRecords.get(ctx);
        if (
          operation !== "setup-series" ||
          !record ||
          !setupShot(setupBatchPlan, record.role).entry.foreground
        )
          throw Error("Unplanned foreground context");
        return record.documents.finishSetupForeground();
      },
      setupCaptureUrl: (ctx) => {
        const record = contextRecords.get(ctx);
        if (operation !== "setup-series" || !record)
          throw Error("Unowned setup capture");
        return record.documents.setupCaptureUrl();
      },
      armSetupTransition: (ctx) => {
        const record = contextRecords.get(ctx);
        if (
          operation !== "setup-series" ||
          !record ||
          setupShot(setupBatchPlan, record.role).screen.id !== "fg-error"
        )
          throw Error("Unplanned setup transition context");
        return record.documents.armSetupTransition();
      },
      finishSetupTransition: (ctx) => {
        const record = contextRecords.get(ctx);
        if (
          operation !== "setup-series" ||
          !record ||
          setupShot(setupBatchPlan, record.role).screen.id !== "fg-error"
        )
          throw Error("Unplanned setup transition context");
        return record.documents.finishSetupTransition();
      },
      localStateFailure: () =>
        accounting.uncertain("Owned local state cleanup unconfirmed"),
      readFaultEvidence: (ctx) => {
        const record = contextRecords.get(ctx);
        if (operation !== "setup-series" || !record)
          throw Error("Unowned read fault evidence");
        return {
          events: [...record.readFaultEvents],
          matched: record.readFaultEvents.reduce(
            (n, e) => n + (e.matched ?? 0),
            0,
          ),
          changed: record.readFaultEvents.reduce(
            (n, e) => n + (e.changed ?? 0),
            0,
          ),
        };
      },
    });
    progress.callbackCompleted();
    progress.begin("post-callback");
    if (
      accounting.state.refusals.length ||
      accounting.state.uncertainties.length
    )
      throw Error("Transport guard recorded refusal or uncertainty");
  } catch (error) {
    taskError = error;
    emitSessionDiagnostic({ kind: "session-failure", ...progress.fail(error) });
    try {
      emitSessionDiagnostic(
        await collectFailureReadiness(page, {
          base,
          observation: readinessObservation,
          guardConnectionAttempts: socketId,
          screenshotPath: failureScreenshotPath,
        }),
      );
    } catch (diagnosticError) {
      emitSessionDiagnostic({
        kind: "session-failure-readiness",
        unavailable: true,
        errorType: safeErrorType(diagnosticError),
      });
    }
  } finally {
    auth.closing = true;
    try {
      readinessObservation?.stop();
    } catch {
      emitSessionDiagnostic({ kind: "session-observer-stop-failed" });
    }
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
    if (visualPlan)
      emitSessionDiagnostic({
        kind: `${visualPlan.operation}-document-budget`,
        operation: visualPlan.operation,
        ...visualAllocation.summary(),
        documentBudget: visualPlan.documents,
        routePhaseBudget: visualPlan.phases,
        documents: [...contextRecords.values()].map((record) => ({
          role: record.role,
          ...record.documents.summary(),
          sessionTouches: record.documents.sessionTouchSummary(),
        })),
      });
    sessionId ??= auth.sessionId;
    const cleanup = await closeOwnedRuntime({
      contexts,
      browser,
      ownedAuth,
      sessionId,
      accounting,
      authDrain,
      beforeBrowserClose: () => {
        closing = true;
      },
    });
    emitSessionDiagnostic({
      kind: "auth-drain-summary",
      ...authDrain.summary(),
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
  if (
    !taskError &&
    (accounting.state.refusals.length ||
      accounting.state.uncertainties.length ||
      accounting.state.authDeliveries.some(
        (entry) => entry.status !== "responded",
      ))
  )
    taskError = Error("Auth shutdown accounting incomplete");
  if (taskError) {
    console.error(
      JSON.stringify({
        sessionFailure: {
          privateAuthReceipt: ownedAuth.path,
          progress: progress.summary(),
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
