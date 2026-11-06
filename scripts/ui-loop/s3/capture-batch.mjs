// Bounded capture phase; invoke this process under the shared machine lock.
import { spawnSync, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  readdirSync,
  copyFileSync,
  existsSync,
} from "node:fs";
const [loop, batch, changesFrom = loop] = process.argv.slice(2);
if (
  !loop ||
  !/^[\w-]+$/.test(loop) ||
  !/^\d+$/.test(batch ?? "") ||
  !changesFrom.split(",").every((id) => /^[\w-]+$/.test(id))
)
  throw Error("Expected loop and zero-based batch index");
const spec = JSON.parse(
  readFileSync(
    "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/screens.json",
    "utf8",
  ),
);
const skipped = new Set(
  (process.env.UI_LOOP_SKIP_SCREENS ?? "").split(",").filter(Boolean),
);
for (const id of skipped)
  if (!spec.screens.some((screen) => screen.id === id))
    throw Error(`Unknown skipped screen: ${id}`);
const ids = spec.screens
  .slice(Number(batch) * 8, Number(batch) * 8 + 8)
  .filter((screen) => !skipped.has(screen.id))
  .map((s) => s.id);
if (!ids.length) throw Error("Empty batch");
const dir = `output/ui-loop/s3/loop-${loop}`;
const part = `${dir}/batch-${batch}`;
mkdirSync(part, { recursive: true });
const buildSource = JSON.parse(
  readFileSync(`${dir}/build-source.json`, "utf8"),
);
const sha = (data) => createHash("sha256").update(data).digest("hex");
function verifyBuildSource() {
  if (
    readFileSync(".next-loop/BUILD_ID", "utf8").trim() !== buildSource.buildId
  )
    throw Error("Running build identity must match this loop's provenance");
  const changed = Object.entries(buildSource.files)
    .filter(
      ([path, hash]) => !existsSync(path) || sha(readFileSync(path)) !== hash,
    )
    .map(([path]) => path);
  if (changed.length)
    throw Error(`Source differs from recorded build: ${changed.join(", ")}`);
}
verifyBuildSource();
const buildFingerprint = sha(JSON.stringify(buildSource));
const capturedSource = execFileSync("git", ["rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
const result = spawnSync(
  "node",
  [
    "scripts/ui-loop/capture.mjs",
    "--stage",
    "3",
    "--loop",
    loop,
    "--variants",
    "th-light,en-dark",
    "--only",
    ids.join(","),
    "--changes-from",
    changesFrom,
    "--out",
    part,
  ],
  {
    env: { ...process.env, UI_LOOP_BASE_URL: "http://127.0.0.1:3173" },
    stdio: "inherit",
  },
);
if (existsSync(`${part}/captures.json`)) {
  verifyBuildSource();
  const capture = JSON.parse(readFileSync(`${part}/captures.json`, "utf8"));
  capture.sourceCommit = capturedSource;
  capture.buildId = buildSource.buildId;
  capture.buildFingerprint = buildFingerprint;
  writeFileSync(
    `${part}/captures.json`,
    JSON.stringify(capture, null, 2) + "\n",
  );
  const parts = readdirSync(dir)
    .filter(
      (p) => /^batch-\d+$/.test(p) && existsSync(`${dir}/${p}/captures.json`),
    )
    .map((p) => JSON.parse(readFileSync(`${dir}/${p}/captures.json`, "utf8")));
  for (const f of readdirSync(part))
    if (/\.(png|yml)$/.test(f)) copyFileSync(`${part}/${f}`, `${dir}/${f}`);
  const merged = {
    ...capture,
    results: parts.flatMap((p) => p.results),
    batchSources: parts.map((p) => ({
      capturedAt: p.capturedAt,
      sourceCommit: p.sourceCommit,
      buildId: p.buildId,
      buildFingerprint: p.buildFingerprint,
    })),
  };
  writeFileSync(`${dir}/captures.json`, JSON.stringify(merged, null, 2) + "\n");
}
process.exitCode = result.status ?? 1;
