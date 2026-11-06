import { confirmedConsumedCleanup } from "./auth-lifecycle.mjs";
// Exactly one released focus operation. No fixture/business writes; never auto-retry.
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { runFocusProof } from "./focus-core.mjs";
import { loadFocusPlan } from "./focus-plan.mjs";
// Run only after explicit auth release, under the shared heavy wrapper.
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createAccounting } from "./runtime-guards.mjs";
import { recordedBuild, sha256, stage3AppBase } from "./recorded-build.mjs";
import { withSession } from "./session.mjs";
import { loadReviewedCacheAction } from "./clerk-cache-action.mjs";

const loop = process.argv[2];
if (!/^\d+$/.test(loop ?? "")) throw Error("Expected numeric loop");
const base = stage3AppBase();
process.env.UI_LOOP_BASE_URL = base;
const recorded = recordedBuild(loop);
if (
  loop !== "2" ||
  base !== "http://localhost:3173" ||
  recorded.build.sourceCommit !== "fd3d71c6b4d1d4a6cc853a175e91cdc151c3f0a8" ||
  recorded.build.buildId !== "QqYaULJ1aGx0991a_PNSs" ||
  recorded.fingerprint !==
    "38ded77bca6e8dba2d3c1384d5a5958c3ed41a41820aaa5042e6d6cfe40e52c0"
)
  throw Error("Compatibility release does not match this app/build");
