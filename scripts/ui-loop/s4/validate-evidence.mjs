// Check actual capture records and files, independently of capture process exit.
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
const loop = process.argv[2] ?? "0";
const dir = `output/ui-loop/s4/loop-${loop}`;
const spec = JSON.parse(
  readFileSync(
    "docs/plans/ui-improvement-loop-2026-11-04/stages/s4/screens.json",
    "utf8",
  ),
);
const captures = JSON.parse(readFileSync(`${dir}/captures.json`, "utf8"));
const variants = [
  ["th", "light"],
  ["en", "dark"],
];
const expected = spec.screens.flatMap((s) => [
  ...variants.flatMap(([locale, theme]) =>
    (s.viewports ?? ["mobile", "desktop"]).map(
      (viewport) => `${s.id}__${locale}-${viewport}-${theme}`,
    ),
  ),
  ...(s.supplementalViews ?? [])
    .filter((v) => Number(loop) >= v.fromLoop)
    .flatMap((v) =>
      variants.flatMap(([locale, theme]) =>
        v.viewports.map(
          (viewport) => `${s.id}__${locale}-${viewport}-${theme}--${v.id}`,
        ),
      ),
    ),
]);
const problems = [],
  observations = [],
  assets = [];
for (const name of expected) {
  const records = captures.results.filter((r) => r.name === name);
  if (records.length !== 1) {
    problems.push({
      name,
      reason: `Expected one record, found ${records.length}`,
    });
    continue;
  }
  const r = records[0];
  if (r.error) problems.push({ name, reason: r.error });
  if (r.overflowPx > 0)
    problems.push({ name, reason: `Horizontal overflow ${r.overflowPx}px` });
  for (const violation of r.axe ?? []) {
    const finding = {
      name,
      reason: `axe ${violation.id}`,
      impact: violation.impact,
      nodes: violation.nodes,
    };
    (["serious", "critical"].includes(violation.impact)
      ? problems
      : observations
    ).push(finding);
  }
  for (const error of r.consoleErrors ?? []) {
    // Preserve full diagnostic evidence; expected injection is classified only
    // when the shared harness's exact intentional sentinel is present.
    const expectedInjection =
      r.screen === "buildings-error" &&
      error.includes("capture: simulated temporary read failure");
    const expectedInvalidLink =
      r.screen === "building-unavailable" &&
      error.includes("ArgumentValidationError") &&
      error.includes('Value: "s4-nonexistent-building"') &&
      error.includes('Validator: v.id("storageBuildings")');
    (expectedInjection || expectedInvalidLink ? observations : problems).push({
      name,
      reason: error,
      expectedInjection,
      expectedInvalidLink,
    });
  }
  if (!r.error)
    for (const extension of ["png", "aria.yml"]) {
      const path = `${dir}/${name}.${extension}`;
      try {
        if (statSync(path).size === 0) throw Error("Empty artifact");
        assets.push({
          path,
          sha256: createHash("sha256").update(readFileSync(path)).digest("hex"),
        });
      } catch (e) {
        problems.push({ name, reason: `${extension}: ${e.message}` });
      }
    }
}
const result = {
  expected: expected.length,
  recorded: captures.results.length,
  problems,
  observations,
  assets,
};
writeFileSync(
  `${dir}/evidence-validation.json`,
  JSON.stringify(result, null, 2) + "\n",
);
console.log(
  JSON.stringify(
    {
      expected: result.expected,
      recorded: result.recorded,
      problems,
      observations,
    },
    null,
    2,
  ),
);
if (problems.length) process.exitCode = 1;
