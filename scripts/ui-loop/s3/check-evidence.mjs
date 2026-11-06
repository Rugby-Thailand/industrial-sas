// Completeness and objective health; scores remain exclusively in frozen audit.mjs.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
const loop = process.argv[2];
if (!loop || !/^[\w-]+$/.test(loop)) throw Error("Expected loop identifier");
const dir = resolve(`output/ui-loop/s3/loop-${loop}`);
const spec = JSON.parse(
  readFileSync(
    "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/screens.json",
    "utf8",
  ),
);
const captures = JSON.parse(readFileSync(`${dir}/captures.json`, "utf8"));
const expected = spec.screens.flatMap((s) =>
  (s.viewports ?? ["mobile", "desktop"]).flatMap((v) =>
    (spec.variants ?? ["th-light", "en-dark"]).map(
      (pair) => `${s.id}__${pair.split("-")[0]}-${v}-${pair.split("-")[1]}`,
    ),
  ),
);
const results = captures.results;
const problems = [];
const reviewPath = `${dir}/console-review.json`;
const consoleReview = existsSync(reviewPath)
  ? JSON.parse(readFileSync(reviewPath, "utf8"))
  : undefined;
const expectedConsole = [];
if (
  !captures.batchSources?.length ||
  captures.batchSources.some(
    (batch) =>
      !batch.buildFingerprint ||
      batch.buildFingerprint !== captures.buildFingerprint,
  )
)
  problems.push({ kind: "missing-or-mixed-build-provenance" });
for (const name of expected)
  if (!results.some((r) => r.name === name))
    problems.push({ name, kind: "missing-capture" });
for (const r of results) {
  if (!expected.includes(r.name))
    problems.push({ name: r.name, kind: "unexpected-capture" });
  if (results.filter((candidate) => candidate.name === r.name).length !== 1)
    problems.push({ name: r.name, kind: "duplicate-capture" });
  if (r.error)
    problems.push({ name: r.name, kind: "capture-error", detail: r.error });
  if (!r.error && !existsSync(`${dir}/${r.name}.png`))
    problems.push({ name: r.name, kind: "missing-pixels" });
  if (r.overflowPx > 0)
    problems.push({
      name: r.name,
      kind: "page-overflow",
      pixels: r.overflowPx,
    });
  for (const v of r.axe ?? [])
    if (["serious", "critical"].includes(v.impact))
      problems.push({ name: r.name, kind: "accessibility", violation: v });
  for (const error of r.consoleErrors ?? []) {
    const review = consoleReview?.entries?.find(
      (entry) => entry.name === r.name && entry.message === error,
    );
    if (
      consoleReview?.buildFingerprint === captures.buildFingerprint &&
      review?.reason &&
      spec.screens.find((screen) => screen.id === r.screen)?.failQuery
    )
      expectedConsole.push({
        name: r.name,
        detail: error,
        reason: review.reason,
      });
    else
      problems.push({
        name: r.name,
        kind: "console-review-required",
        detail: error,
      });
  }
}
const audits = {};
for (const auditor of ["sol", "opus"]) {
  const path = `${dir}/audit-${auditor}.json`;
  if (!existsSync(path)) {
    audits[auditor] = { complete: false, reason: "not run" };
    continue;
  }
  const audit = JSON.parse(readFileSync(path, "utf8"));
  const missing = spec.screens
    .filter((s) => !audit.screens.some((a) => a.id === s.id))
    .map((s) => s.id);
  const duplicated = audit.screens
    .filter((s, i, a) => a.findIndex((x) => x.id === s.id) !== i)
    .map((s) => s.id);
  audits[auditor] = {
    complete: !missing.length && !duplicated.length,
    missing,
    duplicated,
    min: audit.stageScore,
    belowNine: audit.screens
      .filter((s) => s.score < 9)
      .map((s) => ({ id: s.id, score: s.score })),
  };
}
const report = {
  loop,
  expected: expected.length,
  captured: results.length,
  problems,
  expectedConsole,
  audits,
  objectiveCapturePass: problems.length === 0,
  // Runtime coverage and coordinator-verified restore are separate required
  // evidence. This report must never claim full-stage completion from pixels.
  scope:
    "Captured-state visual gate only; full-stage runtime gate not asserted",
  visualGatePass:
    problems.length === 0 &&
    Object.values(audits).every((a) => a.complete && a.min >= 9),
};
writeFileSync(
  `${dir}/evidence-check.json`,
  JSON.stringify(report, null, 2) + "\n",
);
console.log(
  JSON.stringify(
    {
      expected: report.expected,
      captured: report.captured,
      problems: problems.length,
      audits,
    },
    null,
    2,
  ),
);
if (problems.length) process.exitCode = 1;
