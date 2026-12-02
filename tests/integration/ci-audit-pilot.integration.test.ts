import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  aggregate,
  collect,
  parseWindow,
  percentile,
  renderMarkdown,
  sanitizeMessage,
} from "../../scripts/ci/ci-audit-lib.mjs";
import { workflowPolicyProblems } from "../../scripts/ci/workflow-lib.mjs";

const NOW = Date.parse("2026-11-29T12:00:00Z");
const REPO = "acme/app";
const window = parseWindow("2026-11-15", "2026-11-28", NOW);
const at = (minute: number, second = 0) =>
  new Date(
    Date.parse("2026-11-20T10:00:00Z") + minute * 60_000 + second * 1000,
  ).toISOString();

type Job = {
  id?: number;
  name: string;
  status?: string;
  conclusion: string | null;
  created_at: string | null;
  started_at: string;
  completed_at: string;
  run_attempt?: number;
  run_id?: number;
  runner_id?: number | null;
};
const job = (
  name: string,
  conclusion: string | null,
  start: number,
  end: number,
  queuedSeconds = 0,
): Job => ({
  name,
  status: "completed",
  conclusion,
  created_at: at(start, -queuedSeconds),
  started_at: at(start),
  completed_at: at(end),
  run_attempt: 1,
});

type Fixture = {
  id: number;
  event?: string;
  head_branch?: string;
  status?: string;
  conclusion?: string;
  run_attempt?: number;
  created_at?: string;
  attempt1Conclusion?: string;
  attempt1Status?: string;
  attempt1StartedAt?: string | null;
  attempt1Id?: number;
  jobs?: Job[];
};

/** Fake read-only API; records every requested path. */
function fakeApi(
  fixtures: Fixture[],
  {
    totalCount,
    fail = {},
  }: { totalCount?: number; fail?: Record<string, number> } = {},
) {
  const calls: string[] = [];
  const runs = fixtures.map((run) => ({
    event: "pull_request",
    head_branch: "feature",
    status: "completed",
    conclusion: run.attempt1Conclusion ?? "success",
    run_attempt: 1,
    created_at: at(0),
    ...run,
  }));
  async function api(path: string) {
    calls.push(path);
    for (const [fragment, status] of Object.entries(fail))
      if (path.includes(fragment)) {
        const error = new Error(
          `gh: failed with token ghp_${"a".repeat(36)} (HTTP ${status})`,
        ) as Error & { status: number };
        error.status = status;
        throw error;
      }
    let match = /\/runs\?.*page=(\d+)/.exec(path);
    if (match) {
      const page = Number(match[1]);
      return {
        total_count: totalCount ?? runs.length,
        workflow_runs: runs.slice((page - 1) * 100, page * 100),
      };
    }
    match = /\/runs\/(\d+)\/attempts\/1\/jobs\?per_page=100&page=(\d+)$/.exec(
      path,
    );
    if (match) {
      const run = runs.find((candidate) => candidate.id === Number(match![1]))!;
      const jobs = run.jobs ?? [];
      const page = Number(match[2]);
      return {
        total_count: jobs.length,
        jobs: jobs
          .map((entry, index) => ({
            id: index + 1,
            run_id: run.id,
            runner_id: 1,
            ...entry,
          }))
          .slice((page - 1) * 100, page * 100),
      };
    }
    match = /\/runs\/(\d+)\/attempts\/1$/.exec(path);
    if (match) {
      const run = runs.find((candidate) => candidate.id === Number(match![1]))!;
      return {
        id: run.attempt1Id ?? run.id,
        event: run.event,
        status: run.attempt1Status ?? run.status,
        run_attempt: 1,
        conclusion: run.attempt1Conclusion ?? run.conclusion,
        created_at: run.created_at,
        run_started_at:
          run.attempt1StartedAt === undefined
            ? run.created_at
            : run.attempt1StartedAt,
      };
    }
    throw new Error(`unexpected path ${path}`);
  }
  return { api, calls };
}

const passingJobs = (checkEnd: number) => [
  job("Tests (1/6)", "success", 0, checkEnd - 1, 5),
  job("Dependency review", "skipped", 0, 0),
  job("check", "success", checkEnd - 1, checkEnd, 2),
];

