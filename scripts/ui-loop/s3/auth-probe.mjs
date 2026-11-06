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
    "a093f20bbac4952bcf0fa08d7147488ecfca8b997d1203c0f11f22b054a41667",
  "clerk-asset.mjs":
    "4b80295491e65b2b02a1082ffe613745072d3a061aacd5370311c4ef53248f13",
  "auth-lifecycle.mjs":
    "2867c5fc3422ae2910d1940b1a79461aff6a8c75722f939a2313024b78435567",
  "session-teardown.mjs":
    "42670bb55fe1fb273b2f89daa6bb33d94a09314bfab6eebf845b86a4d22b9137",
  "session.mjs":
    "f75d39a1837a3c8642f5e96d190205e09f91d019e0bb39e8953b67b6ec304ba1",
  "auth-http.mjs":
    "32cbc02d7d34a23dd2323ac3a40bba2fecb9ac03b02186ae30a372a117d1ebf1",
  "document-budget.mjs":
    "63b75f712d7f757e8b34b0774323b0e0e85c1945a9a49db5504eb64fa5b5c55e",
  "http-diagnostics.mjs":
    "9d640e1f055a55d8e45b7b16ce8f0923943a76c9690cff00fe49073d5029b6bf",
  "capture-read-faults.mjs":
    "e456782368ae6038c914bf6ca014a95b5e9680edcb5f33400ccd7a9afa645e6a",
};
const verifyHelpers = () => {
  for (const [file, expected] of Object.entries(reviewedHashes))
    if (sha256(readFileSync(`scripts/ui-loop/s3/${file}`)) !== expected)
      throw Error("Reviewed auth helper changed");
};
verifyHelpers();
const report = {
  startedAt: new Date().toISOString(),
  appBase: base,
  sourceCommit: recorded.build.sourceCommit,
  buildId: recorded.build.buildId,
  buildFingerprint: recorded.fingerprint,
  helperHashes: reviewedHashes,
  probeSha256: sha256(readFileSync(import.meta.filename)),
  reachedCatalogue: false,
  completed: false,
  redirectDiagnostics: [],
  publicScriptDiagnostics: [],
  authPurposeDiagnostics: [],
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
  report.fullSuccess =
    report.completed &&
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
recorded.verify();
verifyHelpers();
if (
  !report.fullSuccess ||
  !accounting.safe() ||
  accounting.state.deliveries.length
)
  process.exitCode = 1;
