// Import evidence only after root's independent restore verification receipt.
// This process never accesses the backend or performs cleanup.
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  readdirSync,
  copyFileSync,
  existsSync,
} from "node:fs";
import { resolve } from "node:path";
const [loop, runDirectory, receiptPath] = process.argv.slice(2);
if (!/^\d+$/.test(loop ?? "") || !runDirectory || !receiptPath)
  throw Error("Expected numeric loop, run directory, root cleanup receipt");
const runDir = resolve(runDirectory);
const run = JSON.parse(readFileSync(`${runDir}/run.json`, "utf8"));
const receipt = JSON.parse(readFileSync(receiptPath, "utf8"));
if (
  !run.finished ||
  !run.safeToRestore ||
  !run.sessionsClosed ||
  run.pending.length
)
  throw Error("Runtime/session closure was not verified");
if (receipt.snapshotId !== run.snapshotId || receipt.runKey !== run.run)
  throw Error("Cleanup receipt belongs to another snapshot/run");
for (const key of [
  "canonicalRowsVerified",
  "storedFileHashesVerified",
  "ownedRecordsAbsent",
  "prefixesAbsent",
  "fixturesResolve",
])
  if (receipt[key] !== true)
    throw Error(`Root cleanup verification missing: ${key}`);
const dir = `output/ui-loop/s3/loop-${loop}`;
const current = JSON.parse(readFileSync(`${dir}/captures.json`, "utf8"));
const supplemental = JSON.parse(
  readFileSync(`${runDir}/reserved-captures/captures.json`, "utf8"),
);
if (
  supplemental.buildFingerprint !== current.buildFingerprint ||
  supplemental.snapshotId !== run.snapshotId ||
  supplemental.run !== run.run
)
  throw Error("Supplemental source or snapshot identity mismatch");
const ids = [
  "fg-pallet-reserved-resolved",
  "fg-destination-denied",
  "fg-destination-manual",
];
const expected = ids.flatMap((id) =>
  [
    "th-mobile-light",
    "th-desktop-light",
    "en-mobile-dark",
    "en-desktop-dark",
  ].map((variant) => `${id}__${variant}`),
);
if (
  supplemental.results.length !== expected.length ||
  expected.some(
    (name) => supplemental.results.filter((r) => r.name === name).length !== 1,
  )
)
  throw Error("Expected exactly twelve distinct reserved-state captures");
for (const r of supplemental.results)
  if (
    r.error ||
    r.overflowPx > 0 ||
    r.consoleErrors.length ||
    r.axe.some((v) => ["serious", "critical"].includes(v.impact)) ||
    !existsSync(`${runDir}/reserved-captures/${r.name}.png`) ||
    !existsSync(`${runDir}/reserved-captures/${r.name}.aria.yml`)
  )
    throw Error(`Supplemental capture health failed: ${r.name}`);
const part = `${dir}/batch-5`;
if (existsSync(`${part}/captures.json`))
  throw Error(
    "Reserved evidence already imported; preserve the existing provenance",
  );
supplemental.cleanupReceipt = resolve(receiptPath);
supplemental.kind = "root-snapshot-supplement";
const parts = readdirSync(dir)
  .filter(
    (p) => /^batch-\d+$/.test(p) && existsSync(`${dir}/${p}/captures.json`),
  )
  .map((p) => JSON.parse(readFileSync(`${dir}/${p}/captures.json`, "utf8")));
parts.push(supplemental);
const results = parts.flatMap((p) => p.results);
if (new Set(results.map((r) => r.name)).size !== results.length)
  throw Error("Duplicate capture identity across parts");
if (parts.some((p) => p.buildFingerprint !== current.buildFingerprint))
  throw Error("Mixed source provenance across parts");
mkdirSync(part, { recursive: true });
for (const r of supplemental.results)
  for (const extension of ["png", "aria.yml"])
    for (const target of [part, dir])
      copyFileSync(
        `${runDir}/reserved-captures/${r.name}.${extension}`,
        `${target}/${r.name}.${extension}`,
      );
writeFileSync(
  `${part}/captures.json`,
  JSON.stringify(supplemental, null, 2) + "\n",
);
writeFileSync(
  `${dir}/captures.json`,
  JSON.stringify(
    {
      ...current,
      results,
      batchSources: parts.map((p) => ({
        capturedAt: p.capturedAt,
        sourceCommit: p.sourceCommit,
        buildId: p.buildId,
        buildFingerprint: p.buildFingerprint,
        ...(p.snapshotId
          ? { snapshotId: p.snapshotId, cleanupReceipt: p.cleanupReceipt }
          : {}),
      })),
    },
    null,
    2,
  ) + "\n",
);
const runtimePath = `${dir}/runtime-qa.json`;
if (existsSync(runtimePath)) {
  const runtime = JSON.parse(readFileSync(runtimePath, "utf8"));
  runtime.ownedMutationPasses = [
    ...(runtime.ownedMutationPasses ?? []).filter((p) => p.run !== run.run),
    {
      run: run.run,
      snapshotId: run.snapshotId,
      sourceCommit: run.sourceCommit,
      buildId: run.buildId,
      buildFingerprint: run.buildFingerprint,
      locale: run.locale,
      viewport: run.viewport,
      checks: run.checks,
      sessionsClosed: true,
      rootCleanupVerified: true,
      cleanupReceipt: resolve(receiptPath),
      evidence: `${runDir}/run.json`,
      limits: [
        "Admin persona only",
        "No physical camera, keyboard or physical placement validation",
        "Move and stack writes are not exercised by this one-unit reservation pass",
      ],
    },
  ];
  writeFileSync(runtimePath, JSON.stringify(runtime, null, 2) + "\n");
}
console.log(
  JSON.stringify({
    imported: supplemental.results.length,
    total: results.length,
    rootCleanupVerified: true,
    backendAccess: false,
  }),
);
