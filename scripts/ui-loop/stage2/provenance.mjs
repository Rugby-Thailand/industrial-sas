#!/usr/bin/env node
// Hash evidence and source separately: harness-only baseline fixes do not imply
// product edits. Run after capture and checks, before generating blind prompts.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const loop = process.argv[2];
if (!/^\d+$/.test(loop ?? "")) throw Error("Provide loop number");
const dir = resolve(`output/ui-loop/s2/loop-${loop}`);
const hash = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");
const sources = execFileSync(
  "git",
  [
    "ls-files",
    "src",
    "messages",
    "convex",
    "package.json",
    "pnpm-lock.yaml",
    "next.config.ts",
  ],
  { encoding: "utf8" },
)
  .trim()
  .split("\n");
const sourceHash = createHash("sha256");
for (const f of sources) sourceHash.update(f + "\0" + hash(f) + "\n");
const artifacts = Object.fromEntries(
  readdirSync(dir)
    .filter((f) => /\.(png|json|yml)$/.test(f) && f !== "provenance.json")
    .map((f) => [f, hash(resolve(dir, f))]),
);
const provenance = {
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  productionSourceSha256: sourceHash.digest("hex"),
  sourceHashScope:
    "All tracked files under src, messages and convex (including tests), plus package.json, pnpm-lock.yaml and next.config.ts",
  harnessSha256: Object.fromEntries(
    [
      "scripts/ui-loop/capture.mjs",
      "scripts/ui-loop/audit.mjs",
      "scripts/ui-loop/audit.schema.json",
      ...readdirSync("scripts/ui-loop/stage2")
        .filter((file) => file.endsWith(".mjs"))
        .map((file) => `scripts/ui-loop/stage2/${file}`),
    ].map((file) => [file, hash(file)]),
  ),
  productionDiff: execFileSync(
    "git",
    [
      "diff",
      "--name-only",
      "HEAD",
      "--",
      "src",
      "messages",
      "convex",
      "package.json",
      "pnpm-lock.yaml",
      "next.config.ts",
    ],
    { encoding: "utf8" },
  )
    .trim()
    .split("\n")
    .filter(Boolean),
  recordedAt: new Date().toISOString(),
  capturedAt: JSON.parse(readFileSync(resolve(dir, "captures.json"), "utf8"))
    .capturedAt,
  appPort: 3172,
  nextVersion: JSON.parse(readFileSync("node_modules/next/package.json"))
    .version,
  backend: JSON.parse(
    readFileSync("/tmp/industrial-sas-ui-backend-ready.json"),
  ),
  manifestSha256: hash(
    "docs/plans/ui-improvement-loop-2026-11-04/stages/s2/screens.json",
  ),
  rubricSha256: hash("docs/plans/ui-improvement-loop-2026-11-04/rubric.md"),
  benchmarkSha256: hash("docs/research/ui-competitive-benchmark-2026-11-04.md"),
  decisionsSha256: hash(
    "docs/plans/ui-improvement-loop-2026-11-04/decisions.md",
  ),
  buildId: existsSync(".next-build/BUILD_ID")
    ? readFileSync(".next-build/BUILD_ID", "utf8").trim()
    : null,
  artifacts,
};
writeFileSync(
  resolve(dir, "provenance.json"),
  JSON.stringify(provenance, null, 2) + "\n",
);
console.log(
  `Provenance recorded: ${provenance.sourceCommit}; ${Object.keys(artifacts).length} artifact hashes`,
);
