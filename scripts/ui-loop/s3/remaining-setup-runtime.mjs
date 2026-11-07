import { confirmedConsumedCleanup } from "./auth-lifecycle.mjs";
// Exact original operations2–10; archived runners remain immutable. NOT released.
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { runUnitsCards } from "./units-cards-core.mjs";
import { loadSetupBatch, setupStateEvidence } from "./setup-series-plan.mjs";
import { captureOwnedState } from "./capture-owned-core.mjs";
import { openRemainingAttempt } from "./remaining-setup-ledger.mjs";
import {
  awaitRemainingGuard,
  createRemainingStore,
  verifyRemainingBoundary,
} from "./remaining-setup-control.mjs";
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

const boundary = JSON.parse(
  readFileSync(
    "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/remaining-setup-boundary.json",
    "utf8",
  ),
);
if (boundary.liveRelease !== "root-reviewed-remaining-setup-02-10")
  throw Error("Setup series live operation has not been released");
const admission = await awaitRemainingGuard();
const seriesAttempt = openRemainingAttempt(
  admission,
  createRemainingStore(admission.operation),
);
let seriesPhase = "preflight";
process.once("exit", () => seriesAttempt.fail(seriesPhase));
const loop = process.argv[2];
if (!/^\d+$/.test(loop ?? "")) throw Error("Expected numeric loop");
const base = stage3AppBase();
process.env.UI_LOOP_BASE_URL = base;
const recorded = recordedBuild(loop);
if (
  loop !== "5" ||
  base !== "http://localhost:3173" ||
  recorded.build.sourceCommit !== "bcdabcf366ba52216fcc6dadf9048a4b260fbbe8" ||
  recorded.build.buildId !== "Y25a37TZriCUpCaMx-gY0" ||
  recorded.fingerprint !==
    "f5ca4cc342787f0ab93a6be9818cbfa9ad27d52f24d2db95b39d5bec499c94b6"
)
  throw Error("Compatibility release does not match this app/build");
