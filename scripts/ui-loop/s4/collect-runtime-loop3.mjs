// Final read-only evidence aggregation. Failed cases remain failed; no scoring.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { buildEvidence } from "./build-evidence.mjs";
const loop = Number(process.argv[2]);
if (!Number.isSafeInteger(loop) || loop < 3) throw Error("Pass a new loop");
const dir = `output/ui-loop/s4/loop-${loop}`,
  build = buildEvidence(dir);
if (existsSync(`${dir}/runtime-bundle.json`))
  throw Error("Runtime bundle already frozen");
const inputs = [];
const hash = (value) => createHash("sha256").update(value).digest("hex");
function artifact(path) {
  const bytes = readFileSync(path);
  if (!inputs.some((input) => input.path === path))
    inputs.push({ path, sha256: hash(bytes) });
  return path;
}
function pairedAssets(name) {
  artifact(`${dir}/${name}.aria.yml`);
  return artifact(`${dir}/${name}.png`);
}
function read(name) {
  const path = `${dir}/${name}`,
    bytes = readFileSync(path),
    value = JSON.parse(bytes);
  if (value.build && JSON.stringify(value.build) !== JSON.stringify(build))
    throw Error(`Different build in ${name}`);
  inputs.push({ path, sha256: hash(bytes) });
  return value;
}
const navigation = read("runtime-qa.json");
if (navigation.total !== 32 || navigation.checks.length !== 32)
  throw Error("Navigation variants incomplete");
const variants = ["th-mobile", "th-desktop", "en-mobile", "en-desktop"];
const malformed = variants.map((variant) => {
  const report = read(`malformed-runtime-${variant}.json`);
  if (report.checks.length !== 6)
    throw Error(`Malformed group incomplete: ${variant}`);
  for (const check of report.checks) {
    const path = `${dir}/malformed-failed-${variant}-${check.route}-${check.arrival}.png`;
    if (!check.passed && existsSync(path)) artifact(path);
  }
  return {
    variant,
    passed: report.passed,
    helperSha256: report.helperSha256,
    checks: report.checks.map((check) => ({
      ...check,
      error: check.error?.split("\n")[0],
      consoleErrors: check.consoleErrors?.map((error) =>
        error.split("\n").slice(0, 7).join("\n"),
      ),
      ...(check.passed
        ? {}
        : {
            failurePixels: `${dir}/malformed-failed-${variant}-${check.route}-${check.arrival}.png`,
          }),
    })),
    limits: report.limits,
  };
});
const geometry = variants.map((variant) => {
  const report = read(`geometry-runtime-${variant}.json`);
  return {
    variant,
    passed: report.passed,
    failure: report.failure,
    helperSha256: report.helperSha256,
    states: report.checks.map((check) => ({
      state: check.state,
      image: pairedAssets(check.name),
      pairAccepted: check.pair.accepted,
      scaleMillimetres: check.before.millimetres,
      linePixels: check.before.linePixels,
      floorWidthPixels: check.before.floorWidthPixels,
      dimensionText: check.before.dimensionText,
      transform: check.before.transform,
      labels: check.before.labels.map((label) => label.text),
      rowBottom: check.before.row.bottom,
      sceneTop: check.before.scene.top,
      overflow: check.before.overflow,
      rowOverflow: check.before.rowOverflow,
    })),
    observedMutationAttemptsRefused: report.blockedMutations,
    limits: report.limits,
  };
});
const localDraft = variants.map((variant) => {
  const offset = read(`offset-runtime-${variant}.json`),
    dialogs = read(`dialog-focus-runtime-${variant}.json`);
  const theme = variant.startsWith("th") ? "light" : "dark";
  const offsetName = `floor-offset__${variant}-${theme}--local-draft`;
  const offsetImage = offset.checks.some((check) => check.pair?.accepted)
    ? pairedAssets(offsetName)
    : undefined;
  for (const item of dialogs.cases ?? []) {
    const path = `${dir}/dialog-focus-failed-${variant}-${item.kind}.png`;
    if (!item.passed && existsSync(path)) artifact(path);
  }
  return {
    variant,
    offset: {
      passed: offset.passed,
      failure: offset.failure,
      helperSha256: offset.helperSha256,
      checks: offset.checks.map((check) => ({
        name: check.name,
        passed: check.passed,
        pairAccepted: check.pair?.accepted,
      })),
      image: offsetImage,
      persistedLayoutUnchanged: offset.persistedLayoutUnchanged,
      observedMutationAttemptsRefused: offset.blockedMutations,
      limits: offset.limits,
    },
    dialogs: {
      passed: dialogs.passed,
      failure: dialogs.failure,
      helperSha256: dialogs.helperSha256,
      cases: dialogs.cases,
      checks: dialogs.checks.map((check) => ({
        name: check.name,
        passed: check.passed,
        pairAccepted: check.pair?.accepted,
        ...(check.pair?.accepted
          ? {
              image: pairedAssets(
                `${check.name.startsWith("area:") ? "floor-area-new" : "floor-positions"}__${variant}-${theme}--focus-runtime`,
              ),
            }
          : {}),
      })),
      observedMutationAttemptsRefused: dialogs.blockedMutations,
      limits: dialogs.limits,
    },
  };
});
const pending = read("pending-runtime.json"),
  captureHealth = read("capture-health.json");
