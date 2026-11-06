// Read-only health and completeness inventory; this is not a visual score.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
const loop = Number(process.argv[2]);
if (!Number.isSafeInteger(loop) || loop < 3) throw Error("Pass a new loop");
const dir = `output/ui-loop/s4/loop-${loop}`;
const manifestPath =
  "docs/plans/ui-improvement-loop-2026-11-04/stages/s4/screens.json";
const manifestBytes = readFileSync(manifestPath);
const manifest = JSON.parse(manifestBytes);
const bytes = readFileSync(`${dir}/captures.json`);
const captures = JSON.parse(bytes);
const hash = (value) => createHash("sha256").update(value).digest("hex");
const expected = manifest.screens.flatMap((screen) => [
  ...["th", "en"].flatMap((locale) =>
    ["mobile", "desktop"].map(
      (viewport) =>
        `${screen.id}__${locale}-${viewport}-${locale === "th" ? "light" : "dark"}`,
    ),
  ),
  ...(screen.supplementalViews ?? [])
    .filter((view) => view.fromLoop <= loop)
    .flatMap((view) =>
      ["th", "en"].flatMap((locale) =>
        view.viewports.map(
          (viewport) =>
            `${screen.id}__${locale}-${viewport}-${locale === "th" ? "light" : "dark"}--${view.id}`,
        ),
      ),
    ),
]);
const records = captures.results.map((record) => {
  const problems = [];
  if (record.error) problems.push("Capture error recorded");
  const accepted =
    record.capturePair?.accepted === true ||
    record.stateAttempts?.at(-1)?.accepted === true;
  if (!accepted) problems.push("No accepted named-state PNG/ARIA pair");
  if (record.overflowPx !== 0)
    problems.push("Overflow is nonzero or unmeasured");
  if (!Array.isArray(record.axe)) problems.push("Axe evidence missing");
  if (
    record.axe?.some((finding) =>
      ["serious", "critical"].includes(finding.impact),
    )
  )
    problems.push("Serious/critical axe finding");
  if (!Array.isArray(record.consoleErrors))
    problems.push("Console evidence missing");
  const intentional = [],
    unexpected = [];
  for (const error of record.consoleErrors ?? []) {
    if (
      record.screen === "buildings-error" &&
      error.startsWith(
        "Error: [CONVEX Q(storageLayouts/catalogue:listStorageBuildingsPage)] capture: simulated temporary read failure\n",
      )
    )
      intentional.push(error);
    else unexpected.push(error);
  }
  if (unexpected.length) problems.push("Unexpected console error");
  let pngHash, ariaHash, pixels;
  try {
    const png = readFileSync(`${dir}/${record.name}.png`),
      aria = readFileSync(`${dir}/${record.name}.aria.yml`);
    if (png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a")
      throw Error("PNG signature missing");
    pixels = { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
    if (
      pixels.width !== (record.viewport === "mobile" ? 780 : 1440) ||
      pixels.height < (record.viewport === "mobile" ? 1688 : 900)
    )
      problems.push("Unexpected capture pixel dimensions");
    if (!aria.toString("utf8").trim()) problems.push("ARIA snapshot empty");
    pngHash = hash(png);
    ariaHash = hash(aria);
  } catch (error) {
    problems.push(error.message);
  }
  return {
    name: record.name,
    acceptedPair: accepted,
    pixels,
    pngHash,
    ariaHash,
    intentionalDiagnostics: intentional.length,
    unexpectedConsoleErrors: unexpected,
    problems,
    ...(record.view === "registered"
      ? {
          annotationLimit:
            "Bounding boxes sampled after accepted pair; exact box equality is not part of the paired-state guarantee.",
        }
      : {}),
  };
});
const names = records.map((record) => record.name);
const missing = expected.filter((name) => !names.includes(name));
const extra = names.filter((name) => !expected.includes(name));
const duplicates = names.filter((name, index) => names.indexOf(name) !== index);
const report = {
  loop,
  manifestSha256: hash(manifestBytes),
  capturesSha256: hash(bytes),
  expected: expected.length,
  actual: records.length,
  missing,
  extra,
  duplicates,
  records,
  passed:
    !missing.length &&
    !extra.length &&
    !duplicates.length &&
    records.every((record) => !record.problems.length),
  limits: [
    "Objective asset health and named-state consistency only; no independent visual-quality or complete-runtime claim.",
    "Runtime failures and missing authorized write/completion coverage are reported separately.",
  ],
};
writeFileSync(
  `${dir}/capture-health.json`,
  JSON.stringify(report, null, 2) + "\n",
);
console.log(
  JSON.stringify({
    expected: report.expected,
    actual: report.actual,
    missing,
    extra,
    duplicates,
    unhealthy: records
      .filter((r) => r.problems.length)
      .map((r) => ({ name: r.name, problems: r.problems })),
    passed: report.passed,
  }),
);
if (!report.passed) process.exitCode = 1;