async function report(fixtures: Fixture[], options = {}, maxRuns = 300) {
  const { api, calls } = fakeApi(fixtures, options);
  const { runs, evidence } = await collect({
    api,
    repo: REPO,
    workflow: "quality.yml",
    window,
    maxRuns,
  });
  return {
    calls,
    report: aggregate({
      runs,
      evidence,
      repo: REPO,
      workflow: "quality.yml",
      window,
      maxRuns,
      requiredJob: "check",
      generatedAt: "2026-11-29T12:00:00.000Z",
    }),
  };
}

describe("fixed audit window", () => {
  it("is a closed UTC window that ended before today", () => {
    expect(window).toMatchObject({
      days: 14,
      startIso: "2026-11-15T00:00:00Z",
      endIso: "2026-11-28T23:59:59Z",
    });
    expect(parseWindow("2026-11-28", "2026-11-28", NOW).days).toBe(1);
  });

  it.each([
    ["today", "2026-11-20", "2026-11-29"],
    ["reversed", "2026-11-20", "2026-11-19"],
    ["too long", "2026-10-01", "2026-11-20"],
    ["not a date", "2026-02-30", "2026-03-01"],
    ["not a day", "2026-11-01T00:00", "2026-11-02"],
    ["missing", undefined, "2026-11-02"],
  ])("rejects a %s window", (_reason, from, to) => {
    expect(() => parseWindow(from as string, to, NOW)).toThrow();
  });
});

