#!/usr/bin/env node
// Read-only CI audit pilot (docs/operations/ci-audit-pilot.md).
//
//   node scripts/ci/ci-audit.mjs --from=YYYY-MM-DD --to=YYYY-MM-DD
//     [--repo=owner/name] [--workflow=quality.yml] [--required-job=check]
//     [--max-runs=300] [--out=test-results/ci-audit]
//
// Reads GitHub Actions run/attempt/job metadata through `gh api` (GET only)
// and writes ci-audit-report.json and ci-audit-report.md. Exit 0 when a
// report was written (complete or partial; partial is flagged), 1 when the
// run listing failed, 2 on invalid arguments.
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  HARD_MAX_RUNS,
  aggregate,
  collect,
  parseWindow,
  renderMarkdown,
  sanitizeMessage,
} from "./ci-audit-lib.mjs";

const OPTIONS = {
  from: null,
  to: null,
  repo: process.env.GITHUB_REPOSITORY ?? null,
  workflow: "quality.yml",
  "required-job": "check",
  "max-runs": "300",
  out: "test-results/ci-audit",
};

function usage(message) {
  console.error(`ci-audit: ${message}`);
  process.exit(2);
}

const options = { ...OPTIONS };
for (const arg of process.argv.slice(2)) {
  const match = /^--([a-z-]+)=(.*)$/s.exec(arg);
  if (!match || !(match[1] in OPTIONS)) usage(`unknown argument ${arg}`);
  options[match[1]] = match[2];
}
let window;
try {
  window = parseWindow(options.from, options.to);
} catch (error) {
  usage(error.message);
}
if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(options.repo ?? ""))
  usage("--repo=owner/name is required (or GITHUB_REPOSITORY)");
if (!/^[A-Za-z0-9_.-]+\.ya?ml$/.test(options.workflow))
  usage("--workflow must be a workflow file name such as quality.yml");
const maxRuns = Number(options["max-runs"]);
if (!Number.isInteger(maxRuns) || maxRuns < 1 || maxRuns > HARD_MAX_RUNS)
  usage(`--max-runs must be an integer from 1 to ${HARD_MAX_RUNS}`);
const requiredJob = options["required-job"];
if (!requiredJob) usage("--required-job must not be empty");

let calls = 0;
/** One GET through the gh CLI; GH_TOKEN or the local gh login authorizes it. */
function get(path) {
  calls += 1;
  return new Promise((resolve, reject) => {
    execFile(
      "gh",
      [
        "api",
        "--method=GET",
        "-H",
        "Accept: application/vnd.github+json",
        "-H",
        "X-GitHub-Api-Version: 2022-11-28",
        path,
      ],
      { encoding: "utf8", timeout: 30_000, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          const status = /\(HTTP (\d{3})\)/.exec(stderr)?.[1];
          // Never echo the command line; it adds nothing and may grow.
          const failure = new Error(
            error.killed
              ? "gh api timed out after 30s"
              : stderr.trim().split("\n").at(-1) ||
                  `gh api exited with ${error.code ?? "an error"}`,
          );
          failure.status = status ? Number(status) : undefined;
          reject(failure);
          return;
        }
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(new Error("response was not JSON"));
        }
      },
    );
  });
}

/** Retries a transient failure (timeout, network or 5xx) once; never a 4xx. */
async function api(path) {
  try {
    return await get(path);
  } catch (error) {
    if (error.status >= 400 && error.status < 500) throw error;
    await new Promise((resolve) => setTimeout(resolve, 2000));
    return get(path);
  }
}

const generatedAt = new Date().toISOString();
let report;
let fatal = null;
try {
  const { runs, evidence } = await collect({
    api,
    repo: options.repo,
    workflow: options.workflow,
    window,
    maxRuns,
  });
  report = aggregate({
    runs,
    evidence,
    repo: options.repo,
    workflow: options.workflow,
    window,
    maxRuns,
    requiredJob,
    generatedAt,
  });
} catch (error) {
  fatal = sanitizeMessage(error?.message);
  report = {
    schema: "ci-audit-pilot/v1",
    generatedAt,
    repository: options.repo,
    workflow: options.workflow,
    requiredJob,
    window: { from: window.from, to: window.to, days: window.days },
    evidence: {
      complete: false,
      fatal,
      notes: [`Run listing failed: ${fatal}`],
    },
  };
}
report.apiCalls = calls;

mkdirSync(options.out, { recursive: true });
writeFileSync(
  join(options.out, "ci-audit-report.json"),
  `${JSON.stringify(report, null, 2)}\n`,
);
const markdown = fatal
  ? `# CI audit pilot: ${options.workflow}\n\n**Evidence: none.** Run listing failed: ${fatal}\n`
  : renderMarkdown(report);
writeFileSync(join(options.out, "ci-audit-report.md"), markdown);

console.log(markdown);
console.log(`${calls} read-only API calls; report in ${options.out}/`);
if (fatal) {
  console.error(`::error::CI audit pilot: run listing failed: ${fatal}`);
  process.exit(1);
}
if (!report.evidence.complete)
  console.log(
    `::warning::CI audit pilot evidence is partial: ${report.evidence.notes.join(" ")}`,
  );
