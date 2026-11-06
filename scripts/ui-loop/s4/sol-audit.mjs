// Run one frozen-harness Sol prompt/image group per shared-lock slot.
// Generate prompts with scripts/ui-loop/audit.mjs --auditor sol --prompt-only.
// Score all groups afterward with that same script's --score arguments.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { auditInputs, blindGuard, validateAudit } from "./audit-evidence.mjs";
const dir = resolve(process.argv[2] ?? "output/ui-loop/s4/loop-0");
const group = Number(process.argv[3]);
if (!Number.isSafeInteger(group) || group < 1)
  throw Error("Pass exactly one group number per lock slot");
const inputs = auditInputs(dir, "sol", group);
const { images } = inputs;
const prompt = `${blindGuard}\n\n${inputs.prompt}`;
writeFileSync(resolve(dir, `effective-sol-g${group}.md`), prompt);
const output = resolve(dir, `raw-sol-g${group}.json`);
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
child.stdin.end(prompt);
const timeout = setTimeout(() => child.kill("SIGTERM"), 30 * 60_000);
const code = await new Promise((done, fail) => {
  child.on("close", done);
  child.on("error", fail);
});
clearTimeout(timeout);
log.end();
let screens;
if (code === 0)
  screens = validateAudit(
    JSON.parse(readFileSync(output, "utf8")),
    inputs.screens,
  );
const after = auditInputs(dir, "sol", group).provenance;
if (JSON.stringify(after) !== JSON.stringify(inputs.provenance))
  throw Error("Audit inputs changed during the group");
writeFileSync(
  resolve(dir, `sol-run-results-g${group}.json`),
  JSON.stringify(
    {
      group,
      exitCode: code,
      images: images.length,
      screens,
      provenance: {
        ...inputs.provenance,
        effectivePromptHash: createHash("sha256").update(prompt).digest("hex"),
      },
    },
    null,
    2,
  ) + "\n",
);
console.log(`Sol group ${group}: exit ${code}`);
process.exitCode = code ?? 1;