describe("collection contract", () => {
  it("reads only listed run, attempt 1 and attempt 1 job metadata", async () => {
    const { calls } = await report([{ id: 1, jobs: passingJobs(4) }]);
    expect(calls).toEqual([
      "repos/acme/app/actions/workflows/quality.yml/runs?created=2026-11-15T00:00:00Z..2026-11-28T23:59:59Z&per_page=100&page=1&exclude_pull_requests=true",
      "repos/acme/app/actions/runs/1/attempts/1",
      "repos/acme/app/actions/runs/1/attempts/1/jobs?per_page=100&page=1",
    ]);
    expect(calls.join("\n")).not.toMatch(/logs|artifacts|rerun|cancel/);
  });

  it("paginates the run listing and flags a cap as partial evidence", async () => {
    const fixtures = Array.from({ length: 150 }, (_, index) => ({
      id: index + 1,
      jobs: passingJobs(4),
    }));
    const full = await report(fixtures);
    expect(
      full.calls.filter((path) => path.includes("/workflows/")),
    ).toHaveLength(2);
    expect(full.report.evidence).toMatchObject({ complete: true, listed: 150 });
    expect(full.report.cohorts.pull_request.analyzed).toBe(150);

    const capped = await report(fixtures, {}, 120);
    expect(capped.report.evidence.complete).toBe(false);
    expect(capped.report.evidence.notes.join()).toMatch(
      /Run cap reached.*120 of 150/,
    );
    expect(capped.report.cohorts.pull_request.runs).toBe(120);
  });

  it("separates cohorts and accounts for every excluded run", async () => {
    const { report: result } = await report([
      { id: 1, jobs: passingJobs(4) },
      { id: 2, event: "push", head_branch: "main", jobs: passingJobs(6) },
      { id: 3, event: "workflow_dispatch", head_branch: "main" },
      { id: 4, event: "push", head_branch: "other" },
      { id: 5, status: "in_progress" },
      { id: 6, created_at: "2026-11-29T00:00:01Z" },
    ]);
    expect(result.cohorts.pull_request).toMatchObject({
      runs: 2,
      analyzed: 1,
      incomplete: 1,
    });
    expect(result.cohorts.main_push.runs).toBe(1);
    expect(result.cohorts.main_push.timeToRequiredCheck.p50Ms).toBe(360_000);
    expect(result.evidence.excludedByEvent).toEqual({
      workflow_dispatch: 1,
      "push:other-branch": 1,
    });
    expect(result.evidence.complete).toBe(false);
    expect(result.evidence.notes.join(" ")).toMatch(
      /1 cohort run\(s\) were still in progress.*1 listed run\(s\) fell outside/,
    );
  });

  it("rejects short pages and duplicate run IDs while accepting a valid empty window", async () => {
    await expect(report([{ id: 1 }], { totalCount: 2 })).rejects.toThrow(
      /declared total/,
    );
    await expect(report([{ id: 1 }, { id: 1 }])).rejects.toThrow(
      /duplicate ID/,
    );
    const empty = await report([]);
    expect(empty.report.evidence).toMatchObject({
      complete: true,
      listed: 0,
      listedTotal: 0,
    });
    expect(empty.report.cohorts.pull_request.timeToRequiredCheck.n).toBe(0);
  });

  it("uses the completed first attempt even while a retry is running", async () => {
    const result = await report([
      {
        id: 1,
        status: "in_progress",
        run_attempt: 2,
        attempt1Status: "completed",
        jobs: passingJobs(4),
      },
    ]);
    expect(result.report.evidence.complete).toBe(true);
    expect(result.report.cohorts.pull_request).toMatchObject({
      analyzed: 1,
      retries: { rerun: 1 },
    });
  });

  it("records sanitized per-run errors and stops when rate limited", async () => {
    const fixtures = [1, 2, 3].map((id) => ({ id, jobs: passingJobs(4) }));
    const missing = await report(fixtures, {
      fail: { "runs/2/attempts": 404 },
    });
    expect(missing.report.evidence.errors).toEqual([
      expect.objectContaining({ runId: 2, stage: "attempt" }),
    ]);
    expect(JSON.stringify(missing.report)).not.toMatch(/ghp_a{10}/);
    expect(missing.report.cohorts.pull_request).toMatchObject({
      runs: 3,
      analyzed: 2,
      failedToFetch: 1,
    });

    const limited = await report(fixtures, { fail: { "/attempts/1": 403 } });
    expect(limited.report.evidence.complete).toBe(false);
    expect(limited.report.evidence.notes.join()).toMatch(/Collection stopped/);
    expect(limited.report.cohorts.pull_request.analyzed).toBe(0);
  });

  it("rejects job pages that mix attempts or omit jobs", async () => {
    const mixed = passingJobs(4).map((entry) => ({ ...entry, run_attempt: 2 }));
    const { report: result } = await report([{ id: 1, jobs: mixed }]);
    expect(result.evidence.errors[0]).toMatchObject({ stage: "jobs" });
    expect(result.cohorts.pull_request.analyzed).toBe(0);
  });

  it("rejects a mismatched attempt or job run ID and duplicate job IDs", async () => {
    const fixtures = [
      { id: 1, attempt1Id: 47, jobs: passingJobs(4) },
      { id: 2, jobs: [{ ...job("check", "success", 3, 4), run_id: 47 }] },
      { id: 3, jobs: passingJobs(4).map((entry) => ({ ...entry, id: 47 })) },
    ];
    const { report: result } = await report(fixtures);
    expect(result.evidence.complete).toBe(false);
    expect(
      result.evidence.errors
        .map((error: { stage: string }) => error.stage)
        .sort(),
    ).toEqual(["attempt", "jobs", "jobs"]);
    expect(result.cohorts.pull_request.analyzed).toBe(0);
  });

  it("redacts tokens and bounds error text", () => {
    const text = sanitizeMessage(
      `bad ghs_${"x".repeat(30)} Bearer abc\n${"y".repeat(400)}`,
    );
    expect(text).not.toMatch(/ghs_x|abc|\n/);
    expect(text.length).toBeLessThanOrEqual(160);
  });
});

