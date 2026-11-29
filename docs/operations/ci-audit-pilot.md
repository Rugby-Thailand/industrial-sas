# CI audit pilot (read-only)

The first slice of the audit playbook measures `Planner quality`
(`quality.yml`) from GitHub Actions metadata over a fixed, closed UTC window.
It reads run, attempt and job metadata through `gh api` (GET only). It never
reads logs or artifacts, never touches production, deployments, reruns,
issues or branches, and is not part of the quality or release DAG.

## Run it

Locally, with your own `gh` login:

```sh
node scripts/ci/ci-audit.mjs --repo=Rugby-Thailand/industrial-sas \
  --from=2026-11-15 --to=2026-11-28
```

In GitHub: **Actions → CI audit pilot → Run workflow** with `from`, `to` and
an optional `max_runs`. The job uses the read-only `GITHUB_TOKEN`
(`actions: read`, `contents: read`). It writes the Markdown to the job summary
and uploads `ci-audit-report-<run>-<attempt>` (JSON and Markdown, 30 days).
The manual trigger becomes available after the workflow reaches `main`.
A same-repository pull request that changes the pilot's workflow or scripts
runs it against the committed window (2026-11-15 to 2026-11-28). Fork pull
requests are skipped.

Options: `--workflow=quality.yml`, `--required-job=check`,
`--max-runs=300` (at most 400), `--out=test-results/ci-audit`. Collection makes
at most 900 API requests, including retries. Use a fresh local output directory
for each run. The window must
be at most 31 days and end before today (UTC), so repeating it reads the same
runs within those dates. Exit code 0 means a report was written. Exit code 1
means the listing failed or `--require-complete=true` could not verify complete
evidence with successful check timings for both cohorts. The PR smoke uses that
flag and publishes its diagnostics on failure. Exit code 2 means invalid arguments.

## What the report means

- **Cohorts.** Pull request runs and push-to-main runs are reported
  separately and never combined. Every metric reads attempt 1 through
  `/actions/runs/{id}/attempts/1` and its `/jobs`. Other events, such as
  dispatches, are counted as excluded.
- **Time to successful required check.** Attempt 1 `run_started_at` to the
  successful `check` job's `completed_at`. The report shows p50, p95, max and N
  (nearest rank).
- **Runner pickup per job.** Each quality job's `started_at − created_at`.
  GitHub creates a job when its `needs` finish, so this measures the wait for
  a runner. Release jobs are excluded because environment approvals can hold
  them. Missing or negative deltas are counted separately. (A run-level
  `run_started_at − created_at` is always zero on attempt 1, so it is not
  reported.)
- **Reliability.** Based on the attempt 1 `check` conclusion. The
  denominator is pass + fail + timed out. Skipped, cancelled, missing and
  other results are listed separately. A cancelled attempt 1 run, such as a
  superseded PR run, counts as cancelled even though its `always()` check
  fails. Runs that later succeeded on rerun are counted, but this does not
  prove a test is flaky.
- **Usage.** Sum of attempt 1 non-skipped job spans with a runner and valid
  timestamps. Staging and production release jobs are reported separately.
  Job-minutes measure runner time, not billed cost.
- **Evidence.** The report is marked complete only when nothing was capped,
  rate limited, unreadable or still running. Otherwise it is marked
  **PARTIAL**, with notes. API errors are redacted and shortened. The JSON
  contains only run ids, timestamps, conclusions and job names.

## Staged handoff

1. **Now: manual pilot.** Run it by hand for one or two windows. Compare the
   results with the Actions UI, then record accepted baselines here or in
   `ci-cd-audit-*.md`.
2. **Next areas.** Use the same collection contract to add each new area in
   its own reviewed change: browser and coverage workflows
   (`workspace-matrix.yml`), security and backup cadence, then release
   timing. Keep each area read-only and give it focused tests.
3. **Cadence later.** Add a schedule only after the manual baselines are
   stable and someone owns the output. The current policy test rejects any
   schedule on this workflow, so adding one requires a reviewed policy change.
   Automated repair, alerts and production access are out of scope.
