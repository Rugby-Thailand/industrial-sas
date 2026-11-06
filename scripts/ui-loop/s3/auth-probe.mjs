// One coordinator-authorized compatibility probe. No fixture/business writes.
// Run only after explicit auth release, under the shared heavy wrapper.
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { createAccounting } from "./runtime-guards.mjs";
import { recordedBuild } from "./recorded-build.mjs";
import { withSession } from "./session.mjs";

const loop = process.argv[2];
if (!/^\d+$/.test(loop ?? "")) throw Error("Expected numeric loop");
const recorded = recordedBuild(loop);
recorded.verify();
await recorded.verifyServed(process.env.UI_LOOP_BASE_URL);
const privateDirectory = "output/ui-loop/s3/private-auth";
const before = new Set(
  existsSync(privateDirectory) ? readdirSync(privateDirectory) : [],
);
const accounting = createAccounting();
const report = {
  startedAt: new Date().toISOString(),
  sourceCommit: recorded.build.sourceCommit,
  buildId: recorded.build.buildId,
  reachedCatalogue: false,
  completed: false,
  historicalUnknownTickets:
    "Unresolved; this probe cannot reclassify prior attempts",
};
try {
  await withSession(
    async () => {
      report.reachedCatalogue = true;
    },
    { accounting },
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
  const receipt = `output/ui-loop/s3/loop-${loop}/auth-compatibility-${Date.now()}.json`;
  writeFileSync(receipt, JSON.stringify(report, null, 2) + "\n", {
    flag: "wx",
  });
  console.log(JSON.stringify({ receipt, ...report }));
}
recorded.verify();
if (
  !report.completed ||
  !accounting.safe() ||
  accounting.state.deliveries.length
)
  process.exitCode = 1;
