// Run one group under /tmp/industrial-ui-heavy.py. Prompts and scoring remain
// owned by the frozen shared audit.mjs; this adapter only bounds CLI scheduling.
import { spawn } from "node:child_process";
import { createWriteStream, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { auditInputs, hash, validateScreens } from "./audit-evidence.mjs";
const [loop, group] = process.argv.slice(2);
if (!/^[\w-]+$/.test(loop ?? "") || !/^[1-9]\d*$/.test(group ?? ""))
  throw Error("Expected loop identifier and one positive group number");
const dir = resolve(`output/ui-loop/s3/loop-${loop}`);
const inputs = auditInputs(dir, "sol", group);
const { images } = inputs;
const prompt =
  "This is a blind independent audit. Do not read earlier scores, another auditor's output, implementer notes, changes files, ledger, git diff, secrets or environment files. Do not run other agents or models. Inspect the attached pixels and binding evidence; do not infer a desired score.\n\n" +
  inputs.prompt;
writeFileSync(`${dir}/effective-sol-g${group}.md`, prompt);
const output = `${dir}/raw-sol-g${group}.json`;
const log = createWriteStream(`${dir}/codex-sol-g${group}.log`);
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
    inputs.cwd,
    "--skip-git-repo-check",
    ...images.flatMap((path) => ["-i", path]),
    "--output-schema",
    inputs.schema,
    "-o",
    output,
    "-",
  ],
  { stdio: ["pipe", "pipe", "pipe"] },
);
child.stdout.pipe(log);
child.stderr.pipe(log);
child.stdin.end(prompt);
const timer = setTimeout(() => child.kill("SIGTERM"), 30 * 60_000);
const code = await new Promise((done, fail) => {
  child.on("error", fail);
  child.on("close", done);
}).finally(() => {
  clearTimeout(timer);
  log.end();
});
const result = {
  group,
  exitCode: code,
  provenance: { ...inputs.provenance, effectivePromptSha256: hash(prompt) },
};
if (code === 0) {
  const raw = JSON.parse(readFileSync(output, "utf8"));
  if (!Array.isArray(raw.screens)) throw Error("Missing audit screens");
  result.screens = validateScreens(raw, inputs.screens);
}
if (
  JSON.stringify(auditInputs(dir, "sol", group).provenance) !==
  JSON.stringify(inputs.provenance)
)
  throw Error("Audit evidence changed during run");
writeFileSync(
  `${dir}/codex-run-results-g${group}.json`,
  JSON.stringify(result, null, 2) + "\n",
);
console.log(JSON.stringify(result));
if (code !== 0) process.exitCode = 1;
