#!/usr/bin/env node
// Preflight for pushes to `main`: reuse the already-passing `Planner quality`
// PR run only when the pushed commit has the exact git tree that a green
// `pull_request` run of `.github/workflows/quality.yml` (with a passing
// `check` job) already verified for the merged PR.
//
// Fails safe to `reusable=false` (run full CI) on any mismatch or GitHub API
// lookup failure, so transient API issues never block deploys or weaken checks.
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SHA_RE = /^[0-9a-f]{40}$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const WORKFLOW_FILE = "quality.yml";
const WORKFLOW_PATH = `.github/workflows/${WORKFLOW_FILE}`;
const MAX_JOB_PAGES = 5;
const REQUEST_TIMEOUT_MS = 15_000;

const isSha = (value) => typeof value === "string" && SHA_RE.test(value);

/**
 * Verify that the completed jobs of a `pull_request` run of `quality.yml`
 * prove a complete green `check` gate with no failed/cancelled jobs.
 */
export function verifyPrRunJobs(jobs, totalCount = jobs?.length) {
  if (!Array.isArray(jobs) || jobs.length === 0)
    return "workflow run reported no jobs";
  if (typeof totalCount === "number" && jobs.length < totalCount)
    return `workflow run jobs truncated (${jobs.length}/${totalCount})`;
  const checkJobs = jobs.filter((job) => job?.name === "check");
  if (checkJobs.length !== 1)
    return `expected one check job, found ${checkJobs.length}`;
  if (
    checkJobs[0].status !== "completed" ||
    checkJobs[0].conclusion !== "success"
  )
    return `check job did not succeed (${checkJobs[0].status}/${checkJobs[0].conclusion ?? "none"})`;
  let succeededOthers = 0;
  for (const job of jobs) {
    if (job?.status !== "completed")
      return `job ${job?.name ?? "unknown"} is not completed (${job?.status ?? "missing"})`;
    if (job.conclusion === "success") {
      if (job.name !== "check") succeededOthers += 1;
      continue;
    }
    if (job.conclusion !== "skipped")
      return `job ${job.name ?? "unknown"} ended with ${job.conclusion ?? "none"}`;
  }
  // A PR run executes validate (2 lanes), test shards, browser smoke, and
  // dependency review before `check`; require at least 4 succeeded non-check jobs.
  if (succeededOthers < 4)
    return `expected at least 4 succeeded quality jobs alongside check, found ${succeededOthers}`;
  return null;
}

/**
 * Pure verification algorithm; `fetchJson(path)` performs authenticated GitHub
 * REST API reads relative to `GITHUB_API_URL`.
 */
