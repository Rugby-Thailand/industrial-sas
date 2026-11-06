#!/usr/bin/env node
// Run each locale/theme as one ordered save → delete window. The shared harness
// iterates screens first; multiple variants there would save twice before cleanup.
// Invoke this runner through /tmp/industrial-ui-heavy.py.
import { spawnSync } from "node:child_process";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
const { values } = parseArgs({
  options: {
    loop: { type: "string", default: "0" },
    variants: { type: "string", default: "th-light,en-dark" },
    only: { type: "string" },
    "changes-from": { type: "string" },
  },
});
const manifest = JSON.parse(
  readFileSync(
    "docs/plans/ui-improvement-loop-2026-11-04/stages/s2/screens.json",
    "utf8",
  ),
);
if (!values.only)
  throw Error("Provide --only for one bounded batch (at most 8 definitions)");
const ids = values.only;
const selected = ids.split(",");
if (selected.length > 8 || new Set(selected).size !== selected.length)
  throw Error("Capture batches require 1–8 unique screen definitions");
if (selected.some((id) => !manifest.screens.some((s) => s.id === id)))
  throw Error("Unknown screen definition");
if (
  selected.includes("scan-saved") !==
  selected.includes("scan-records-delete-confirm")
)
  throw Error("Save and fixture cleanup must run together");
const out = `output/ui-loop/s2/loop-${values.loop}`;
mkdirSync(out, { recursive: true });
const runs = [];
for (const variant of values.variants.split(",")) {
  const cleanup = (phase) => {
    if (!selected.includes("scan-saved")) return 0;
    return spawnSync(
      process.execPath,
      [
        "scripts/ui-loop/stage2/cleanup.mjs",
        `${out}/fixture-${variant}-${phase}.json`,
      ],
      { stdio: "inherit" },
    ).status;
  };
  if (cleanup("before") !== 0) process.exit(1);
  const command = [
    "scripts/ui-loop/capture.mjs",
    "--stage",
    "2",
    "--loop",
    values.loop,
    "--variants",
    variant,
    "--only",
    ids,
  ];
  if (values["changes-from"])
    command.push("--changes-from", values["changes-from"]);
  const run = spawnSync(process.execPath, command, {
    stdio: "inherit",
    env: { ...process.env, UI_LOOP_BASE_URL: "http://localhost:3172" },
  });
  runs.push({
    variant,
    exitCode: run.status,
    finishedAt: new Date().toISOString(),
  });
  writeFileSync(
    `${out}/capture-runs-${selected[0]}.json`,
    JSON.stringify(runs, null, 2) + "\n",
  );
  const cleanupStatus = cleanup("after");
  if (run.status !== 0 || cleanupStatus !== 0)
    process.exit(run.status || cleanupStatus || 1);
}
const capture = JSON.parse(readFileSync(`${out}/captures.json`, "utf8"));
const problems = capture.results.filter(
  (r) =>
    r.error ||
    r.overflowPx > 0 ||
    r.axe?.some((v) => ["serious", "critical"].includes(v.impact)) ||
    r.consoleErrors.length,
);
writeFileSync(
  `${out}/capture-checks.json`,
  JSON.stringify({ results: capture.results.length, problems }, null, 2) + "\n",
);
console.log(
  `${capture.results.length} captures inspected; ${problems.length} require review.`,
);
if (problems.length) process.exitCode = 1;
