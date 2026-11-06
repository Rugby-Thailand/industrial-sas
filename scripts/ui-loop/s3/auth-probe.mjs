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
    "989866dfc70fe07ee2e92bc99eafd882674ee0070f5411f60e43445e47296925",
  "clerk-asset.mjs":
    "4b80295491e65b2b02a1082ffe613745072d3a061aacd5370311c4ef53248f13",
  "clerk-cache-action.mjs":
    "ccd9d62f37781960fd053dae08b21662294518b400ff0c24d5568fc32c7606a2",
  "auth-lifecycle.mjs":
    "62b64129ff05a127c426160409cdf290491c0d643560f6791e30eb8b27cef8c6",
  "session-teardown.mjs":
    "42670bb55fe1fb273b2f89daa6bb33d94a09314bfab6eebf845b86a4d22b9137",
  "session.mjs":
    "6a8f1e304240ada1d0ae319d862d03c382778b08783049abfbe4beb7ca960bcc",
  "auth-http.mjs":
    "b1d275997dc98d00cdc56ca16f526ff506d1e93f29c0b79f7224e01a491ab08e",
  "document-budget.mjs":
    "de4e23db1b08e1b3658812adc25edc6491203a982bf4cb01d193f70956d41167",
  "http-diagnostics.mjs":
    "db0a1460d7001ca9477f702f796272c1f7f7c722d5cb0e2c29828084032a025d",
  "capture-read-faults.mjs":
    "e456782368ae6038c914bf6ca014a95b5e9680edcb5f33400ccd7a9afa645e6a",
  "document-diagnostics.mjs":
    "c1d0b697fa24b135cfe400e2cd62b2c7033bb9babdee08cacbc86faf21a744e8",
  "auth-capabilities.mjs":
    "9e35ef160a12ed164144a29e1c1c8f19c903cf61712efa9582447e1875a53407",
};
const verifyHelpers = () => {
  for (const [file, expected] of Object.entries(reviewedHashes))
    if (sha256(readFileSync(`scripts/ui-loop/s3/${file}`)) !== expected)
      throw Error("Reviewed auth helper changed");
};
verifyHelpers();
const cacheActionIdentity = loadReviewedCacheAction().proof;
const report = {
  startedAt: new Date().toISOString(),
  appBase: base,
  sourceCommit: recorded.build.sourceCommit,
  capabilityBoundary: "12d096e4",
  buildId: recorded.build.buildId,
  buildFingerprint: recorded.fingerprint,
  helperHashes: reviewedHashes,
  cacheActionIdentity,
  preflight: {
    sourceBuild: true,
    servedAsset: true,
    helperPins: true,
    cacheIdentity: true,
  },
  postflight: { verified: false },
  probeSha256: sha256(readFileSync(import.meta.filename)),
  reachedCatalogue: false,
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
  },
  exactOwnedSessionBound: false,
  fullSuccess: false,
  historicalUnknownTickets:
    "Unresolved; this probe cannot reclassify prior attempts",
  runtimeLimit:
    "Auth SDK cleanup transport has no added deadline; outer process termination is never cleanup success",
};
try {
  await withSession(
    async () => {
      report.reachedCatalogue = true;
      // withSession reaches this callback only after exact returned/observed session equality.
      report.exactOwnedSessionBound = true;
    },
    {
      accounting,
      onDiagnostic: (event) => {
        if (event.phase === "permission-denied")
          report.refusedRequestDiagnostics.push(event);
        if (event.kind === "auth-document-budget")
          report.documentBudget = {
            operation: "compatibility",
            documentBudget: event.documentBudget,
            plannedPaths: event.plannedPaths,
            admitted: event.admitted,
            touches: event.touches,
          };
        if (
          event.kind === "auth-http-delivery" &&
          ["environment-touch", "sign-in", "auth", "auth-cache-write"].includes(
            event.purpose,
          )
        )
          report.authPurposeDiagnostics.push({
            purpose: event.purpose,
            method: "POST",
            override: event.purpose === "environment-touch" ? "PATCH" : null,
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
    };
  } catch {
    report.postflight = { verified: false };
  }
  report.fullSuccess =
    report.completed &&
    report.postflight.verified &&
    report.reachedCatalogue &&
    report.exactOwnedSessionBound &&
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
