# CI/CD, merging and deployment

## CI/CD

`Planner quality` runs once per pull request update and on pushes to `main`.
Use its manual GitHub Actions trigger to check a branch before opening a PR or
to force a full run on `main`.
Two validation lanes preserve independent failure reporting: static runs
lint, the architecture scorecard and the unused-code report; contracts runs
workflow lint and pins, formatting, the Bun typecheck, the Convex deployment
compiler, the production dependency audit, test discovery and codegen freshness.
They run alongside five Vitest shards and the production-mode browser smoke.
The full barcode and camera suite runs in the scheduled or manual
`Workspace matrix` workflow. The shared setup action installs the pinned
Bun from its checksum-verified release archive (no third-party action) right
after the frozen install, so `pnpm typecheck`, the Bun-run production build and
the Bun-served browser smoke all use it. Every Vitest project remains included.
The `check` job passes only when all jobs pass; use it as the required merge
check. Superseded PR runs are cancelled, while production-branch checks finish.

On pushes to `main`, a read-only `preflight` job checks whether the exact git
tree pushed to `main` already passed `Planner quality` (`check`) on the merged
pull request (with the PR branch up to date with `main`). When verified,
`Planner quality` skips re-running the duplicate validation, Vitest and browser
jobs and moves straight through `check` to `deploy`. Any mismatch, direct push,
manual dispatch or API error falls back to running the full CI suite on `main`.

The shared setup action installs the frozen lockfile and caches the pnpm store.
The build also caches `.next/cache`, scoped by runner platform, lockfile and
Node version, with a fresh entry per commit. Action versions are pinned by SHA
and maintained by Dependabot.

Native Vercel Git builds are off (`vercel.json`). On pushes to `main`,
`Planner quality` verifies that the commit's exact tree passed CI (either by
reusing the merged PR's passing `check` or by running the full suite) and then
its `deploy` job builds that commit on Vercel and promotes it. The Vercel build
command runs `convex deploy` first, using the production Convex key stored in
the Vercel project.

## Merging changes

A maintainer can merge their own pull request after the required `check`, both
CodeQL analyses and native `CodeQL` result pass. Human reviews are optional;
`CODEOWNERS` routes review requests and identifies maintainers. Main still
requires pull requests, current automated checks and resolved conversations,
and blocks force pushes and deletion. There is no second-person approval wait.

## Deployment

When a pull request merges to `main`, `Planner quality` verifies its checks
(reusing the merged PR's passing `check` for the identical tree or running the
full suite otherwise) and then the `deploy` job (GitHub environment
`production-release`, secret `VERCEL_TOKEN`) deploys Convex and Next.js
together through one Vercel production build, then promotes it. Job ticket
photos live in [Cloudflare R2](file-storage-operations.md). Never commit
credentials or set developer `CONVEX_DEPLOYMENT` or admin keys in Vercel.

Pages render in Singapore (`sin1`), near the people who open them. Home and the
two API routes that ask Convex or Clerk before they answer stay in the United
States (`iad1`), next to both. `vercel.json` lists them by file, and
[a test](../../tests/integration/vercel-regions.integration.test.ts) fails when
a page or a route that asks Convex on the server is missing there. To see where
one ran, read its `x-vercel-id` header: the last region in it. To go back,
remove `regions` and `functions` from `vercel.json`.

## Telemetry

Telemetry is opt-in. `NEXT_PUBLIC_OBSERVABILITY_SINK` accepts `none`, `console`
or the gated `sentry` sink. Speed Insights uses the same route allowlist and a
same-origin relay that removes DOM attribution, identifiers and URL queries.
Sentry account credentials and alerting remain unconfigured; its local transport
test does not prove production delivery.
