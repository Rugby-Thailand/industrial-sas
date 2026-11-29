// Read-only CI audit pilot: collection contract and aggregation.
// See docs/operations/ci-audit-pilot.md. Only GitHub Actions run, attempt and
// job metadata is read; logs, artifacts and secrets are never requested, and
// nothing is written to GitHub. `api(path)` returns parsed JSON or throws an
// error carrying an HTTP `status` when one is known.

export const SCHEMA = "ci-audit-pilot/v1";
export const MAX_WINDOW_DAYS = 31;
// Each listed run costs about two GETs (attempt 1 and its jobs), so 400 runs
// plus listing pages and retries stay inside the request budget.
export const HARD_MAX_RUNS = 400;
export const MAX_API_CALLS = 900;
export const PAGE_SIZE = 100;
const MAX_JOB_PAGES = 3;
export const COHORTS = Object.freeze({
  pull_request: "Pull request, first attempt",
  main_push: "Push to main, first attempt",
});
// Deploy jobs are not quality work; their spans are reported on their own.
export const RELEASE_JOBS = Object.freeze([
  "Staging release",
  "Production release",
]);
const DECISIVE = { success: "pass", failure: "fail", timed_out: "timedOut" };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/**
 * Closed, fixed UTC window `[from 00:00:00Z, to 23:59:59Z]`. It must end
 * before `now`'s UTC day, so a rerun of the same window reads the same runs.
 */