describe("aggregation", () => {
  it("uses nearest-rank percentiles", () => {
    const values = Array.from({ length: 20 }, (_, index) => index + 1);
    expect(percentile(values, 50)).toBe(10);
    expect(percentile(values, 95)).toBe(19);
    expect(percentile([7], 95)).toBe(7);
    expect(percentile([], 50)).toBeNull();
  });

  it("keeps the reliability denominator to decisive attempt 1 outcomes", async () => {
    const check = (conclusion: string | null, status = "completed") => [
      job("Tests (1/6)", "success", 0, 3),
      { ...job("check", conclusion, 3, 4), status },
    ];
    const { report: result } = await report([
      { id: 1, jobs: check("success") },
      { id: 2, jobs: check("failure"), attempt1Conclusion: "failure" },
      { id: 3, jobs: check("timed_out"), attempt1Conclusion: "failure" },
      // Superseded: the always() check fails on cancelled needs.
      { id: 4, jobs: check("failure"), attempt1Conclusion: "cancelled" },
      { id: 5, jobs: check("skipped") },
      { id: 6, jobs: [job("Tests (1/6)", "success", 0, 3)] },
      { id: 7, jobs: check("neutral") },
      {
        id: 8,
        jobs: check("failure"),
        attempt1Conclusion: "failure",
        run_attempt: 2,
        conclusion: "success",
      },
      {
        id: 9,
        jobs: check("success"),
        attempt1Conclusion: "failure",
      },
    ]);
    const { reliability, retries } = result.cohorts.pull_request;
    expect(reliability).toEqual({
      pass: 2,
      fail: 2,
      timedOut: 1,
      denominator: 5,
      passRate: 0.4,
      skipped: 1,
      cancelled: 1,
      missing: 1,
      other: 1,
      checkPassedRunFailed: 1,
    });
    expect(retries).toEqual({ rerun: 1, attempt1FailedLaterPassed: 1 });
  });

  it("times only successful checks and sums valid non-skipped job spans", async () => {
    const { report: result } = await report([
      {
        id: 1,
        event: "push",
        head_branch: "main",
        attempt1StartedAt: at(0, 30),
        jobs: [
          job("Tests (1/6)", "success", 0, 3, 10),
          job("Browser (smoke)", "failure", 0, 2, 30),
          job("Dependency review", "skipped", 0, 9),
          job("check", "success", 3, 4),
          job("Staging release", "skipped", 4, 4),
          job("Production release", "success", 4, 9),
          { ...job("Tests (2/6)", "cancelled", 1, 0) },
          { ...job("Staging release", "cancelled", 4, 4), runner_id: null },
        ],
      },
      {
        id: 2,
        event: "push",
        head_branch: "main",
        jobs: [job("check", "failure", 3, 8)],
        attempt1Conclusion: "failure",
      },
    ]);
    const cohort = result.cohorts.main_push;
    expect(cohort.timeToRequiredCheck).toEqual({
      n: 1,
      p50Ms: 210_000,
      p95Ms: 210_000,
      maxMs: 210_000,
      missing: 0,
      invalid: 0,
    });
    expect(cohort.usage).toEqual({
      qualityJobMs: (3 + 2 + 1 + 5) * 60_000,
      qualityJobs: 4,
      releaseJobMs: 5 * 60_000,
      releaseJobs: 1,
      invalidSpans: 1,
      unassignedJobs: 1,
    });
    // Quality jobs only: 10s and 30s waits plus two immediate checks.
    expect(cohort.runnerPickup).toMatchObject({
      n: 4,
      p50Ms: 0,
      maxMs: 30_000,
      missing: 0,
      invalid: 0,
    });
    expect(cohort.jobDurations.map((entry) => entry.name)).toEqual([
      "Tests (1/6)",
      "check",
    ]);
    expect(result.cohorts.pull_request.runs).toBe(0);
  });

  it("separates missing and negative timestamps and excludes cancelled check success", async () => {
    const { report: result } = await report([
      {
        id: 1,
        attempt1StartedAt: at(0, -1),
        jobs: [
          ...passingJobs(4),
          { ...job("Tests (2/6)", "success", 0, 1), created_at: at(0, 5) },
        ],
      },
      {
        id: 2,
        attempt1StartedAt: null,
        jobs: [
          ...passingJobs(4),
          { ...job("Tests (3/6)", "success", 0, 1), created_at: null },
        ],
      },
      { id: 3, attempt1Conclusion: "cancelled", jobs: passingJobs(9) },
    ]);
    const cohort = result.cohorts.pull_request;
    expect(cohort.timeToRequiredCheck).toMatchObject({
      n: 1,
      missing: 1,
      invalid: 0,
      maxMs: 241_000,
    });
    expect(cohort.runnerPickup).toMatchObject({
      n: 6,
      maxMs: 5_000,
      missing: 1,
      invalid: 1,
    });
  });

  it("renders a sanitized Markdown summary that states partial evidence", async () => {
    const { report: result } = await report([{ id: 1, jobs: passingJobs(4) }], {
      fail: { "runs/1/attempts": 500 },
    });
    const markdown = renderMarkdown(result);
    expect(markdown).toContain("**Evidence: PARTIAL.**");
    expect(markdown).toContain("Runner time, not cost.");
    expect(markdown).not.toMatch(/ghp_/);
  });
});