recorded.verify();
await recorded.verifyServed(base);
const privateDirectory = "output/ui-loop/s3/private-auth";
const before = new Set(
  existsSync(privateDirectory) ? readdirSync(privateDirectory) : [],
);
const accounting = createAccounting();
const boundary = JSON.parse(
  readFileSync(
    "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/focus-loop2-boundary.json",
    "utf8",
  ),
);
const reviewedHashes = boundary.helperHashes;
const focusPlan = loadFocusPlan();
const verifyHelpers = () => {
  for (const [file, expected] of Object.entries(reviewedHashes))
    if (sha256(readFileSync(`scripts/ui-loop/s3/${file}`)) !== expected)
      throw Error("Reviewed auth helper changed");
};
verifyHelpers();
const backendBinding = {
  sourceCommit: "4f35f6f77d936177648210c8406f36bfd6938019",
  codeSource: "c9f71cff5a48577d04e832b869f9ff7c5a10a9e8",
  readyPath: "/tmp/industrial-sas-ui-backend-ready.json",
  readySha256:
    "f731d0ce03b4307395ebaa22f278fa46e5ba120a2968b2a821876ca17d985d20",
  deploymentPath:
    "/Users/macbook/Development/industrial-sas-ui-loop/output/ui-loop/coordination/backend-pr127-deployment.json",
  deploymentSha256:
    "45db94ece72374f06bf835a14870b0020f28973f885f164f604ba8f2d5beb731",
  restorationPath:
    "/Users/macbook/Development/industrial-sas-ui-loop/output/ui-loop/coordination/env-pr127-restoration.json",
  restorationSha256:
    "ba48db7f9935b6b0afe54cfefc212ece1f759bf6342fe39aece8f13185c9f08c",
  restoredEnvSha256:
    "05bf8f4dac991ee2ec287aad1cfe0625d55405453111dbbd1f3d9d4801c29d88",
  ownerPid: 31361,
};
const verifyBackend = () => {
  const readyBytes = readFileSync(backendBinding.readyPath);
  const deploymentBytes = readFileSync(backendBinding.deploymentPath);
  const restorationBytes = readFileSync(backendBinding.restorationPath);
  if (
    sha256(readyBytes) !== backendBinding.readySha256 ||
    sha256(deploymentBytes) !== backendBinding.deploymentSha256 ||
    sha256(restorationBytes) !== backendBinding.restorationSha256 ||
    sha256(readFileSync(".env.local")) !== backendBinding.restoredEnvSha256
  )
    throw Error("Reviewed backend deployment evidence changed");
  const ready = JSON.parse(readyBytes);
  const deployment = JSON.parse(deploymentBytes);
  if (
    ready.sourceCommit !== backendBinding.sourceCommit ||
    ready.codeSource !== backendBinding.codeSource ||
    ready.ownerPid !== backendBinding.ownerPid ||
    ready.cloudPort !== 3370 ||
    ready.sitePort !== 3371 ||
    deployment.targetMerge !== backendBinding.sourceCommit ||
    deployment.codeSource !== backendBinding.codeSource ||
    deployment.status !== "deployed and verified"
  )
    throw Error("Reviewed backend deployment identity differs");
};
verifyBackend();
const cacheActionIdentity = loadReviewedCacheAction().proof;
const report = {
  startedAt: new Date().toISOString(),
  appBase: base,
  sourceCommit: recorded.build.sourceCommit,
  capabilityBoundary: "53414163",
  diagnosticsBoundary: "e7fb52f8",
  localNetworkBoundary: "affec941",
  tokenRefreshBoundary: "f8d89942",
  authDrainBoundary: "2cbb2879",
  backendBinding,
  attemptKind:
    "finite six-shot focus:390 normal,1440 normal,320 text200; bootstrap plus two exact packing pages; no calibration or fixture release",
  buildId: recorded.build.buildId,
  buildFingerprint: recorded.fingerprint,
  helperHashes: reviewedHashes,
  cacheActionIdentity,
  preflight: {
    sourceBuild: true,
    servedAsset: true,
    helperPins: true,
    cacheIdentity: true,
    backendDeployment: true,
  },
  postflight: { verified: false },
  probeSha256: sha256(readFileSync(import.meta.filename)),
  reachedCatalogue: false,
  gotoCompleted: false,
  exactCatalogueUrlReached: false,
  clerkSessionPresent: false,
  productLinkReady: false,
  convexTokenAcquired: false,
  callbackEntered: false,
  callbackCompleted: false,
  sessionCheckpoints: [],
  sessionFailure: null,
  authHandlerLifecycle: [],
  httpHandlerErrors: [],
  authDrainSummary: null,
  failureReadiness: null,
  completed: false,
  redirectDiagnostics: [],
  publicScriptDiagnostics: [],
  authPurposeDiagnostics: [],
  refusedRequestDiagnostics: [],
  documentBudget: {
    operation: "compatibility",
    documentBudget: 2,
    plannedPaths: ["/th/sign-in", "/th/finished-goods"],
    admitted: null,
    touches: null,
    sessionTouches: [],
    routePhaseBudget: 2,
    routePhasesConsumed: null,
    transitionKind: null,
  },
  exactOwnedSessionBound: false,
  fullSuccess: false,
  focusBudget: null,
  focusResults: [],
  focusRouteHashes: focusPlan.routeHashes,
  focusScenarios: focusPlan.scenarios,
  historicalUnknownTickets:
    "Unresolved; this probe cannot reclassify prior attempts",
  runtimeLimit:
    "Auth SDK cleanup transport has no added deadline; outer process termination is never cleanup success",
};
const attempt = `focus-${Date.now()}`;
const out = `output/ui-loop/s3/loop-${loop}/${attempt}`;
const privateOut = `output/ui-loop/s3/private-focus/${attempt}`;
mkdirSync(out, { recursive: true });
mkdirSync(privateOut, { recursive: true, mode: 0o700 });
const axeSource = readFileSync(
  createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  "utf8",
);
const assertHealthy = () => {
  if (
    accounting.state.refusals.length ||
    accounting.state.uncertainties.length ||
    accounting.state.deliveries.length
  )
    throw Error("Focus accounting unsafe");
};
try {
  await withSession(
    (session) =>
      runFocusProof(session, {
        out,
        privateOut,
        axeSource,
        assertHealthy,
        results: report.focusResults,
      }),
    {
      operation: "focus",
      accounting,
      onDiagnostic: (event) => {
        if (event.kind === "focus-document-budget") report.focusBudget = event;
        if (event.kind === "owned-http-handler-error")
          report.httpHandlerErrors.push(event);
        if (event.kind === "auth-handler-lifecycle")
          report.authHandlerLifecycle.push(event);
        if (event.kind === "auth-drain-summary")
          report.authDrainSummary = event;
        if (event.kind === "session-checkpoint") {
          report.sessionCheckpoints.push(event);
          if (event.phase === "goto") report.gotoCompleted = true;
          if (event.phase === "catalogue-url") {
            report.exactCatalogueUrlReached =
              event.exactCatalogueMatches === true;
            report.reachedCatalogue = report.exactCatalogueUrlReached;
          }
          if (event.phase === "clerk-session")
            report.clerkSessionPresent = true;
          if (event.phase === "session-binding")
            report.exactOwnedSessionBound = event.durableOwnedMatches === true;
          if (event.phase === "product-link") report.productLinkReady = true;
          if (event.phase === "convex-token")
            report.convexTokenAcquired = event.tokenPresent === true;
          if (event.phase === "callback-entered") report.callbackEntered = true;
          if (event.phase === "callback-completed")
            report.callbackCompleted = true;
          console.log(JSON.stringify(event));
        }
        if (event.kind === "session-failure") {
          report.sessionFailure = event;
          console.log(JSON.stringify(event));
        }
        if (event.kind === "session-failure-readiness") {
          report.failureReadiness = event;
          console.log(JSON.stringify(event));
        }
        if (event.phase === "permission-denied")
          report.refusedRequestDiagnostics.push(event);
        if (event.kind === "auth-document-budget")
          report.documentBudget = {
            operation: "compatibility",
            documentBudget: event.documentBudget,
            plannedPaths: event.plannedPaths,
            admitted: event.admitted,
            touches: event.touches,
            sessionTouches: event.sessionTouches,
            routePhaseBudget: event.routePhaseBudget,
            routePhasesConsumed: event.routePhasesConsumed,
            transitionKind: event.transitionKind,
          };
        if (
          event.kind === "auth-http-delivery" &&
          [
            "environment-touch",
            "sign-in",
            "auth",
            "auth-cache-write",
            "session-touch",
          ].includes(event.purpose)
        )
          report.authPurposeDiagnostics.push({
            deliverySequence: event.deliverySequence,
            purpose: event.purpose,
            method: "POST",
            override: event.purpose === "environment-touch" ? "PATCH" : null,
            intent: [
              "select_org",
              "select_session",
              "focus",
              "[absent]",
            ].includes(event.intent)
              ? event.intent
              : null,
            capability: [
              "exact-current-document",
              "owned-initial-ticket-removal",
              "unique-durable-owned-sdk-token",
            ].includes(event.capability)
              ? event.capability
              : null,
          });
        if (event.kind?.startsWith("auth-redirect-"))
          report.redirectDiagnostics.push(event);
        if (event.kind?.startsWith("clerk-asset-"))
          report.publicScriptDiagnostics.push(event);
      },
    },
  );
  report.completed = true;
} catch {
  // withSession emits only its redacted transport/cleanup diagnostics.
  report.completed = false;
} finally {
  report.finishedAt = new Date().toISOString();
  report.privateAuthReceipts = existsSync(privateDirectory)
    ? readdirSync(privateDirectory)
        .filter((name) => !before.has(name))
        .map((name) => `${privateDirectory}/${name}`)
    : [];
  report.accounting = {
    authDeliveries: accounting.state.authDeliveries.map(
      ({ status, httpStatus }) => ({ status, httpStatus }),
    ),
    applicationMutationDeliveries: accounting.state.deliveries.length,
    refusals: accounting.state.refusals.length,
    uncertainties: accounting.state.uncertainties.length,
    sessionsClosed: accounting.state.sessionsClosed,
    transportsClosed: accounting.state.transportsClosed,
    safe: accounting.safe(),
  };
  report.cleanupOutcomes = report.privateAuthReceipts.map((path) => {
    const receipt = JSON.parse(readFileSync(path, "utf8"));
    return {
      receipt: path,
      privateMode0600: (statSync(path).mode & 0o777) === 0o600,
      ticketDelivery: receipt.ticket?.delivery,
      ticketStatus: receipt.ticket?.status,
      ticketStatusSource:
        receipt.ticket?.cleanupBasis === "revoked"
          ? "revoke-response"
          : "initial-create-response",
      ticketConsumptionConfirmed:
        receipt.ticket?.consumption?.status === "confirmed",
      ticketCleanupBasis: receipt.ticket?.cleanupBasis,
      consumedCleanupVerified: confirmedConsumedCleanup(receipt),
      ticketRevoke: receipt.ticket?.revoke,
      sessionRevoke: receipt.session?.revoke,
      sessionReadbackVerified: receipt.session?.verified === true,
      failures: receipt.failures,
    };
  });
  try {
    recorded.verify();
    verifyHelpers();
    verifyBackend();
    await recorded.verifyServed(base);
    if (
      JSON.stringify(loadReviewedCacheAction().proof) !==
      JSON.stringify(cacheActionIdentity)
    )
      throw Error("Recorded cache identity changed");
    report.postflight = {
      verified: true,
      sourceBuild: true,
      servedAsset: true,
      helperPins: true,
      cacheIdentity: true,
      backendDeployment: true,
    };
  } catch {
    report.postflight = { verified: false };
  }
  report.fullSuccess =
    report.completed &&
    report.gotoCompleted &&
    report.exactCatalogueUrlReached &&
    report.clerkSessionPresent &&
    report.productLinkReady &&
    report.convexTokenAcquired &&
    report.callbackEntered &&
    report.callbackCompleted &&
    report.authDrainSummary?.frozen === true &&
    report.authDrainSummary.pendingHandlers === 0 &&
    report.authDrainSummary.deliveries.every(
      (entry) => entry.responseComplete && entry.fulfilled && !entry.errorType,
    ) &&
    report.authDrainSummary.cancellations.every(
      (entry) => entry.abortConfirmed && !entry.errorType,
    ) &&
    report.postflight.verified &&
    report.reachedCatalogue &&
    report.exactOwnedSessionBound &&
    report.documentBudget.routePhaseBudget === 2 &&
    report.documentBudget.routePhasesConsumed === 2 &&
    ((report.documentBudget.transitionKind === "same-document" &&
      report.documentBudget.admitted === 1) ||
      (report.documentBudget.transitionKind === "new-document" &&
        report.documentBudget.admitted === 2)) &&
    report.documentBudget.admitted >= 1 &&
    report.documentBudget.admitted <= 2 &&
    report.documentBudget.touches >= 1 &&
    report.documentBudget.touches <= report.documentBudget.admitted &&
    report.focusBudget?.contexts === 3 &&
    report.focusBudget.pages === 3 &&
    report.focusBudget.documentBudget === 4 &&
    report.focusBudget.routePhaseBudget === 4 &&
    report.focusBudget.documents.length === 3 &&
    report.focusBudget.documents.reduce((n, d) => n + d.admitted, 0) <= 4 &&
    report.focusBudget.documents.reduce(
      (n, d) => n + d.routePhasesConsumed,
      0,
    ) === 4 &&
    report.focusBudget.documents
      .slice(1)
      .every(
        (d, i) =>
          d.role === ["th", "en"][i] &&
          d.admitted === 1 &&
          d.routePhasesConsumed === 1 &&
          d.documentBudget === 1 &&
          d.touches <= 1,
      ) &&
    report.focusResults.length === 6 &&
    report.focusResults.every((r) => r.passed) &&
    report.focusResults.filter((r) => r.width === 320).length === 2 &&
    report.focusResults
      .filter((r) => r.width === 320)
      .every(
        (r) =>
          r.scenario === "text200" &&
          r.actionsWrapped &&
          r.textScale?.allDoubled &&
          r.textScale.rootFontBefore === r.textScale.rootFontAfter,
      ) &&
    report.authPurposeDiagnostics.filter(
      (event) => event.purpose === "environment-touch",
    ).length ===
      report.focusBudget.documents.reduce((n, d) => n + d.touches, 0) &&
    report.authPurposeDiagnostics.filter((event) => event.purpose === "sign-in")
      .length === 1 &&
    report.authPurposeDiagnostics.filter(
      (event) => event.purpose === "auth-cache-write",
    ).length <= 1 &&
    report.focusBudget.documents.every(
      (d) =>
        d.sessionTouches.length === d.admitted &&
        d.sessionTouches.every(
          (entry, index) =>
            entry.document === index + 1 &&
            entry.intents.length <= 4 &&
            new Set(entry.intents).size === entry.intents.length &&
            entry.intents.every((intent) =>
              ["select_org", "select_session", "focus", "[absent]"].includes(
                intent,
              ),
            ),
        ),
    ) &&
    report.focusBudget.documents.reduce(
      (total, d) =>
        total + d.sessionTouches.reduce((n, e) => n + e.intents.length, 0),
      0,
    ) ===
      report.authPurposeDiagnostics.filter(
        (event) => event.purpose === "session-touch",
      ).length &&
    accounting.safe() &&
    !accounting.state.refusals.length &&
    !accounting.state.uncertainties.length &&
    accounting.state.deliveries.length === 0 &&
    report.cleanupOutcomes.length === 1 &&
    report.cleanupOutcomes.every(
      (item) =>
        item.privateMode0600 &&
        item.ticketDelivery === "responded" &&
        ((item.ticketStatus === "revoked" &&
          item.ticketRevoke === "responded") ||
          item.consumedCleanupVerified) &&
        item.sessionRevoke === "responded" &&
        item.sessionReadbackVerified &&
        item.failures?.length === 0,
    );
  const receipt = `${out}/runtime-focus.json`;
  writeFileSync(receipt, JSON.stringify(report, null, 2) + "\n", {
    flag: "wx",
  });
  console.log(JSON.stringify({ receipt, ...report }));
}
if (
  !report.fullSuccess ||
  !accounting.safe() ||
  accounting.state.deliveries.length
)
  process.exitCode = 1;
