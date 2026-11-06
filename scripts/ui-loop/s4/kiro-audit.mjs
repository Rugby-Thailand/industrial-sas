// Stage 4 independent Opus audit runner. Run through /tmp/industrial-ui-heavy.py.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  createWriteStream,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { auditInputs, validateAudit } from "./audit-evidence.mjs";
const dir = resolve(process.argv[2] ?? "output/ui-loop/s4/loop-0");
const groupNumber = Number(process.argv[3]);
if (!Number.isSafeInteger(groupNumber) || groupNumber < 1)
  throw Error("Pass exactly one group number per lock slot");
const groups = readdirSync(dir).filter(
  (name) => name === `prompt-opus-g${groupNumber}.md`,
);
if (!groups.length) throw Error("Generate blind prompts with audit.mjs first");
const results = await Promise.allSettled(
  groups.map(
    (name) =>
      new Promise((done, fail) => {
        const group = Number(name.match(/g(\d+)/)[1]);
        const output = resolve(dir, `raw-opus-g${group}.json`);
        const inputs = auditInputs(dir, "opus", group);
        const prompt = `Perform the independent visual audit below. Read every listed image as pixels with your image tool, not just source or OCR; report inability honestly. Do not read previous scores, other auditors' outputs, implementer notes, changes files, ledger, git diff, secrets or environment files. Source inspection is read-only. Do not run other agents or models. The ONLY file you may write is ${output}. Write JSON matching the schema there, without Markdown fences. You are Opus 5.5 through Kiro CLI. Read the frozen rubric and all images before scoring.\n\n${inputs.prompt}`;
        writeFileSync(resolve(dir, `effective-opus-g${group}.md`), prompt);
        const log = createWriteStream(resolve(dir, `kiro-opus-g${group}.log`));
        const child = spawn(
          "/Users/macbook/.local/bin/kiro-cli",
          [
            "chat",
            "--model",
            "claude-opus-5.5",
            "--effort",
            "high",
            "--trust-all-tools",
            "--no-interactive",
            prompt,
          ],
          { stdio: ["ignore", "pipe", "pipe"] },
        );
        child.stdout.pipe(log);
        child.stderr.pipe(log);
        const timeout = setTimeout(() => child.kill("SIGTERM"), 30 * 60_000);
        child.on("error", (error) => {
          clearTimeout(timeout);
          log.end();
          fail(error);
        });
        child.on("close", (code) => {
          clearTimeout(timeout);
          log.end();
          console.log(`Kiro group ${group}: exit ${code}`);
          if (code !== 0) return fail(Error(`Group ${group} exit ${code}`));
          try {
            const raw = JSON.parse(readFileSync(output, "utf8"));
            const screens = validateAudit(raw, inputs.screens);
            const after = auditInputs(dir, "opus", group).provenance;
            if (JSON.stringify(after) !== JSON.stringify(inputs.provenance))
              throw Error("Audit inputs changed during the group");
            done({
              group,
              exitCode: code,
              screens,
              provenance: {
                ...inputs.provenance,
                effectivePromptHash: createHash("sha256")
                  .update(prompt)
                  .digest("hex"),
              },
            });
          } catch (error) {
            fail(error);
          }
        });
      }),
  ),
);
writeFileSync(
  resolve(dir, `kiro-run-results-g${groupNumber}.json`),
  JSON.stringify(
    results.map((result) =>
      result.status === "fulfilled"
        ? result
        : { status: result.status, reason: String(result.reason) },
    ),
    null,
    2,
  ) + "\n",
);
if (results.some((result) => result.status === "rejected"))
  process.exitCode = 1;