export function parseWindow(from, to, now = Date.now()) {
  if (!DAY.test(from ?? "") || !DAY.test(to ?? ""))
    throw new Error("--from and --to must be YYYY-MM-DD (UTC)");
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T23:59:59Z`);
  if (
    Number.isNaN(start) ||
    Number.isNaN(end) ||
    new Date(start).toISOString().slice(0, 10) !== from ||
    new Date(end).toISOString().slice(0, 10) !== to
  )
    throw new Error("--from and --to must be real calendar dates");
  if (end < start) throw new Error("--to must not precede --from");
  const days = Math.round((end + 1000 - start) / DAY_MS);
  if (days > MAX_WINDOW_DAYS)
    throw new Error(`window is ${days} days; the limit is ${MAX_WINDOW_DAYS}`);
  const today = Date.parse(
    `${new Date(now).toISOString().slice(0, 10)}T00:00:00Z`,
  );
  if (end >= today)
    throw new Error("--to must be a completed UTC day (before today)");
  return {
    from,
    to,
    days,
    startIso: `${from}T00:00:00Z`,
    endIso: `${to}T23:59:59Z`,
  };
}

/** Removes tokens and collapses an error into one short, log-free line. */
export function sanitizeMessage(value) {
  return String(value ?? "")
    .replace(/\b(?:gh[opsur]_|github_pat_)[A-Za-z0-9_]{10,}/g, "[redacted]")
    .replace(/\b(Bearer|token)\s+\S+/gi, "$1 [redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

const time = (value) => {
  const ms = Date.parse(value ?? "");
  return Number.isNaN(ms) ? null : ms;
};
const span = (start, end) => {
  const a = time(start);
  const b = time(end);
  return a === null || b === null || b < a ? null : b - a;
};

export function cohortOf(run) {
  if (run.event === "pull_request") return "pull_request";
  if (run.event === "push" && run.head_branch === "main") return "main_push";
  return null;
}

async function pool(items, size, worker) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) await worker(items[next++]);
    }),
  );
}

const sanitizedJob = (job) => ({
  name: sanitizeMessage(job.name),
  status: job.status ?? null,
  conclusion: job.conclusion ?? null,
  createdAt: job.created_at ?? null,
  startedAt: job.started_at ?? null,
  completedAt: job.completed_at ?? null,
  runnerAssigned: Number.isSafeInteger(job.runner_id) && job.runner_id > 0,
});

async function readPages(api, endpoint, key, limit) {
  const records = [];
  const ids = new Set();
  let total = null;
  for (let page = 1; ; page += 1) {
    const body = await api(endpoint(page));
    if (
      !Array.isArray(body?.[key]) ||
      !Number.isSafeInteger(body.total_count) ||
      body.total_count < 0
    )
      throw new Error(`${key} response is missing a valid page or total`);
    if (total !== null && total !== body.total_count)
      throw new Error(`${key} total changed while reading pages`);
    total = body.total_count;
    const entries = body[key];
    if (entries.length !== Math.min(PAGE_SIZE, total - records.length))
      throw new Error(`${key} page does not match the declared total`);
    for (const record of entries) {
      if (
        !Number.isSafeInteger(record?.id) ||
        record.id < 1 ||
        ids.has(record.id)
      )
        throw new Error(`${key} page has an invalid or duplicate ID`);
      ids.add(record.id);
      records.push(record);
    }
    if (records.length >= Math.min(total, limit))
      return { records: records.slice(0, limit), total };
  }
}

/**
 * Lists the workflow's runs created inside the window (newest first, bounded
 * by `maxRuns`), then reads attempt 1 and its jobs for each completed run in
 * a cohort. Failures are recorded per run; rate limiting stops collection.
 */
export async function collect({
  api,
  repo,
  workflow,
  window,
  maxRuns,
  concurrency = 4,
}) {
  const evidence = {
    listedTotal: null,
    listed: 0,
    capped: false,
    aborted: null,
    incomplete: 0,
    outsideWindow: 0,
    excludedByEvent: {},
    errors: [],
  };
  const base = `repos/${repo}/actions`;
  const created = `${window.startIso}..${window.endIso}`;
  const { records: listed, total: listedTotal } = await readPages(
    api,
    (page) =>
      `${base}/workflows/${encodeURIComponent(workflow)}/runs?created=${created}&per_page=${PAGE_SIZE}&page=${page}&exclude_pull_requests=true`,
    "workflow_runs",
    maxRuns,
  );
  evidence.listedTotal = listedTotal;
  evidence.capped = listedTotal > maxRuns;
  const start = time(window.startIso);
  const end = time(window.endIso);
  const candidates = [];
  for (const run of listed) {
    evidence.listed += 1;
    const createdAt = time(run.created_at);
    if (createdAt === null || createdAt < start || createdAt > end) {
      evidence.outsideWindow += 1;
      continue;
    }
    const cohort = cohortOf(run);
    if (!cohort) {
      const key = `${run.event}${run.event === "push" ? `:${run.head_branch === "main" ? "main" : "other-branch"}` : ""}`;
      evidence.excludedByEvent[key] = (evidence.excludedByEvent[key] ?? 0) + 1;
      continue;
    }
    candidates.push({ run, cohort });
  }

  const runs = [];
  await pool(candidates, concurrency, async ({ run, cohort }) => {
    const record = {
      id: run.id,
      cohort,
      createdAt: run.created_at,
      latestAttempt: Number(run.run_attempt ?? 1),
      latestConclusion: run.conclusion ?? null,
      attempt1: null,
      jobs: null,
    };
    runs.push(record);
    if (evidence.aborted) {
      record.error = "not fetched: collection stopped";
      return;
    }
    let stage = "attempt";
    try {
      const attempt = await api(`${base}/runs/${run.id}/attempts/1`);
      if (
        attempt?.id !== run.id ||
        attempt.run_attempt !== 1 ||
        attempt.event !== run.event
      )
        throw new Error("attempt 1 does not match the listed run");
      if (attempt.status !== "completed") {
        evidence.incomplete += 1;
        record.incomplete = true;
        return;
      }
      record.attempt1 = {
        conclusion: attempt.conclusion ?? null,
        runStartedAt: attempt.run_started_at ?? null,
      };
      stage = "jobs";
      const { records: jobs, total } = await readPages(
        api,
        (page) =>
          `${base}/runs/${run.id}/attempts/1/jobs?per_page=${PAGE_SIZE}&page=${page}`,
        "jobs",
        PAGE_SIZE * MAX_JOB_PAGES,
      );
      if (jobs.length !== total)
        throw new Error(`read ${jobs.length} of ${total} jobs`);
      if (jobs.some((job) => job.run_id !== run.id || job.run_attempt !== 1))
        throw new Error(
          "jobs response does not match the requested run and attempt",
        );
      record.jobs = jobs.map(sanitizedJob);
    } catch (error) {
      const message = sanitizeMessage(error?.message);
      record.error = `${stage}: ${message}`;
      evidence.errors.push({ runId: run.id, stage, message });
      if (error?.code === "CI_AUDIT_REQUEST_BUDGET")
        evidence.aborted ??= `API request budget of ${MAX_API_CALLS} reached`;
      if (error?.status === 403 || error?.status === 429)
        evidence.aborted ??= `rate limited or forbidden (HTTP ${error.status})`;
    }
  });
  runs.sort((a, b) => (time(a.createdAt) ?? 0) - (time(b.createdAt) ?? 0));
  return { runs, evidence };
}

/** Nearest-rank percentile of a numeric array; null when empty. */
export function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

const stats = (values) => ({
  n: values.length,
  p50Ms: percentile(values, 50),
  p95Ms: percentile(values, 95),
  maxMs: values.length ? Math.max(...values) : null,
});

function collectTiming({ samples, gaps }, start, end) {
  const duration = span(start, end);
  if (duration !== null) samples.push(duration);
  else if (!start || !end) gaps.missing += 1;
  else gaps.invalid += 1;
}

function cohortSummary(records, requiredJob) {
  const usable = records.filter((record) => record.jobs && record.attempt1);
  const toCheck = { samples: [], gaps: { missing: 0, invalid: 0 } };
  const pickup = { samples: [], gaps: { missing: 0, invalid: 0 } };
  const reliability = {
    pass: 0,
    fail: 0,
    timedOut: 0,
    denominator: 0,
    passRate: null,
    skipped: 0,
    cancelled: 0,
    missing: 0,
    other: 0,
    checkPassedRunFailed: 0,
  };
  const retries = { rerun: 0, attempt1FailedLaterPassed: 0 };
  const usage = {
    qualityJobMs: 0,
    qualityJobs: 0,
    releaseJobMs: 0,
    releaseJobs: 0,
    invalidSpans: 0,
    unassignedJobs: 0,
  };
  const byJob = new Map();
  for (const record of usable) {
    const check = record.jobs.filter((job) => job.name === requiredJob);
    let outcome = "missing";
    if (check.length === 1) {
      const [job] = check;
      outcome =
        job.status !== "completed"
          ? "other"
          : (DECISIVE[job.conclusion] ??
            (job.conclusion === "skipped" || job.conclusion === "cancelled"
              ? job.conclusion
              : "other"));
    } else if (check.length > 1) outcome = "other";
    // A superseded or manually cancelled run still runs the always() check,
    // which then fails on cancelled needs. That is not a quality failure.
    if (record.attempt1.conclusion === "cancelled") outcome = "cancelled";
    reliability[outcome] += 1;
    if (outcome === "pass")
      collectTiming(
        toCheck,
        record.attempt1.runStartedAt,
        check[0].completedAt,
      );
    if (outcome === "pass" && record.attempt1.conclusion !== "success")
      reliability.checkPassedRunFailed += 1;
    if (record.latestAttempt > 1) {
      retries.rerun += 1;
      if (
        (outcome === "fail" || outcome === "timedOut") &&
        record.latestConclusion === "success"
      )
        retries.attempt1FailedLaterPassed += 1;
    }
    for (const job of record.jobs) {
      if (job.conclusion === "skipped") continue;
      if (!job.runnerAssigned) {
        usage.unassignedJobs += 1;
        continue;
      }
      const ran =
        job.status === "completed"
          ? span(job.startedAt, job.completedAt)
          : null;
      if (ran === null) {
        usage.invalidSpans += 1;
        continue;
      }
      if (RELEASE_JOBS.includes(job.name)) {
        usage.releaseJobMs += ran;
        usage.releaseJobs += 1;
        continue;
      }
      // A job is created once its needs finish, so this is runner pickup time.
      collectTiming(pickup, job.createdAt, job.startedAt);
      usage.qualityJobMs += ran;
      usage.qualityJobs += 1;
      if (job.conclusion === "success") {
        const list = byJob.get(job.name) ?? [];
        list.push(ran);
        byJob.set(job.name, list);
      }
    }
  }
  reliability.denominator =
    reliability.pass + reliability.fail + reliability.timedOut;
  reliability.passRate = reliability.denominator
    ? reliability.pass / reliability.denominator
    : null;
  return {
    runs: records.length,
    analyzed: usable.length,
    failedToFetch: records.filter((record) => record.error).length,
    incomplete: records.filter((record) => record.incomplete).length,
    timeToRequiredCheck: { ...stats(toCheck.samples), ...toCheck.gaps },
    runnerPickup: { ...stats(pickup.samples), ...pickup.gaps },
    reliability,
    retries,
    usage,
    jobDurations: [...byJob]
      .map(([name, values]) => ({ name, ...stats(values) }))
      .sort((a, b) => b.p50Ms - a.p50Ms || a.name.localeCompare(b.name)),
  };
}

export function aggregate({
  runs,
  evidence,
  repo,
  workflow,
  window,
  maxRuns,
  requiredJob,
  generatedAt,
}) {
  const notes = [];
  if (evidence.capped)
    notes.push(
      `Run cap reached: read the newest ${maxRuns} of ${evidence.listedTotal} listed runs; older runs in the window are missing.`,
    );
  if (evidence.aborted) notes.push(`Collection stopped: ${evidence.aborted}.`);
  if (evidence.errors.length)
    notes.push(`${evidence.errors.length} run(s) could not be read.`);
  if (evidence.incomplete)
    notes.push(`${evidence.incomplete} cohort run(s) were still in progress.`);
  if (evidence.outsideWindow)
    notes.push(
      `${evidence.outsideWindow} listed run(s) fell outside the window and were ignored.`,
    );
  const unread = runs.filter((run) => !run.jobs).length;
  const summarize = (/** @type {keyof typeof COHORTS} */ cohort) => ({
    label: COHORTS[cohort],
    ...cohortSummary(
      runs.filter((run) => run.cohort === cohort),
      requiredJob,
    ),
  });
  return {
    schema: SCHEMA,
    generatedAt,
    repository: repo,
    workflow,
    requiredJob,
    window: { from: window.from, to: window.to, days: window.days },
    limits: { maxRuns, pageSize: PAGE_SIZE },
    evidence: {
      complete:
        !evidence.capped &&
        !evidence.aborted &&
        evidence.errors.length === 0 &&
        evidence.incomplete === 0 &&
        evidence.outsideWindow === 0 &&
        unread === 0,
      notes,
      listedTotal: evidence.listedTotal,
      listed: evidence.listed,
      excludedByEvent: evidence.excludedByEvent,
      errors: evidence.errors,
    },
    cohorts: {
      pull_request: summarize("pull_request"),
      main_push: summarize("main_push"),
    },
    definitions: {
      cohorts:
        "pull_request and push-to-main runs are never combined; every metric reads attempt 1 only.",
      timeToRequiredCheck: `attempt 1 run_started_at to the successful '${requiredJob}' job's completed_at.`,
      runnerPickup: `per quality job with an assigned runner: started_at minus created_at. GitHub creates a job when its needs finish, so this is the wait for a runner. ${RELEASE_JOBS.join(" and ")} are excluded because environment approvals can hold them. Negative or missing durations are excluded and counted separately.`,
      reliability:
        "attempt 1 required-check conclusion; a cancelled attempt 1 run counts as cancelled even though its always() check fails. Denominator = pass + fail + timed out; skipped, cancelled, missing and other are reported separately. checkPassedRunFailed counts runs whose check passed but a later job (such as a release) did not.",
      retries:
        "Runs with a later attempt. A failed attempt 1 that passed on rerun is not proof of a flaky test.",
      usage: `Sum of attempt 1 job spans with an assigned runner and valid timestamps. Skipped jobs are excluded. ${RELEASE_JOBS.join(" and ")} are reported separately. Job-minutes are runner time, not billed cost.`,
      percentiles: "Nearest-rank over N samples.",
    },
    runs,
  };
}

