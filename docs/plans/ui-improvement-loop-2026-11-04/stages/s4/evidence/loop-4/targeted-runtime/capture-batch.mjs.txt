// A bounded standard Stage 4 batch. Invoke through the shared machine lock.
// node scripts/ui-loop/s4/capture-batch.mjs <loop> <start-index> <count>
// Held-query/pending states use capture-supplement.mjs instead.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { spawnSync, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { buildEvidence } from "./build-evidence.mjs";
const loop = process.argv[2] ?? "0";
if (!/^\d+$/.test(loop) || Number(loop) < 3)
  throw Error("Loops 0–2 are frozen; pass a new loop number from 3 onwards");
const start = Number(process.argv[3] ?? 0);
const count = Number(process.argv[4] ?? 8);
if (
  !Number.isSafeInteger(start) ||
  !Number.isSafeInteger(count) ||
  start < 0 ||
  count < 1 ||
  count > 8
)
  throw Error("Invalid batch range");
const manifestPath =
  "docs/plans/ui-improvement-loop-2026-11-04/stages/s4/screens.json";
const manifestBytes = readFileSync(manifestPath);
const helperPaths = [
  "scripts/ui-loop/capture.mjs",
  "scripts/ui-loop/s4/capture-batch.mjs",
  "scripts/ui-loop/s4/capture-pair.mjs",
  "scripts/ui-loop/s4/capture-consistent-pair.mjs",
];
const helperHashes = () =>
  Object.fromEntries(
    helperPaths.map((path) => [
      path,
      createHash("sha256").update(readFileSync(path)).digest("hex"),
    ]),
  );
const helpers = helperHashes();
const spec = JSON.parse(manifestBytes.toString("utf8"));
const screens = spec.screens
  .filter((s) => !s.runner)
  .slice(start, start + count)
  .map((s) => s.id);
if (!screens.length) throw Error("Empty batch");
const dir = `output/ui-loop/s4/loop-${loop}`;
mkdirSync(dir, { recursive: true });
const build = loop === "0" ? null : buildEvidence(dir);
const head = () =>
  execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const source = head();
const appFiles = execFileSync("git", ["ls-files", "src", "messages"], {
  encoding: "utf8",
})
  .trim()
  .split("\n");
const appHash = () => {
  const hash = createHash("sha256");
  for (const file of appFiles) {
    hash.update(file);
    hash.update(readFileSync(file));
  }
  return hash.digest("hex");
};
const before = appHash();
const result = spawnSync(
  "node",
  [
    "scripts/ui-loop/capture.mjs",
    "--stage",
    "4",
    "--loop",
    loop,
    "--variants",
    "th-light,en-dark",
    "--only",
    screens.join(","),
    ...(Number(loop) >= 3
      ? ["--capture-pair-module", "scripts/ui-loop/s4/capture-pair.mjs"]
      : []),
  ],
  {
    env: { ...process.env, UI_LOOP_BASE_URL: "http://127.0.0.1:3174" },
    stdio: "inherit",
  },
);
// The shared harness samples these fields before the pair hook. Only the
// adapter's matching before/after measurements describe its accepted pixels.
if (Number(loop) >= 3) {
  const capturesPath = `${dir}/captures.json`;
  const captures = JSON.parse(readFileSync(capturesPath, "utf8"));
  for (const capture of captures.results) {
    if (!screens.includes(capture.screen) || capture.error) continue;
    if (!capture.capturePair?.accepted || !capture.capturePair.measurements)
      throw Error(`Missing accepted capture pair: ${capture.name}`);
    capture.prePairMeasurements = {
      url: capture.url,
      overflowPx: capture.overflowPx,
      boxes: capture.boxes,
    };
    Object.assign(capture, capture.capturePair.measurements);
  }
  writeFileSync(capturesPath, JSON.stringify(captures, null, 2) + "\n");
}
const after = appHash();
const helpersUnchanged =
  JSON.stringify(helperHashes()) === JSON.stringify(helpers);
if (build && JSON.stringify(buildEvidence(dir)) !== JSON.stringify(build))
  throw Error("Build/server identity changed during capture");
writeFileSync(
  `${dir}/capture-batch-${start}.json`,
  JSON.stringify(
    {
      build,
      sourceCommit: source,
      appHash: before,
      sourceUnchanged: source === head() && before === after,
      manifestHash: createHash("sha256").update(manifestBytes).digest("hex"),
      manifestUnchanged: manifestBytes.equals(readFileSync(manifestPath)),
      helpers,
      helpersUnchanged,
      screens,
      exitCode: result.status,
    },
    null,
    2,
  ) + "\n",
);
if (source !== head() || before !== after)
  throw Error("Source changed during capture batch");
if (!helpersUnchanged) throw Error("Capture helpers changed during batch");
process.exitCode = result.status ?? 1;
