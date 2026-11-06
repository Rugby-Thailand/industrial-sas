// Run one group under /tmp/industrial-ui-heavy.py. Prompts and scoring remain
// owned by the frozen shared audit.mjs; this adapter only bounds CLI scheduling.
import { spawn } from "node:child_process";
import { createWriteStream, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const [loop, group] = process.argv.slice(2);
if (!/^[\w-]+$/.test(loop ?? "") || !/^[1-9]\d*$/.test(group ?? ""))
  throw Error("Expected loop identifier and one positive group number");
const dir = resolve(`output/ui-loop/s3/loop-${loop}`);
const prompt = readFileSync(`${dir}/prompt-sol-g${group}.md`, "utf8");
const imageList = prompt.split("## Images (read each one, in order)\n")[1];
if (!imageList) throw Error("Generate frozen audit prompts first");
const images = imageList
  .split("\n## Output")[0]
  .trim()
  .split("\n")
  .map((line) => {
    const match = /^\d+\. (.+\.png)$/.exec(line);
    if (!match) throw Error("Unexpected frozen prompt image-list format");
    return match[1];
  });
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
    process.cwd(),
    ...images.flatMap((path) => ["-i", path]),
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
  "This is a blind independent audit. Do not read earlier scores, another auditor's output, implementer notes, changes files, ledger, git diff, secrets or environment files. Do not run other agents or models. Inspect the attached pixels and the binding evidence below; do not infer a desired score.\n\n" +
    prompt,
);
const timer = setTimeout(() => child.kill("SIGTERM"), 30 * 60_000);
const code = await new Promise((done, fail) => {
  child.on("error", fail);
  child.on("close", done);
}).finally(() => {
  clearTimeout(timer);
  log.end();
});
const result = { group, exitCode: code };
if (code === 0) {
  const raw = JSON.parse(readFileSync(output, "utf8"));
  if (!Array.isArray(raw.screens)) throw Error("Missing audit screens");
  result.screens = raw.screens.map((screen) => screen.id);
}
writeFileSync(
  `${dir}/codex-run-results-g${group}.json`,
  JSON.stringify(result, null, 2) + "\n",
);
console.log(JSON.stringify(result));
if (code !== 0) process.exitCode = 1;