export function formatDuration(ms) {
  if (ms === null || ms === undefined) return "—";
  const seconds = Math.round(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return minutes
    ? `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`
    : `${seconds}s`;
}

const minutes = (ms) => (ms / 60_000).toFixed(1);
const rate = (value) => (value === null ? "—" : `${(value * 100).toFixed(1)}%`);
const statRow = (label, value) =>
  `| ${label} | ${value.n} | ${formatDuration(value.p50Ms)} | ${formatDuration(value.p95Ms)} | ${formatDuration(value.maxMs)} |`;

export function renderMarkdown(report) {
  const out = [
    `# CI audit pilot: ${report.workflow}`,
    "",
    `Repository \`${report.repository}\` · window ${report.window.from} to ${report.window.to} UTC (${report.window.days} days) · required check \`${report.requiredJob}\` · generated ${report.generatedAt}`,
    "",
    report.evidence.complete
      ? "**Evidence: complete** for the listed runs in this window."
      : "**Evidence: PARTIAL.** Read the notes before using these numbers.",
    "",
    ...report.evidence.notes.map((note) => `- ${note}`),
    `- Listed ${report.evidence.listed} of ${report.evidence.listedTotal ?? "?"} runs in the window.`,
  ];
  const excluded = Object.entries(report.evidence.excludedByEvent);
  if (excluded.length)
    out.push(
      `- Not in a cohort: ${excluded.map(([event, n]) => `${event} ${n}`).join(", ")}.`,
    );
  for (const [key, cohort] of Object.entries(report.cohorts)) {
    const r = cohort.reliability;
    const u = cohort.usage;
    out.push(
      "",
      `## ${cohort.label} (\`${key}\`)`,
      "",
      `${cohort.runs} cohort runs; ${cohort.analyzed} analyzed, ${cohort.incomplete} in progress, ${cohort.failedToFetch} unreadable.`,
      "",
      "| Timing | N | p50 | p95 | Max |",
      "| --- | ---: | ---: | ---: | ---: |",
      statRow("Time to successful required check", cohort.timeToRequiredCheck),
      statRow("Runner pickup per job", cohort.runnerPickup),
      "",
      `Timing gaps (missing / invalid): successful check ${cohort.timeToRequiredCheck.missing} / ${cohort.timeToRequiredCheck.invalid}, runner pickup ${cohort.runnerPickup.missing} / ${cohort.runnerPickup.invalid}.`,
      "",
      `Reliability: **${rate(r.passRate)}** pass (${r.pass} pass, ${r.fail} fail, ${r.timedOut} timed out; N=${r.denominator}). Reported separately: ${r.skipped} skipped, ${r.cancelled} cancelled, ${r.missing} missing, ${r.other} other. ${r.checkPassedRunFailed} run(s) passed the check but did not succeed overall.`,
      "",
      `Reruns: ${cohort.retries.rerun} run(s) had a later attempt; ${cohort.retries.attempt1FailedLaterPassed} failed on attempt 1 and later passed (not proof of a flake).`,
      "",
      `Usage: ${minutes(u.qualityJobMs)} quality job-minutes over ${u.qualityJobs} jobs; ${minutes(u.releaseJobMs)} release job-minutes over ${u.releaseJobs} jobs excluded; ${u.invalidSpans} invalid spans, ${u.unassignedJobs} jobs without a runner. Runner time, not cost.`,
    );
    if (cohort.jobDurations.length)
      out.push(
        "",
        "| Slowest successful jobs | N | p50 | p95 | Max |",
        "| --- | ---: | ---: | ---: | ---: |",
        ...cohort.jobDurations
          .slice(0, 5)
          .map((job) => statRow(job.name.replaceAll("|", "\\|"), job)),
      );
  }
  out.push(
    "",
    "## Definitions",
    "",
    ...Object.entries(report.definitions).map(
      ([key, text]) => `- **${key}**: ${text}`,
    ),
    "",
  );
  return out.join("\n");
}