if (pending.checks.length !== 4 || !captureHealth.passed)
  throw Error("Pending variants or canonical capture health incomplete");
const backend = read("backend-binding-after-env-restoration.json");
if (backend.receiptPath) artifact(backend.receiptPath);
if (backend.envReceiptPath) artifact(backend.envReceiptPath);
const report = {
  sourceCommit: build.sourceCommit,
  build,
  status: "Verified current-source observations; not a complete stage gate",
  overallPassed:
    navigation.passed === 32 &&
    malformed.every((r) => r.passed) &&
    geometry.every((r) => r.passed) &&
    localDraft.every((r) => r.offset.passed && r.dialogs.passed) &&
    pending.passed,
  navigation,
  malformed,
  geometry,
  localDraft,
  heldPending: pending,
  captureHealth: {
    passed: captureHealth.passed,
    actual: captureHealth.actual,
    expected: captureHealth.expected,
  },
  backend,
  evidenceFiles: inputs,
  coverageGaps: [
    "Stage4 registered fixture/business mutation window remains CLOSED. No successful backend write/completion or CompleteNamedLayoutDialog pixels established.",
    "Admin TEST persona only. Worker permissions, physical camera, touch and keyboard behavior are not established by browser emulation.",
  ],
  transportScope:
    "Zero refused attempts or held create commands describe only the instrumented browser HTTP/WebSocket transports. Filtered catalogue or layout query equality does not establish all-table equality or global backend quiescence.",
  geometryScope:
    "Existing10m fixture only. At200% zoom clipped labels are not claimed visible; tiny-floor browser behavior remains unestablished.",
  supplementalPixelScope:
    "Runtime PNG paths are actual supplemental evidence, separate from the declared canonical screenshot matrix. No earlier-loop or mock images are substituted.",
};
const original = readFileSync(`${dir}/runtime-qa.json`);
writeFileSync(`${dir}/navigation-runtime-qa.json`, original, { flag: "wx" });
// Correct the now-archived original reference before publishing the aggregate.
report.evidenceFiles.find(
  (file) => file.path === `${dir}/runtime-qa.json`,
).path = `${dir}/navigation-runtime-qa.json`;
const bytes = JSON.stringify(report, null, 2) + "\n";
writeFileSync(`${dir}/runtime-qa.json`, bytes);
writeFileSync(
  `${dir}/runtime-bundle.json`,
  JSON.stringify(
    { build, runtimeQaSha256: hash(bytes), inputs: report.evidenceFiles },
    null,
    2,
  ) + "\n",
  { flag: "wx" },
);
console.log(
  JSON.stringify({
    overallPassed: report.overallPassed,
    navigation: navigation.passed,
    malformedPassed: malformed.reduce(
      (n, r) => n + r.checks.filter((c) => c.passed).length,
      0,
    ),
    captureAssets: captureHealth.actual,
    coverageGaps: report.coverageGaps,
  }),
);
