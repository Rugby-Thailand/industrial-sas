// One model/group per fair shared slot. Earlier loop runners remain byte-frozen.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { finished } from "node:stream/promises";
import { auditInputs, blindGuard, validateAudit } from "./audit-evidence.mjs";
const [directory, model, value] = process.argv.slice(2);
const dir = resolve(directory ?? ""),
  group = Number(value);
if (
  !(Number(dir.match(/loop-(\d+)$/)?.[1]) >= 3) ||
  !["sol", "opus"].includes(model) ||
  !Number.isSafeInteger(group) ||
  group < 1
)
  throw Error("Pass a new loop directory, sol|opus, and one group");
const helper = readFileSync(new URL(import.meta.url));
const inputs = auditInputs(dir, model, group);
function runtimeProofs() {
  const path = resolve(dir, "runtime-bundle.json");
  const bytes = readFileSync(path),
    bundle = JSON.parse(bytes);
  const hash = (value) => createHash("sha256").update(value).digest("hex");
  if (
    hash(readFileSync(resolve(dir, "runtime-qa.json"))) !==
    bundle.runtimeQaSha256
  )
    throw Error("Frozen runtime summary changed");
  for (const file of bundle.inputs)
    if (hash(readFileSync(file.path)) !== file.sha256)
      throw Error(`Frozen runtime evidence changed: ${file.path}`);
  return { bundleSha256: hash(bytes), files: bundle.inputs };
}
const runtimeProvenance = runtimeProofs();
const attestation =
  "Before scoring, read the binding rubric, accepted decisions, PRODUCT.md, design system, supplied benchmark sections, verified runtime evidence, every listed PNG as pixels and its ARIA snapshot, and relevant frozen source for any source finding. In notes, explicitly state which of these inputs you inspected and any unavailable input. Only if all mandatory inputs were inspected, include the exact text INPUT_ATTESTATION: complete. If any mandatory input or image pixels are unavailable, report that limitation honestly; do not claim completeness or invent a score from source. No earlier scores, other auditor reports or implementer notes are provided or permitted.";
const output = resolve(dir, `raw-${model}-g${group}.json`);
const common = `${blindGuard}\n\n${attestation}\n\n${inputs.prompt}`;
const prompt =
  model === "sol"
    ? common
    : `Read-only independent visual audit using claude-opus-5.5 through Kiro CLI. The ONLY file you may write is ${output}. Write JSON there matching scripts/ui-loop/audit.schema.json, without Markdown fences. Use your image tool for every listed PNG. Do not run other agents or models.\n\n${common}`;
writeFileSync(resolve(dir, `effective-${model}-g${group}.md`), prompt);
const log = createWriteStream(
  resolve(dir, `${model === "sol" ? "codex-sol" : "kiro-opus"}-g${group}.log`),
);
const executable =
  model === "sol" ? "codex" : "/Users/macbook/.local/bin/kiro-cli";
const args =
  model === "sol"
    ? [
        "exec",
        "-c",
        'model="gpt-6.1-sol"',
        "-c",
        'model_reasoning_effort="high"',
        "-s",
        "read-only",
        "-C",
        process.cwd(),
        ...inputs.images.flatMap((path) => ["-i", path]),
        "--output-schema",
        resolve("scripts/ui-loop/audit.schema.json"),
        "-o",
        output,
        "-",
      ]
    : [
        "chat",
        "--model",
        "claude-opus-5.5",
        "--effort",
        "high",
        "--trust-all-tools",
        "--no-interactive",
        prompt,
      ];
const child = spawn(executable, args, {
  stdio: [model === "sol" ? "pipe" : "ignore", "pipe", "pipe"],
});
child.stdout.pipe(log);
child.stderr.pipe(log);
if (model === "sol") child.stdin.end(prompt);
const timeout = setTimeout(() => child.kill("SIGTERM"), 30 * 60_000);
let exitCode,
  error,
  screens,
  attested = false;
try {
  exitCode = await new Promise((done, fail) => {
    child.on("close", done);
    child.on("error", fail);
  });
  if (exitCode !== 0) throw Error(`Audit process exited ${exitCode}`);
  const raw = JSON.parse(readFileSync(output, "utf8"));
  screens = validateAudit(raw, inputs.screens);
  attested = raw.notes.includes("INPUT_ATTESTATION: complete");
  if (!attested)
    throw Error(
      "Mandatory-input inspection not attested; retain raw audit, no complete-audit claim",
    );
  if (
    JSON.stringify(auditInputs(dir, model, group).provenance) !==
      JSON.stringify(inputs.provenance) ||
    !helper.equals(readFileSync(new URL(import.meta.url))) ||
    JSON.stringify(runtimeProofs()) !== JSON.stringify(runtimeProvenance)
  )
    throw Error("Frozen audit inputs or runner changed");
} catch (failure) {
  error = String(failure.message);
  process.exitCode = 1;
} finally {
  clearTimeout(timeout);
  log.end();
  await finished(log);
}
writeFileSync(
  resolve(dir, `${model}-run-results-g${group}.json`),
  JSON.stringify(
    {
      group,
      model,
      runner: "scripts/ui-loop/s4/audit-loop3.mjs",
      requestedModel: model === "sol" ? "gpt-6.1-sol" : "claude-opus-5.5",
      requestedEffort: "high",
      exitCode,
      error,
      screens,
      mandatoryInputsAttested: attested,
      outputLogSha256: createHash("sha256")
        .update(
          readFileSync(
            resolve(
              dir,
              `${model === "sol" ? "codex-sol" : "kiro-opus"}-g${group}.log`,
            ),
          ),
        )
        .digest("hex"),
      provenance: {
        ...inputs.provenance,
        runtime: runtimeProvenance,
        runnerHash: createHash("sha256").update(helper).digest("hex"),
        effectivePromptHash: createHash("sha256").update(prompt).digest("hex"),
      },
    },
    null,
    2,
  ) + "\n",
);
console.log(
  `${model} group ${group}: process ${exitCode}; attestation ${attested}; ${error ?? "validated"}`,
);
