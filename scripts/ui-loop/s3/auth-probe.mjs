import { confirmedConsumedCleanup } from "./auth-lifecycle.mjs";
// One coordinator-authorized compatibility probe. No fixture/business writes.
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
  loop !== "1" ||
  base !== "http://localhost:3173" ||
  recorded.build.sourceCommit !== "585262daa9bf314b2baf1e3a135c87afd05f2367" ||
  recorded.build.buildId !== "Sj8B06ynG0pYehEEg2v5z" ||
  recorded.fingerprint !==
    "9b35ffa3ccf89925789a37e3e81e3fd4d39e9e41d4b1525b33a4c92a7b324e4f"
)
  throw Error("Compatibility release does not match this app/build");
recorded.verify();
await recorded.verifyServed(base);
const privateDirectory = "output/ui-loop/s3/private-auth";
const before = new Set(
  existsSync(privateDirectory) ? readdirSync(privateDirectory) : [],
);
const accounting = createAccounting();
const reviewedHashes = {
  "recorded-build.mjs":
    "34a11f64f72ffe72ab6c14216ae54d8b2c2993062f2c6f89c77fcc62e7af2138",
  "auth-redirects.mjs":
    "792222f75af615202bc28a6c8ba683a647fe50ca3aa2418e613bbb5e4058c0f8",
  "runtime-guards.mjs":
    "638a263ae1f535366b22df161bf16ce21f981743307962eacd83944a033560f5",
  "clerk-asset.mjs":
    "4b80295491e65b2b02a1082ffe613745072d3a061aacd5370311c4ef53248f13",
  "clerk-cache-action.mjs":
    "ccd9d62f37781960fd053dae08b21662294518b400ff0c24d5568fc32c7606a2",
  "auth-lifecycle.mjs":
    "62b64129ff05a127c426160409cdf290491c0d643560f6791e30eb8b27cef8c6",
  "session-teardown.mjs":
    "d15a6b3d26a546202273a05b7a0af7c6e89c41b9eaeeec48e1d995456e62c2fa",
  "auth-http.mjs":
    "ad463a807780674e3e28fbdac4648b2fed07f8dee8de1ad0bb68f6127ee80133",
  "document-budget.mjs":
    "5595683a22ce4640253471be13a8cf322dc52fc7d6671fd91ee9ba21cf6e3cfb",
  "http-diagnostics.mjs":
    "97610316229551edc363382d46758fcf8ef48fcaf2446036b5403e1ecf188125",
  "capture-read-faults.mjs":
    "e456782368ae6038c914bf6ca014a95b5e9680edcb5f33400ccd7a9afa645e6a",
  "document-diagnostics.mjs":
    "9f70266abf44e2aadc2f4aec6be4a1c2ba43f13eef98859a0213b787a1a616d1",
  "auth-capabilities.mjs":
    "84ae887dce8a310db984760415d5272e07b890d8e1719a666f7453e9fb69ca7f",
  "route-transition.mjs":
    "6a08d55f42738e435ac08758cab4a5e02095c36bae283fd6f3b02e8f12dd8e15",
  "session.mjs":
    "1d4965b88ffeb54fbb1ac8a63b504b0b94b22004bb4ee52bc5fd57a529dcb6d1",
  "session-diagnostics.mjs":
    "0e077b86c79d00dcf02d2662b0bd1846030b75245aa188d814e34037f3a269f4",
  "local-network.mjs":
    "4a289bbd35a1d24928899733ca0bd3a652405aa3c600e9235a8ce62bcd374edd",
  "auth-drain.mjs":
    "940ad71f3c9f67a2a6b28327e56209b55f23fc13399eecb1f92f3286f98ae957",
};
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
    "single readiness verification with reviewed bounded final-session auth drain; unchanged exact refresh pair and app-origin LNA; no per-context capture release",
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
  historicalUnknownTickets:
    "Unresolved; this probe cannot reclassify prior attempts",
  runtimeLimit:
    "Auth SDK cleanup transport has no added deadline; outer process termination is never cleanup success",
};
try {
  await withSession(async () => {}, {
    accounting,
    failureScreenshotPath: `output/ui-loop/s3/loop-1/readiness-failure-${Date.now()}.png`,
    onDiagnostic: (event) => {
      if (event.kind === "owned-http-handler-error")
        report.httpHandlerErrors.push(event);
      if (event.kind === "auth-handler-lifecycle")
        report.authHandlerLifecycle.push(event);
      if (event.kind === "auth-drain-summary") report.authDrainSummary = event;
      if (event.kind === "session-checkpoint") {
        report.sessionCheckpoints.push(event);
        if (event.phase === "goto") report.gotoCompleted = true;
        if (event.phase === "catalogue-url") {
          report.exactCatalogueUrlReached =
            event.exactCatalogueMatches === true;
          report.reachedCatalogue = report.exactCatalogueUrlReached;
        }
        if (event.phase === "clerk-session") report.clerkSessionPresent = true;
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
  });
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
    report.authPurposeDiagnostics.filter(
      (event) => event.purpose === "environment-touch",
    ).length === report.documentBudget.touches &&
    report.authPurposeDiagnostics.filter((event) => event.purpose === "sign-in")
      .length === 1 &&
    report.authPurposeDiagnostics.filter(
      (event) => event.purpose === "auth-cache-write",
    ).length <= 1 &&
    report.documentBudget.sessionTouches.length ===
      report.documentBudget.admitted &&
    report.documentBudget.sessionTouches.every(
      (entry, index) =>
        entry.document === index + 1 &&
        entry.intents.length <= 4 &&
        new Set(entry.intents).size === entry.intents.length &&
        entry.intents.every((intent) =>
          ["select_org", "select_session", "focus", "[absent]"].includes(
            intent,
          ),
        ),
    ) &&
    report.documentBudget.sessionTouches.reduce(
      (total, entry) => total + entry.intents.length,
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
  const receipt = `output/ui-loop/s3/loop-${loop}/auth-compatibility-${Date.now()}.json`;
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