recorded.verify();
await recorded.verifyServed(base);
const privateDirectory = "output/ui-loop/s3/private-auth";
const before = new Set(
  existsSync(privateDirectory) ? readdirSync(privateDirectory) : [],
);
const accounting = createAccounting();
const reviewedHashes = boundary.helperHashes;
const unitsCardsPlan = seriesAttempt.loadPlan();
const verifyHelpers = () => {
  verifyRemainingBoundary();
  loadSetupBatch(seriesAttempt.batch); // Revalidate exact immutable table/manifest/fixture before and after auth.
  if (sha256(readFileSync(import.meta.filename)) !== boundary.runnerSha256)
    throw Error("Pinned initial series runner changed");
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
  operationBoundary: "remaining-setup-02-10",
  seriesBatch: seriesAttempt.batch,
  seriesAttemptId: seriesAttempt.attemptId,
  integratedMain: "786ac6f30ca92f26b7a8f721a0bba20d4e11e6fe",
  capabilityBoundary: "53414163",
  diagnosticsBoundary: "e7fb52f8",
  localNetworkBoundary: "affec941",
  tokenRefreshBoundary: "f8d89942",
  authDrainBoundary: "2cbb2879",
  backendBinding,
  attemptKind:
    "fixed setup/fault series batch; TH/light EN/dark; exact ordered local steps and scoped read substitution; zero business deliveries; own-key local restoration",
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
  setupSeriesBudget: null,
  captureResults: [],
  fixtureSha256: sha256(readFileSync("output/local-test-data.json")),
  manifestSha256: sha256(
    readFileSync(
      "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/screens.json",
    ),
  ),
  plannedShots: unitsCardsPlan.shots.map(
    ({
      role,
      path,
      locale,
      theme,
      width,
      height,
      deviceScaleFactor,
      coverage,
      label,
    }) => ({
      role,
      coverage,
      label,
      path,
      locale,
      theme,
      width,
      height,
      deviceScaleFactor,
    }),
  ),
  historicalUnknownTickets:
    "Unresolved; this probe cannot reclassify prior attempts",
  runtimeLimit:
    "Auth SDK cleanup transport has no added deadline; outer process termination is never cleanup success",
};
const attempt = `remaining-setup-${seriesAttempt.batch}-${seriesAttempt.attemptId}`;
const out = `${createRemainingStore(admission.operation).paths.operationRoot}/capture`;
const privateOut = `output/ui-loop/s3/private-captures/${attempt}`;
mkdirSync(out, { recursive: false });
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
    throw Error("Units/cards accounting unsafe");
};
try {
  seriesPhase = "operation";
  await withSession(
    (session) =>
      runUnitsCards(
        session,
        {
          out,
          privateOut,
          axeSource,
          assertHealthy,
          results: report.captureResults,
        },
        async (...args) => {
          const result = await captureOwnedState(...args);
          if (!result.error) {
            const aria = readFileSync(`${out}/${result.name}.aria.yml`, "utf8");
            result.stateEvidence = setupStateEvidence(
              unitsCardsPlan,
              args[2].role,
              aria,
            );
            if (!result.stateEvidence.passed)
              result.error =
                "Required setup ARIA evidence absent; stopping series";
          }
          return result;
        },
      ),
    {
      operation: "setup-series",
      setupBatchPlan: unitsCardsPlan,
      accounting,
      onDiagnostic: (event) => {
        if (event.kind === "setup-series-document-budget")
          report.setupSeriesBudget = event;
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
    report.setupSeriesBudget?.contexts === unitsCardsPlan.contexts &&
    report.setupSeriesBudget.pages === unitsCardsPlan.contexts &&
    report.setupSeriesBudget.documentBudget === unitsCardsPlan.documents &&
    report.setupSeriesBudget.routePhaseBudget === unitsCardsPlan.phases &&
    report.setupSeriesBudget.documents.length === unitsCardsPlan.contexts &&
    report.setupSeriesBudget.documents.reduce((n, d) => n + d.admitted, 0) <=
      unitsCardsPlan.documents &&
    report.setupSeriesBudget.documents.reduce(
      (n, d) => n + d.routePhasesConsumed,
      0,
    ) === unitsCardsPlan.phases &&
    report.setupSeriesBudget.documents
      .slice(1)
      .every(
        (d, i) =>
          d.role === unitsCardsPlan.shots[i].role &&
          JSON.stringify(d.plannedPaths) ===
            JSON.stringify(
              unitsCardsPlan.shots[i].screen.id === "fg-error"
                ? [
                    unitsCardsPlan.shots[i].path,
                    unitsCardsPlan.shots[i].finalPath,
                  ]
                : [unitsCardsPlan.shots[i].path],
            ) &&
          d.coverage === unitsCardsPlan.shots[i].coverage &&
          d.label === unitsCardsPlan.shots[i].label &&
          d.foregroundEntries ===
            unitsCardsPlan.shots[i].entry.foregroundEntriesMaximum &&
          d.foregroundBudget ===
            unitsCardsPlan.shots[i].entry.foregroundEntriesMaximum &&
          d.admitted === 1 &&
          d.routePhasesConsumed === unitsCardsPlan.shots[i].entry.routePhases &&
          d.documentBudget === 1 &&
          d.touches <= 1,
      ) &&
    report.captureResults.length === unitsCardsPlan.shots.length &&
    report.captureResults.every(
      (r, i) =>
        r.passed &&
        r.stateEvidence?.passed === true &&
        r.role === unitsCardsPlan.shots[i].role &&
        r.coverage === unitsCardsPlan.shots[i].coverage &&
        r.label === unitsCardsPlan.shots[i].label,
    ) &&
    report.authDrainSummary.contexts.length === unitsCardsPlan.contexts &&
    report.authDrainSummary.contexts.every(
      (c) =>
        c.frozen &&
        c.pendingHandlers === 0 &&
        c.deliveries.every(
          (d) => d.responseComplete && d.fulfilled && !d.errorType,
        ) &&
        c.cancellations.every((d) => d.abortConfirmed && !d.errorType),
    ) &&
    report.authPurposeDiagnostics.filter(
      (event) => event.purpose === "environment-touch",
    ).length ===
      report.setupSeriesBudget.documents.reduce((n, d) => n + d.touches, 0) &&
    report.authPurposeDiagnostics.filter((event) => event.purpose === "sign-in")
      .length === 1 &&
    report.authPurposeDiagnostics.filter(
      (event) => event.purpose === "auth-cache-write",
    ).length <= 1 &&
    report.setupSeriesBudget.documents.every(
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
    report.setupSeriesBudget.documents.reduce(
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
  const receipt = `${out}/runtime-remaining-setup.json`;
  writeFileSync(receipt, JSON.stringify(report, null, 2) + "\n", {
    flag: "wx",
  });
  console.log(JSON.stringify({ receipt, ...report }));
  if (report.fullSuccess) seriesAttempt.finish(receipt);
  else seriesAttempt.fail("operation");
}
if (
  !report.fullSuccess ||
  !accounting.safe() ||
  accounting.state.deliveries.length
)
  process.exitCode = 1;

if (process.connected) process.disconnect();
