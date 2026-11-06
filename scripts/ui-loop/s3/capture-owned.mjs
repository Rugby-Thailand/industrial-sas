import { confirmedConsumedCleanup } from "./auth-lifecycle.mjs";
// Stage3-only <=8-definition read-only capture batch. Run under shared lock,
// only after coordinator releases this adapter (separate from auth/focus probes).
import { createRequire } from "node:module";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  readdirSync,
  existsSync,
  copyFileSync,
  statSync,
} from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import * as sessionApi from "./session.mjs";
import { createAccounting } from "./runtime-guards.mjs";
import { recordedBuild, stage3AppBase, sha256 } from "./recorded-build.mjs";
import {
  validateCaptureDefinitions,
  captureVariants,
  captureOwnedState,
  fillFixture,
} from "./capture-owned-core.mjs";
const manifestPath =
  "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/screens.json";
export async function captureOwnedBatch(loop, ids) {
  if (!/^\d+$/.test(loop ?? "") || !ids?.length)
    throw Error("Expected loop and explicit Stage3 screen IDs");
  if (!sessionApi.CAPTURE_READ_FAULTS_FENCED)
    throw Error(
      "Owned read-fault integration is not installed; refusing before authentication",
    );
  const manifestBytes = readFileSync(manifestPath);
  const spec = JSON.parse(manifestBytes);
  const screens = ids.map((id) => {
    const screen = spec.screens.find((s) => s.id === id);
    if (!screen) throw Error("Unknown Stage3 screen");
    return screen;
  });
  validateCaptureDefinitions(screens);
  const fixture = JSON.parse(
    readFileSync("output/local-test-data.json", "utf8"),
  );
  // Missing fixture IDs fail before ticket creation; never silently skip states.
  for (const screen of screens) {
    fillFixture(screen.path, fixture);
    if (screen.ready) fillFixture(screen.ready, fixture);
  }
  const recorded = recordedBuild(loop);
  const base = stage3AppBase();
  process.env.UI_LOOP_BASE_URL = base;
  await recorded.verifyServed(base);
  const startedAt = new Date().toISOString();
  const attempt = `owned-capture-${Date.now()}`;
  const dir = resolve(`output/ui-loop/s3/loop-${loop}`);
  const out = `${dir}/${attempt}`;
  const privateOut = resolve(`output/ui-loop/s3/private-captures/${attempt}`);
  mkdirSync(out, { recursive: true });
  mkdirSync(privateOut, { recursive: true, mode: 0o700 });
  const authDir = "output/ui-loop/s3/private-auth";
  const before = new Set(existsSync(authDir) ? readdirSync(authDir) : []);
  const helperFiles = [
    "capture-owned.mjs",
    "capture-owned-core.mjs",
    "capture-read-faults.mjs",
    "session.mjs",
    "session-teardown.mjs",
    "auth-lifecycle.mjs",
    "auth-redirects.mjs",
    "runtime-guards.mjs",
    "auth-http.mjs",
    "document-budget.mjs",
    "clerk-cache-action.mjs",
    "http-diagnostics.mjs",
    "clerk-asset.mjs",
    "recorded-build.mjs",
  ];
  const helpers = Object.fromEntries(
    helperFiles.map((file) => [
      file,
      sha256(readFileSync(`scripts/ui-loop/s3/${file}`)),
    ]),
  );
  const accounting = createAccounting();
  const diagnostics = [];
  const results = [];
  const changes = readdirSync(dir)
    .filter((f) => /^changes(-.*)?\.json$/.test(f))
    .flatMap((f) => JSON.parse(readFileSync(`${dir}/${f}`, "utf8")));
  const axeSource = readFileSync(
    createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
    "utf8",
  );
  let completed = false;
  try {
    await sessionApi.withSession(
      async (session) => {
        const storageState = await session.context.storageState();
        for (const screen of screens)
          for (const variant of captureVariants(screen)) {
            results.push(
              await captureOwnedState(
                { ...session, storageState },
                screen,
                variant,
                { out, privateOut, axeSource, changes },
              ),
            );
            if (
              accounting.state.refusals.length ||
              accounting.state.uncertainties.length
            )
              throw Error(
                "Capture transport or closure refused; stopping batch",
              );
          }
      },
      { accounting, onDiagnostic: (event) => diagnostics.push(event) },
    ); // No onMutation.
    completed = true;
  } catch {
    // withSession emits only redacted auth/cleanup data; exact capture errors are private.
    completed = false;
  }
  const cleanup = readdirSync(authDir)
    .filter((f) => !before.has(f))
    .map((file) => {
      const path = `${authDir}/${file}`;
      const receipt = JSON.parse(readFileSync(path, "utf8"));
      return {
        receipt: path,
        privateMode0600: (statSync(path).mode & 0o777) === 0o600,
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
  const report = {
    stage: 3,
    loop,
    startedAt,
    capturedAt: new Date().toISOString(),
    attempt,
    sourceCommit: recorded.sourceCommit ?? recorded.build.sourceCommit,
    buildId: recorded.build.buildId,
    buildFingerprint: recorded.fingerprint,
    manifestSha256: sha256(manifestBytes),
    helperHashes: helpers,
    requestedScreens: ids,
    variants: ["th-light", "en-dark"],
    persona: "admin",
    results,
    completed,
    diagnostics,
    cleanup,
    accounting: {
      safe: accounting.safe(),
      refusals: accounting.state.refusals.length,
      uncertainties: accounting.state.uncertainties.length,
      applicationMutationDeliveries: accounting.state.deliveries.length,
      sessionsClosed: accounting.state.sessionsClosed,
      transportsClosed: accounting.state.transportsClosed,
      authDeliveries: accounting.state.authDeliveries.map(
        ({ status, httpStatus }) => ({ status, httpStatus }),
      ),
    },
    limitations: [
      "Admin only; no worker permission proof",
      "Auth SDK cleanup transport has no added deadline; outer termination is never cleanup success",
      "No physical camera or keyboard proof",
      "Read faults exercise classified query transport; not real backend failure",
      "Raw runtime errors/console messages preserved privately0600; public fingerprints do not establish expected errors without review",
    ],
  };
  writeFileSync(
    `${out}/captures.json`,
    JSON.stringify(report, null, 2) + "\n",
    { flag: "wx" },
  );
  recorded.verify();
  if (
    sha256(readFileSync(manifestPath)) !== report.manifestSha256 ||
    helperFiles.some(
      (f) => sha256(readFileSync(`scripts/ui-loop/s3/${f}`)) !== helpers[f],
    )
  )
    throw Error("Capture source/helper boundary changed");
  if (completed && accounting.safe() && !accounting.state.deliveries.length) {
    const canonical = `${dir}/captures.json`;
    const previous = existsSync(canonical)
      ? JSON.parse(readFileSync(canonical, "utf8"))
      : undefined;
    if (previous && previous.buildFingerprint !== recorded.fingerprint)
      throw Error("Refusing mixed-build capture merge");
    const names = new Set(results.map((r) => r.name));
    for (const file of readdirSync(out))
      if (/\.(png|yml)$/.test(file))
        copyFileSync(`${out}/${file}`, `${dir}/${file}`);
    const merged = {
      ...report,
      results: [
        ...(previous?.results ?? []).filter((r) => !names.has(r.name)),
        ...results,
      ],
      batchSources: [
        ...(previous?.batchSources ?? []),
        {
          attempt,
          sourceCommit: report.sourceCommit,
          buildId: report.buildId,
          buildFingerprint: report.buildFingerprint,
          capturedAt: report.capturedAt,
        },
      ],
    };
    writeFileSync(canonical, JSON.stringify(merged, null, 2) + "\n");
  }
  const objectiveProblems = results.filter(
    (r) =>
      r.error ||
      r.overflowPx > 0 ||
      r.consoleErrors.length ||
      r.axe?.some((v) => ["serious", "critical"].includes(v.impact)),
  ).length;
  console.log(
    JSON.stringify({
      receipt: `${out}/captures.json`,
      captured: results.length,
      expected: screens.flatMap(captureVariants).length,
      completed,
      objectiveProblems,
      accounting: report.accounting,
      cleanup,
    }),
  );
  if (
    !completed ||
    !accounting.safe() ||
    accounting.state.deliveries.length ||
    objectiveProblems ||
    results.length !== screens.flatMap(captureVariants).length
  )
    process.exitCode = 1;
  return report;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  await captureOwnedBatch(process.argv[2], process.argv[3]?.split(","));