export async function findReusablePrRun({
  eventName,
  ref,
  repository,
  sha,
  fetchJson,
}) {
  if (eventName !== "push")
    return {
      reusable: false,
      reason: `event ${eventName || "missing"} is not push`,
    };
  if (ref !== "refs/heads/main")
    return {
      reusable: false,
      reason: `ref ${ref || "missing"} is not refs/heads/main`,
    };
  if (typeof repository !== "string" || !REPO_RE.test(repository))
    return { reusable: false, reason: "invalid repository" };
  if (!isSha(sha)) return { reusable: false, reason: "invalid commit SHA" };

  const pushedCommit = await fetchJson(
    `/repos/${repository}/git/commits/${sha}`,
  );
  const pushedTree = pushedCommit?.tree?.sha;
  if (!isSha(pushedTree))
    return { reusable: false, reason: "pushed commit tree SHA unavailable" };

  const pulls = await fetchJson(
    `/repos/${repository}/commits/${sha}/pulls?per_page=10`,
  );
  if (!Array.isArray(pulls))
    return { reusable: false, reason: "unexpected pulls response" };

  const mergedPrs = pulls.filter(
    (pr) =>
      pr?.state === "closed" &&
      Boolean(pr?.merged_at) &&
      pr?.merge_commit_sha === sha &&
      pr?.base?.ref === "main" &&
      isSha(pr?.head?.sha) &&
      isSha(pr?.base?.sha),
  );
  if (mergedPrs.length === 0)
    return {
      reusable: false,
      reason: "no merged pull request found for pushed commit",
    };
  if (mergedPrs.length > 1)
    return {
      reusable: false,
      reason: "multiple merged pull requests matched pushed commit",
    };
  const pr = mergedPrs[0];

  const headCommit = await fetchJson(
    `/repos/${repository}/git/commits/${pr.head.sha}`,
  );
  const headTree = headCommit?.tree?.sha;
  if (headTree !== pushedTree)
    return {
      reusable: false,
      reason: `PR #${pr.number} head tree differs from pushed commit tree`,
    };

  // Ensure `pr.base.sha` is an ancestor of `pr.head.sha` (`behind_by === 0`).
  // Because `main` blocks force-pushes, any pull_request run on `pr.head.sha`
  // merged against `main` at or before `pr.base.sha` produced `headTree`.
  const comparison = await fetchJson(
    `/repos/${repository}/compare/${pr.base.sha}...${pr.head.sha}`,
  );
  if (
    comparison?.behind_by !== 0 ||
    !["ahead", "identical"].includes(comparison?.status)
  )
    return {
      reusable: false,
      reason: `PR #${pr.number} head was not up to date with base ${pr.base.sha.slice(0, 7)}`,
    };

  const runsPayload = await fetchJson(
    `/repos/${repository}/actions/workflows/${WORKFLOW_FILE}/runs?head_sha=${pr.head.sha}&event=pull_request&per_page=20`,
  );
  const runs = Array.isArray(runsPayload?.workflow_runs)
    ? runsPayload.workflow_runs
    : [];
  const candidates = runs
    .filter(
      (run) =>
        run?.path === WORKFLOW_PATH &&
        run?.event === "pull_request" &&
        run?.head_sha === pr.head.sha &&
        typeof run?.id === "number",
    )
    .sort((a, b) => b.id - a.id);

  const latest = candidates[0];
  if (!latest)
    return {
      reusable: false,
      reason: `no pull_request quality run found for PR #${pr.number} (${pr.head.sha.slice(0, 7)})`,
    };
  if (latest.status !== "completed" || latest.conclusion !== "success")
    return {
      reusable: false,
      reason: `latest pull_request quality run ${latest.id} for PR #${pr.number} is ${latest.status ?? "unknown"}/${latest.conclusion ?? "none"}`,
    };
  if (
    latest.head_commit?.tree_id !== undefined &&
    latest.head_commit.tree_id !== pushedTree
  )
    return {
      reusable: false,
      reason: `workflow run ${latest.id} tree_id differs from pushed commit tree`,
    };

  const jobs = [];
  let totalCount = null;
  for (let page = 1; page <= MAX_JOB_PAGES; page += 1) {
    const jobsPayload = await fetchJson(
      `/repos/${repository}/actions/runs/${latest.id}/jobs?per_page=100&page=${page}`,
    );
    const batch = Array.isArray(jobsPayload?.jobs) ? jobsPayload.jobs : [];
    if (typeof jobsPayload?.total_count === "number")
      totalCount = jobsPayload.total_count;
    jobs.push(...batch);
    if (
      batch.length < 100 ||
      (totalCount !== null && jobs.length >= totalCount)
    )
      break;
  }

  const jobProblem = verifyPrRunJobs(jobs, totalCount ?? jobs.length);
  if (jobProblem)
    return {
      reusable: false,
      reason: `workflow run ${latest.id} for PR #${pr.number}: ${jobProblem}`,
    };

  return {
    reusable: true,
    prNumber: pr.number,
    runId: latest.id,
    headSha: pr.head.sha,
    treeSha: pushedTree,
    reason: `reused green PR #${pr.number} quality run ${latest.id} for exact tree ${pushedTree.slice(0, 12)}`,
  };
}

function createGitHubFetcher({ apiUrl, token }) {
  const base = apiUrl.replace(/\/+$/, "");
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "industrial-sas-ci",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  return async function fetchJson(path) {
    const url = `${base}${path}`;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const response = await fetch(url, {
          headers,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (response.ok) return await response.json();
        const retryable = [502, 503, 504].includes(response.status);
        if (retryable && attempt < 2) {
          await new Promise((resolveDelay) => setTimeout(resolveDelay, 1000));
          continue;
        }
        throw new Error(`GitHub API ${response.status} for ${path}`);
      } catch (error) {
        if (
          attempt < 2 &&
          !(error instanceof Error && error.message.startsWith("GitHub API "))
        ) {
          await new Promise((resolveDelay) => setTimeout(resolveDelay, 1000));
          continue;
        }
        throw error;
      }
    }
    throw new Error(`GitHub API request exhausted for ${path}`);
  };
}

async function main() {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) {
    console.error("GITHUB_OUTPUT is required.");
    process.exit(1);
  }

  const fetchJson = createGitHubFetcher({
    apiUrl: process.env.GITHUB_API_URL || "https://api.github.com",
    token: process.env.GITHUB_TOKEN || "",
  });

  let result;
  try {
    result = await findReusablePrRun({
      eventName: process.env.GITHUB_EVENT_NAME,
      ref: process.env.GITHUB_REF,
      repository: process.env.GITHUB_REPOSITORY,
      sha: process.env.GITHUB_SHA,
      fetchJson,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(
      `::warning::Could not verify reusable PR check (${message}); running full CI.`,
    );
    result = {
      reusable: false,
      reason: `API lookup failed: ${message}`,
    };
  }

  appendFileSync(
    outputPath,
    `reusable=${result.reusable ? "true" : "false"}\n`,
  );
  if (result.reusable) {
    console.log(`Skipping repeat CI on main: ${result.reason}.`);
  } else {
    console.log(`Running full CI on main: ${result.reason}.`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    const heading = result.reusable
      ? `Reused PR #${result.prNumber} quality run \`${result.runId}\` (tree \`${result.treeSha.slice(0, 12)}\`).`
      : `Running full CI on \`main\`: ${result.reason}.`;
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${heading}\n`);
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
) {
  await main();
}
