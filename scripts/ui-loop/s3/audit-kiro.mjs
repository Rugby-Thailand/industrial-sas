// Run only under /tmp/industrial-ui-heavy.py. Independent, read-only Kiro audits.
import { spawn } from "node:child_process";
import {
  createWriteStream,
  readFileSync,
  writeFileSync,
  readdirSync,
} from "node:fs";
import { resolve } from "node:path";
import { auditInputs, hash, validateScreens } from "./audit-evidence.mjs";
const loop = process.argv[2];
const selectedGroup = process.argv[3];
if (!loop || !/^[\w-]+$/.test(loop)) throw Error("Expected loop identifier");
if (!/^[1-9]\d*$/.test(selectedGroup ?? ""))
  throw Error("Expected one positive group number for this bounded phase");
const dir = resolve(`output/ui-loop/s3/loop-${loop}`);
const prompts = readdirSync(dir)
  .filter((p) => p === `prompt-opus-g${selectedGroup}.md`)
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
if (!prompts.length) throw Error("Generate frozen audit prompts first");
const results = await Promise.allSettled(
  prompts.map(
    (name) =>
      new Promise((done, fail) => {
        const group = name.match(/g(\d+)/)[1];
        const inputs = auditInputs(dir, "opus", group);
        const output = resolve(dir, `raw-opus-g${group}.json`);
        const prompt = `Perform the independent visual audit below. Read every listed image as image pixels with your image tool, not only source or OCR; report inability honestly. Do not read previous scores, other auditors' outputs, implementer notes, changes files, ledger, git diff, secrets or environment files. Source inspection is read-only. Do not run other agents or models. The ONLY file you may write is ${output}. Write JSON matching the provided schema, without Markdown fences. You are Opus 5.5 accessed through Kiro CLI. Read the binding rubric and inspect all images before scoring.\n\n${inputs.prompt}`;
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
          { cwd: inputs.cwd, stdio: ["ignore", "pipe", "pipe"] },
        );
        child.stdout.pipe(log);
        child.stderr.pipe(log);
        const timer = setTimeout(() => child.kill("SIGTERM"), 30 * 60_000);
        child.on("error", (error) => {
          clearTimeout(timer);
          log.end();
          fail(error);
        });
        child.on("close", (code) => {
          clearTimeout(timer);
          log.end();
          console.log(`Kiro group ${group}: exit ${code}`);
          if (code !== 0) return fail(Error(`group ${group} exit ${code}`));
          try {
            const raw = JSON.parse(readFileSync(output, "utf8"));
            if (!Array.isArray(raw.screens)) throw Error("missing screens");
            if (
              JSON.stringify(auditInputs(dir, "opus", group).provenance) !==
              JSON.stringify(inputs.provenance)
            )
              throw Error("Audit evidence changed during run");
            done({
              group,
              exitCode: code,
              screens: validateScreens(raw, inputs.screens),
              provenance: {
                ...inputs.provenance,
                effectivePromptSha256: hash(prompt),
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
  resolve(dir, `kiro-run-results-g${selectedGroup}.json`),
  JSON.stringify(
    results.map((r) =>
      r.status === "fulfilled"
        ? r
        : { status: r.status, reason: String(r.reason) },
    ),
    null,
    2,
  ) + "\n",
);
if (results.some((r) => r.status === "rejected")) process.exitCode = 1;
