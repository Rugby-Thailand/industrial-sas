#!/usr/bin/env node
// Execute one frozen-harness prompt per shared-lock phase. Scoring stays in
// scripts/ui-loop/audit.mjs; this runner changes scheduling, not audit criteria.
import { spawn } from "node:child_process";
import {
  createWriteStream,
  existsSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";

const [loop, group] = process.argv.slice(2);
if (!/^\d+$/.test(loop ?? "") || !/^[1-9]\d*$/.test(group ?? ""))
  throw Error("Provide loop and one group number");
const dir = resolve(`output/ui-loop/s2/loop-${loop}`);
const runtimeCompanion = resolve(dir, "runtime-qa-compact.json");
const runtimeNote = existsSync(runtimeCompanion)
  ? `Read the verified runtime companion at ${runtimeCompanion}. It preserves the runtime evidence and replaces an oversized rendered test parameter with its exact source title and hash; the original report remains available at ${resolve(dir, "runtime-qa.json")}. The companion compactEvidence metadata gives the original SHA and exact replacement provenance. The standalone equality-verification receipt is ${resolve(dir, "runtime-compaction-verification.json")}; it documents the sole title replacement and metadata additions. Report your actual evidence access; do not imply you read material you did not inspect.\n\n`
  : "";
const prompt = readFileSync(resolve(dir, `prompt-sol-g${group}.md`), "utf8");
const mandatoryManifest = resolve(dir, `mandatory-inputs-g${group}.md`);
if (!existsSync(mandatoryManifest))
  throw Error("Missing mandatory frozen input manifest");
const mandatoryNote = readFileSync(mandatoryManifest, "utf8");
const output = resolve(dir, `raw-sol-g${group}.json`);
if (existsSync(output)) throw Error(`Refusing to reuse ${output}`);
const imagesSection = prompt
  .split("## Images (read each one, in order)\n")[1]
  ?.split("\n## Output")[0];
const images = [...(imagesSection ?? "").matchAll(/^\d+\. (.+\.png)$/gm)].map(
  (m) => m[1],
);
if (!images.length || images.some((file) => !existsSync(file)))
  throw Error("Frozen prompt must list existing images");
const startedAt = new Date().toISOString();
const log = createWriteStream(resolve(dir, `codex-sol-g${group}.log`));
const child = spawn(
  "codex",
  [
    "exec",
    "-c",
    'model="gpt-6.1-sol"',
    "-c",
    'model_reasoning_effort="high"',
    "-s",
    "read-only",
    "-C",
    process.cwd(),
    ...images.flatMap((file) => ["-i", file]),
    "--output-schema",
    resolve("scripts/ui-loop/audit.schema.json"),
    "-o",
    output,
    "-",
  ],
  { stdio: ["pipe", "pipe", "pipe"] },
);
child.stdout.pipe(log);
child.stderr.pipe(log);
child.stdin.end(
  `Do not read previous audit scores, other auditors' outputs, implementer notes, changes files, ledger, git diff, secrets or environment files. Do not run other agents or models.\n\n${runtimeNote}${prompt}\n\n${mandatoryNote}`,
);
const timer = setTimeout(() => child.kill("SIGTERM"), 30 * 60_000);
const exitCode = await new Promise((done, fail) => {
  child.once("error", fail);
  child.once("close", done);
}).finally(() => {
  clearTimeout(timer);
  log.end();
});
writeFileSync(
  resolve(dir, `sol-run-results-g${group}.json`),
  JSON.stringify(
    {
      group: Number(group),
      startedAt,
      finishedAt: new Date().toISOString(),
      exitCode,
      model: "gpt-6.1-sol",
      runtimeCompanion: runtimeNote ? runtimeCompanion : null,
      images,
    },
    null,
    2,
  ) + "\n",
);
if (exitCode !== 0) throw Error(`Sol group ${group} exit ${exitCode}`);
const raw = JSON.parse(readFileSync(output, "utf8"));
if (!Array.isArray(raw.screens)) throw Error("Missing screens in audit result");
console.log(`Sol group ${group}: exit 0; ${raw.screens.length} screens`);
