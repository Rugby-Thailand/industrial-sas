# Tech radar

A weekly loop that looks for newer or better practices in the tech this app uses,
tests whether each one actually improves the product, and keeps a record of every
result. The record is [`ledger.json`](./ledger.json). [`LEDGER.md`](./LEDGER.md) is
generated from it for reading on GitHub. Install the repository dependencies
before running these commands so they can use the local Prettier.

```sh
node scripts/tech-radar/ledger.mjs sync-stack   # refresh stack versions and format both ledger files
node scripts/tech-radar/ledger.mjs render       # rewrite LEDGER.md from ledger.json
node scripts/tech-radar/ledger.mjs check        # check ledger.json validity and format, and LEDGER.md freshness
```

`sync-stack` reads `dependencies` and `devDependencies` in `package.json`, pnpm
from `packageManager`, Node.js from `.nvmrc` or `engines.node`, and Bun from
`bun` or `engines.bun`. If a tracked package is removed, update the stack list
in both `scripts/tech-radar/ledger.mjs` and `ledger.json`. After editing the JSON
by hand, run `pnpm exec prettier --write docs/tech-radar/ledger.json` before
rendering and checking.

## Setup

From a local clone, create the dedicated, detached home checkout:

```sh
git fetch origin
git worktree add --detach /Users/macbook/Development/industrial-sas-radar-home origin/main
```

Register `/Users/macbook/Development/industrial-sas-radar-home` as a T3 project
and schedule [the weekly research prompt](./prompts/weekly-research.md) in that
project every Monday at 09:00 Asia/Bangkok. The run must never touch the owner's
working checkouts.

## Phases

| Phase | Scope                                                                      | State      |
| ----- | -------------------------------------------------------------------------- | ---------- |
| 1     | Weekly research by two models; new ideas recorded as `idea` rows           | **Active** |
| 2     | Before/after tests on throwaway branches; results recorded, no code merged | Not yet    |
| 3     | Plan, build, audit loop, merge and 3-day watch for ideas that pass         | Not yet    |

A phase starts only after the previous one has run cleanly for about two weeks and
the owner agrees.

## Roles

| Role              | Model           | T3 provider                      |
| ----------------- | --------------- | -------------------------------- |
| Orchestrator      | Claude Opus 5.5 | `claude_second` ("Personal", PE) |
| Research (A)      | Claude Opus 5.5 | `claude_second`                  |
| Research (B)      | GPT-6.2 Sol     | `codex` ("Codex", CO)            |
| Audit             | Claude Opus 5.5 | `claude_second`, fresh session   |
| Fix and implement | GPT-6.2 Sol     | `codex`, fresh session           |

Both researchers search the internet independently with the same brief, so the
ledger records which model found each idea.

## Sources

Prefer, in order: official release notes and changelogs, official docs and
migration guides, the project's own GitHub releases or RFCs, and talks or posts by
the maintainers. A third-party post counts only when it publishes a reproducible
measurement. Every idea links to a verified HTTPS source.

Tech covered: Next.js, React, Convex, Clerk, Tailwind CSS, TypeScript, Vitest,
Playwright, Sentry, Vercel Speed Insights, UploadThing, pnpm, Bun
and Node.js.

## Statuses

| Status      | Meaning                                                              |
| ----------- | -------------------------------------------------------------------- |
| `idea`      | Found and checked against the code base, not tested yet              |
| `testing`   | A before/after test is running and has a test record                 |
| `improved`  | Passed the improvement rule below; ready for a plan                  |
| `no-gain`   | Tested; no meaningful change                                         |
| `worse`     | Tested; made a measured number worse                                 |
| `shipped`   | Merged to `main`; links its PR                                       |
| `reverted`  | Shipped, then undone; links the revert                               |
| `needs-you` | Needs the owner: major upgrade, auth, payments, schema, or no metric |
| `rejected`  | Does not apply to this app; the note says why                        |

An idea is already in the ledger when the tech and underlying idea match, based
on the same source or clearly the same change, regardless of status. Test a
given idea at most once per version. A `no-gain` or `worse` idea may be re-tested
after the tech's version changes. Record that on its existing entry.

## Improvement rule (phase 2 onwards)

Baseline on `origin/main`, candidate on a throwaway branch, same machine and same
harness.

| Kind of change | Measured with                                                         | Counts as better when                             |
| -------------- | --------------------------------------------------------------------- | ------------------------------------------------- |
| Screen speed   | `scripts/performance/measure.mjs`, 20 samples after 2 warm-ups        | Median ≥10% faster and 95th percentile not slower |
| Download size  | First-load JavaScript per route from the production build             | ≥5 KB or ≥5% smaller                              |
| Database work  | Read-budget integration tests (for example `catalogue-search-budget`) | Fewer reads with identical results                |
| CI or build    | 5 runs each way                                                       | ≥10% faster                                       |
| No number      | Reliability, security, developer experience                           | Never automatic: `needs-you`                      |

Every other measured number must stay within 3%, and `pnpm check`,
`pnpm check:navigation` and the browser suites must pass. Phase 3 re-measures on
the final PR commit before merging.

## Merge rules

- **Phase 1 research PRs** change only `docs/tech-radar/**`. Merge only Monday
  through Thursday, 09:00–16:00 Asia/Bangkok, with zero major findings and
  success on the current PR head for all four required checks: `check`,
  `Analyze (javascript-typescript)`, `Analyze (actions)`, and `CodeQL`.
  A prior PR can merge when its ledger files still match the recorded audited
  hashes and the same checks and window allow it. Use the
  [PR update procedure](./prompts/weekly-research.md#bring-a-pr-up-to-date)
  when a research branch falls behind `main`. Watch at most once per PR and
  recheck on each wake. Pass the PR number, `method: "merge"` and
  `expectedHeadSha` to `pull_request_merge`. Every push to `main` runs a
  production release.
- **Phase 3 change PRs** (not active yet) merge only Monday to Thursday,
  09:00–16:00 Thai time, at most one a week, after a clean audit and passing
  re-measurement. Major upgrades, auth, payments, schema migrations and
  `needs-you` items stop at an open PR for the owner.
- Run up to three rounds of audit followed by fixes. Give the third round's
  fixes one final audit. If a major finding remains, leave the PR open and
  unmerged and report it to the owner.
