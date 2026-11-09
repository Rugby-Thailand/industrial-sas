#!/usr/bin/env node
// Median-of-runs stage score (decision D-gate-median).
//   node scripts/ui-loop/median.mjs <loopDir> <auditor> <suffix...>
// Reads audit-<auditor><suffix>.json for each suffix ("" = first run).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [dir, auditor, ...suffixes] = process.argv.slice(2);
const runs = suffixes.map((s) =>
  JSON.parse(readFileSync(join(dir, `audit-${auditor}${s ? `-${s}` : ""}.json`), "utf8")),
);
const ids = runs[0].screens.map((s) => s.id);
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const screens = ids.map((id) => {
  const scores = runs.map((r) => r.screens.find((s) => s.id === id)?.score ?? 0);
  return { id, scores, median: median(scores) };
});
const values = screens.map((s) => s.median);
const result = {
  auditor: runs[0].auditor,
  runs: runs.length,
  screens,
  passing: values.filter((v) => v >= 9).length,
  total: values.length,
  min: Math.min(...values),
  median: median(values),
};
writeFileSync(join(dir, `median-${auditor}.json`), JSON.stringify(result, null, 2) + "\n");
for (const s of screens) if (s.median < 9) console.log(`${s.median}  ${s.id.padEnd(30)} runs ${s.scores.join(",")}`);
console.log(`${result.auditor}: ${result.passing}/${result.total} at 9+ (median of ${runs.length}), min ${result.min}`);
