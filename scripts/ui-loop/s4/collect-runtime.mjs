// Join observed browser checks for blind auditors; never infer unrun coverage.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { buildEvidence } from "./build-evidence.mjs";
const loop = process.argv[2];
if (!loop) throw Error("Pass a loop number");
const dir = `output/ui-loop/s4/loop-${loop}`;
const build = buildEvidence(dir);
const path = `${dir}/runtime-qa.json`;
const runtime = JSON.parse(readFileSync(path, "utf8"));
if (
  runtime.build?.appHash !== build.appHash ||
  runtime.build?.buildId !== build.buildId
)
  throw Error("Non-mutation runtime evidence belongs to a different build");
const completion = [];
const problems = [];
const variants = ["th-mobile", "th-desktop", "en-mobile", "en-desktop"];
for (const variant of variants) {
  const checks = runtime.checks.filter(
    (c) => `${c.locale}-${c.viewport}` === variant,
  );
  if (checks.length !== 8 || checks.some((c) => !c.passed))
    problems.push(`${variant}: expected eight passing non-mutation checks`);
  const reportPath = `${dir}/runtime-write-${variant}.json`;
  try {
    const bytes = readFileSync(reportPath);
    const report = JSON.parse(bytes.toString("utf8"));
    completion.push({
      ...report,
      artifact: reportPath,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    if (
      report.variant !== variant ||
      report.build?.appHash !== build.appHash ||
      report.build?.buildId !== build.buildId ||
      !report.buildUnchanged
    )
      problems.push(`${variant}: completion build/variant identity mismatch`);
    if (
      report.error ||
      report.cleanupError ||
      report.protocolError ||
      report.cleanup !== "verified-restored" ||
      !report.sent ||
      report.attempted !== 1 ||
      report.checks.length !== 6 ||
      report.checks.some((c) => !c.passed)
    )
      problems.push(
        `${variant}: pending/completion/cleanup checks are incomplete or failed`,
      );
  } catch (error) {
    problems.push(
      `${variant}: ${error.code === "ENOENT" ? "completion report missing" : error.message}`,
    );
  }
}
delete runtime.backendWrites;
const report = {
  ...runtime,
  navigationChecksExerciseSave: false,
  completion,
  completionVerified: problems.length === 0,
  runtimeProblems: problems,
  completionBackendMutations:
    completion.filter((r) => r.sent && r.cleanup === "verified-restored")
      .length * 2,
  limits: [
    "Admin persona only; no worker-permission browser coverage",
    "Chromium phone emulation does not establish physical keyboard, camera or field behavior",
    "Completion uses a real unoccupied-spot label update, followed by verified restoration; revisions and audit metadata advance",
    "Completion coverage applies to the exercised spot editor only, not every storage mutation",
    "Navigation cases exercise no save action; they do not establish a transport-wide mutation count or backend quiescence. Crons and scheduled writes are not measured.",
  ],
};
writeFileSync(path, JSON.stringify(report, null, 2) + "\n");
console.log(
  JSON.stringify({
    variants: completion.length,
    complete: report.completionVerified,
    problems,
  }),
);
if (problems.length) process.exitCode = 1;
