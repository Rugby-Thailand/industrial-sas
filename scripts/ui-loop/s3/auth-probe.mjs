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
    "b08771c6e497eb33a423c09c520f94ac29570c5402bddf736ee45f40af9e0edc",
  "clerk-asset.mjs":
    "5b3bc68eb892fdf2444c81b42bdaab648277a7e7ea22ad09e5cd83779e13f4f5",
  "auth-lifecycle.mjs":
    "2867c5fc3422ae2910d1940b1a79461aff6a8c75722f939a2313024b78435567",
  "session-teardown.mjs":
    "42670bb55fe1fb273b2f89daa6bb33d94a09314bfab6eebf845b86a4d22b9137",
  "session.mjs":
    "6c816428fc51775460dd1ab8e9336de00fc3f08935d2e9e9ad910895e958b008",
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
  historicalUnknownTickets:
    "Unresolved; this probe cannot reclassify prior attempts",
  runtimeLimit:
    "Auth SDK cleanup transport has no added deadline; outer process termination is never cleanup success",
};
try {
  await withSession(
    async () => {
      report.reachedCatalogue = true;
    },
    {
      accounting,
      onDiagnostic: (event) => {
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
      ticketRevoke: receipt.ticket?.revoke,
      sessionRevoke: receipt.session?.revoke,
      sessionReadbackVerified: receipt.session?.verified === true,
      failures: receipt.failures,
    };
  });
  const receipt = `output/ui-loop/s3/loop-${loop}/auth-compatibility-${Date.now()}.json`;
  writeFileSync(receipt, JSON.stringify(report, null, 2) + "\n", {
    flag: "wx",
  });
  console.log(JSON.stringify({ receipt, ...report }));
}
recorded.verify();
verifyHelpers();
if (
  !report.completed ||
  !accounting.safe() ||
  accounting.state.deliveries.length
)
  process.exitCode = 1;
