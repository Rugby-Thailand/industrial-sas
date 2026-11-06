#!/usr/bin/env node
// Run only through the machine-wide heavy-job lock, after audit.mjs --prompt-only.
import { spawn } from "node:child_process";
import {
  createWriteStream,
  readFileSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { resolve } from "node:path";
const loop = process.argv[2];
if (!/^\d+$/.test(loop ?? "")) throw Error("Provide a loop number");
const requestedGroup = process.argv[3];
if (!/^[1-9]\d*$/.test(requestedGroup ?? ""))
  throw Error("Provide one group number for this bounded phase");
const dir = resolve(`output/ui-loop/s2/loop-${loop}`);
const runtimeCompanion = resolve(dir, "runtime-qa-compact.json");
const runtimeNote = existsSync(runtimeCompanion)
  ? `Read the verified runtime companion at ${runtimeCompanion}. It preserves the runtime evidence and replaces an oversized rendered test parameter with its exact source title and hash; the original report remains available at ${resolve(dir, "runtime-qa.json")}. The companion compactEvidence metadata gives the original SHA and exact replacement provenance. The standalone equality-verification receipt is ${resolve(dir, "runtime-compaction-verification.json")}; it documents the sole title replacement and metadata additions. Report your actual evidence access; do not imply you read material you did not inspect.\n\n`
  : "";
const mandatoryManifest = resolve(
  dir,
  `mandatory-inputs-g${requestedGroup}.md`,
);
if (!existsSync(mandatoryManifest))
  throw Error("Missing mandatory frozen input manifest");
const mandatoryNote = readFileSync(mandatoryManifest, "utf8");
const groups = [`prompt-opus-g${requestedGroup}.md`];
if (!existsSync(resolve(dir, groups[0])))
  throw Error("Generate prompts with the frozen audit harness first");
const results = await Promise.allSettled(
  groups.map(
    (file) =>
      new Promise((done, fail) => {
        const group = Number(file.match(/g(\d+)/)[1]);
        const output = resolve(dir, `raw-opus-g${group}.json`);
        if (existsSync(output))
          return fail(Error(`Refusing to reuse existing ${output}`));
        const prompt = `Perform the independent visual audit described below. Read every listed image as image pixels with your image tool, not only source or OCR. Report inability honestly. Do not read previous audit scores, other auditors' outputs, implementer notes, changes files, ledger, git diff, secrets or environment files. Source inspection is read-only. Do not run other agents or models. The ONLY file you may write is ${output}. Do not create temporary crops, transformed images, scripts or other files, even if you intend to delete them. Inspect the original captures directly; report any reading limitation. Write JSON matching the supplied schema; no Markdown fences. You are Opus 5.5 through Kiro CLI. Read the binding rubric and inspect all images before scoring.\n\n${readFileSync(resolve(dir, file), "utf8")}`;
        const log = createWriteStream(resolve(dir, `kiro-opus-g${group}.log`));
        const startedAt = new Date().toISOString();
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
            runtimeNote + prompt + "\n\n" + mandatoryNote,
          ],
          { stdio: ["ignore", "pipe", "pipe"] },
        );
        child.stdout.pipe(log);
        child.stderr.pipe(log);
        const timer = setTimeout(() => child.kill("SIGTERM"), 20 * 60 * 1000);
        child.on("error", (e) => {
          clearTimeout(timer);
          log.end();
          fail(e);
        });
        child.on("close", (code) => {
          clearTimeout(timer);
          log.end();
          console.log(`Kiro group ${group}: exit ${code}`);
          if (code !== 0) return fail(Error(`group ${group} exit ${code}`));
          try {
            const raw = JSON.parse(readFileSync(output, "utf8"));
            if (!Array.isArray(raw.screens)) throw Error("missing screens");
            done({
              group,
              startedAt,
              finishedAt: new Date().toISOString(),
              exitCode: code,
              runtimeCompanion: runtimeNote ? runtimeCompanion : null,
              screens: raw.screens.map((s) => s.id),
            });
          } catch (e) {
            fail(e);
          }
        });
      }),
  ),
);
writeFileSync(
  resolve(dir, `kiro-run-results-g${requestedGroup}.json`),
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