describe("CLI and workflow", () => {
  it("refuses an open-ended window before calling the API", () => {
    const tomorrow = new Date(Date.now() + 86_400_000)
      .toISOString()
      .slice(0, 10);
    const result = spawnSync(
      process.execPath,
      [
        "scripts/ci/ci-audit.mjs",
        "--repo=acme/app",
        `--from=${tomorrow}`,
        `--to=${tomorrow}`,
      ],
      { encoding: "utf8" },
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/completed UTC day/);
  });

  it.each(["empty", "rate-limited"])(
    "fails the hosted smoke and writes diagnostics when %s",
    (fixture) => {
      const dir = mkdtempSync(join(tmpdir(), "ci-audit-smoke-"));
      try {
        writeFileSync(
          join(dir, "gh"),
          `#!/usr/bin/env node
const path = process.argv.at(-1);
if (path.includes('/workflows/')) {
  const runs = ${fixture === "empty" ? "[]" : JSON.stringify([{ id: 1, event: "pull_request", created_at: at(0) }])};
  console.log(JSON.stringify({ total_count: runs.length, workflow_runs: runs }));
} else {
  console.error('gh: rate limited (HTTP 429)');
  process.exitCode = 1;
}
`,
          { mode: 0o755 },
        );
        const result = spawnSync(
          process.execPath,
          [
            "scripts/ci/ci-audit.mjs",
            `--repo=${REPO}`,
            `--from=${window.from}`,
            `--to=${window.to}`,
            "--require-complete=true",
            `--out=${dir}`,
          ],
          {
            encoding: "utf8",
            env: {
              ...process.env,
              PATH: `${dir}${delimiter}${process.env.PATH}`,
            },
          },
        );
        expect(result.status).toBe(1);
        expect(result.stderr).toContain(
          "did not meet the hosted smoke requirements",
        );
        expect(readFileSync(join(dir, "ci-audit-report.md"), "utf8")).toContain(
          "hosted smoke requires complete evidence",
        );
        expect(
          JSON.parse(readFileSync(join(dir, "ci-audit-report.json"), "utf8"))
            .evidence.complete,
        ).toBe(fixture === "empty");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  const pilot = readFileSync(".github/workflows/ci-audit-pilot.yml", "utf8");
  const problems = (text: string) =>
    workflowPolicyProblems({
      workflows: { "ci-audit-pilot.yml": text },
      exceptions: [],
      now: NOW,
    }).filter((problem) => problem.startsWith("ci-audit-pilot.yml"));

  it("keeps the pilot manual, read-only and same-repository", () => {
    expect(problems(pilot)).toEqual([]);
  });

  it.each([
    [
      "a schedule",
      "  workflow_dispatch:\n",
      '  schedule:\n    - cron: "0 0 * * 1"\n  workflow_dispatch:\n',
    ],
    ["pull_request_target", "  pull_request:\n", "  pull_request_target:\n"],
    [
      "unfiltered PRs",
      "    paths:\n      - .github/workflows/ci-audit-pilot.yml\n      - scripts/ci/ci-audit.mjs\n      - scripts/ci/ci-audit-lib.mjs\n",
      "",
    ],
    ["write access", "      actions: read\n", "      actions: write\n"],
    [
      "unrelated paths",
      "      - scripts/ci/ci-audit-lib.mjs\n",
      "      - package.json\n",
    ],
    [
      "fork PRs",
      " || github.event.pull_request.head.repo.full_name == github.repository",
      " || github.event_name == 'pull_request'",
    ],
    [
      "an extra command",
      '          --out="$RUNNER_TEMP/ci-audit"',
      '          --out="$RUNNER_TEMP/ci-audit"; echo unexpected',
    ],
    [
      "an unconditional guard",
      "    if: ${{ github.event_name",
      "    if: ${{ true || github.event_name",
    ],
    [
      "a missing summary",
      '            cat "$RUNNER_TEMP/ci-audit/ci-audit-report.md" >> "$GITHUB_STEP_SUMMARY"',
      "            echo missing",
    ],
    [
      "a missing artifact",
      "        uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2\n",
      "",
    ],
    [
      "a secret",
      "          GH_TOKEN: ${{ github.token }}\n",
      "          GH_TOKEN: ${{ secrets.ADMIN_TOKEN }}\n",
    ],
  ])("rejects %s", (_reason, from, to) => {
    expect(pilot).toContain(from);
    expect(problems(pilot.replace(from, to))).not.toEqual([]);
  });
});
