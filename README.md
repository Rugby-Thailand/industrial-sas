# โยงกิจ · Yongkit

โยงกิจ (Yongkit, pronounced “โยง-กิด”) is industrial management software that
brings warehouse operations and HR into one workspace. It covers building,
floor, and storage-location planning,
finished goods, batches, packing, pallet placement, stacking, moves, and job-ticket
scanning, alongside employee attendance and leave. Includes Clerk organizations,
warehouse authorization, Thai/English UI, QR addresses, and shared 2D/3D storage
scenes.

Application source: `codex/storage-planner-release-2026-09-09` at `a29e299`.
Historical documents and generated review artifacts are excluded. Tests remain
part of the application. This app does not include the former ERP modules or
full inventory transaction ledger.

## Development and checks

Use Node.js 24 and pnpm 10.33.2. In the main checkout, install with
`pnpm install --frozen-lockfile` and configure `.env.local` from `.env.example`.
The main checkout uses its existing local Convex deployment on port 3320 and
Next.js on port 3100 by default. Set `ALLOW_LOCAL_TEST_SEED=true` in both the
main checkout's app environment and its local Convex deployment before seeding.

From a linked Git worktree:

1. Run `pnpm worktree:setup` to link the main checkout's env files and install
   dependencies and pinned Bun. Setup saves the worktree's ports in
   `.worktree.json` and reuses them on subsequent runs.
2. Run `pnpm dev` and wait for `[dev] Ready: http://localhost:<port>`. Convex
   keeps its data in this checkout's `.convex/worktree/`, including across
   restarts. The worktree runner enables local test seeding automatically.
3. In another terminal in the same worktree, run `pnpm dev:seed`, then
   `pnpm dev:login` to open the signed-in app for the shared Clerk test user.

Use Ctrl+C in the worktree's dev terminal to stop its stack. To build and serve
a production capture locally, run `scripts/ui-loop/serve-loop.sh` and use the
printed `UI_LOOP_BASE_URL` with `node scripts/ui-loop/capture.mjs`. Stop the
capture server with `scripts/ui-loop/serve-loop.sh --stop`.

`ALLOW_LOCAL_TEST_SEED=true pnpm dev:seed --storage-ui` adds the local UI B
review profile without replacing existing records. `UI-B-DEMO` has four floors,
34 locations, 15 grouped positions, reserved areas, and 10 pallets (stored,
reserved, and unmeasured). Floor 3 is empty; floor 4 has a smaller footprint.
`UI-B-NO-FLOORS` and `UI-B-ARCHIVED` cover empty and read-only buildings.
`UI-B-REFERENCE` adds a 12.26 × 29.93 m floor with 15 locations and 24 stored
pallets for comparison with the canvas reference; its ID is
`storageUiProfile.referenceBuildingId`.
The profile is repeatable and requires the enabled loopback Convex backend.
Building IDs are written to `output/local-test-data.json` under
`storageUiProfile`. After `pnpm dev:login`, open the building from the catalogue
or `/th/master-data/storage-layouts/<buildingId>`.

Run `pnpm check`, `pnpm build`, and `pnpm audit:prod` before releasing.
`pnpm format:check` checks formatting. Physical camera scanning still requires
a device check.

The [module map](docs/architecture/module-map.md) shows where a change belongs,
the allowed import direction between domain rules, Convex handlers and the
frontend, the command/idempotency policies, and the supported HR sizes.

Put new throwaway previews, raw captures, recordings, and generated review
reports under the ignored `output/` directory. Keep maintained source,
selected design evidence, and concise decisions in the repository. When
retiring a preview, update its documentation links and remove only its own
tests; preserve coverage for shared or maintained tools. See the
[cleanup audit](docs/reviews/repository-cleanup-2026-11-03.md) for the first pass.

`pnpm typecheck` generates Next route types and then runs Bun's standalone
TypeScript checker (`bun --check`, TypeScript 7.0.2 semantics) with the exact
Bun in `.bun-version` (1.4.3). It runs the binary directly from the ignored
`.cache/bun-checker/` in the main Git checkout. Linked worktrees share that
cache and fall back to their own checkout if Git cannot resolve the main
checkout. On first use, `scripts/ci/install-bun-checker.mjs` installs Bun from
the checksum-verified official release archive. `pnpm dev` and `pnpm dev:web`
resolve the same cached pin automatically. `pnpm build` and `pnpm start` need
Bun first on `PATH`. The installer prints that entry, and CI runs the same
installer. Bare `bun check` runs the aggregate `check` script.
`pnpm typecheck:ts6` generates the same Next route
types and runs TypeScript 6.0.3 with `tsc --noEmit`. Both checkers are required
in the CI contracts lane. TypeScript 6 remains installed for the editor,
typescript-eslint and ordinary local builds. Anonymous CI smoke delegates
type validation to the required contracts lane through the guarded
`CI_EXTERNAL_TYPECHECK` contract; the aggregate gate waits for both checkers.
Production builds use that contract only after the aggregate quality gate
passes. The navigation harness keeps its own build typecheck.
`node scripts/benchmark-typecheck.mjs` compares the two checkers serially.

Next.js runs on Bun: `pnpm dev` runs its Next half directly with the cached
pin (Convex stays on Node); `pnpm dev:web`, `pnpm build` and `pnpm start` use
`bun run --bun --no-env-file next …`. The commands also set
`BUN_OPTIONS=--no-env-file` so Bun does not preload `.env` files before Next
selects them, including in Next's child processes. `pnpm dev:web:node`,
`pnpm build:node` and `pnpm start:node` are the Node fallbacks. Installation,
Vitest, the Playwright
runner, Convex and the release tooling stay on Node and pnpm. Hosted Vercel
Functions use `bunVersion: "1.4.x"`, and `GET /api/runtime` reports the serving
runtime. See [Bun runtime](docs/operations/bun-runtime.md) for exceptions,
setup, rollback and deferred work.

AI Search uses the Elysia `POST /api/ai/search` route inside Next.js, with an
Eden client and validated request/response contracts in `src/lib/ai`.
The browser obtains cached Clerk session/Convex tokens for its active organization.
Clerk middleware authenticates the session bearer token; the route verifies the
Convex JWT's signature, time validity, audience, issuer, origin, user and
organization before forwarding it. Cookie-only clients retain the existing
server-token path. Convex owns tenant authorization, durable quotas, grounding
and OpenRouter credentials. `Server-Timing` reports route authentication and
Convex-call durations; it excludes Clerk proxy time. The SDK caches signing keys;
optional `CLERK_JWT_KEY` accepts the Clerk PEM public key to avoid the initial
JWKS request. Maintain that configuration when Clerk rotates its signing key.
Eden date parsing is disabled so calendar dates remain strings. Elysia 1.4's
TypeBox and `exact-mirror` 0.2 peers are explicitly pinned together.

Run `node scripts/ai-search-http-benchmark.mjs` to measure warm, in-process
Elysia handling with synthetic auth/action results. This excludes Next.js
hosting, network calls, real authentication and model latency; it does not
compare against the former direct Convex path.

Paste `scripts/ai-search-auth-benchmark.mjs` into the browser console of a
signed-in local app to compare server token generation with browser token reuse.
It uses real Clerk and normal Convex authorization/quota preflight, with a
whitespace query that avoids OpenRouter. Results include one excluded warmup
per path and five samples per path. The
[Clerk authentication measurements](docs/reviews/ai-search-clerk-performance-2026-10-11.md)
record the local result and its limits.

## Production

### CI/CD

`Planner quality` runs once per pull request update and on pushes to `main`.
Use its manual GitHub Actions trigger to check a branch before opening a PR.
Three validation lanes preserve independent failure reporting: static runs
lint and navigation; contracts runs formatting, the Bun typecheck, workflow,
dependency, release compatibility and discovery checks, codegen, and an advisory
workspace impact report; types runs the TypeScript 6 app and Convex gates and
the Convex deployment compiler. See [validation lanes](docs/operations/ci-validation-lanes.md).
They run alongside six Vitest shards and eight browser jobs: the production-mode
smoke, four navigation legs and three workspace shards. The shared setup action installs the pinned
Bun from its checksum-verified release archive (no third-party action) right
after the frozen install, so `pnpm typecheck`, the Bun-run production build and
the Bun-served browser smoke all use it. Every Vitest project remains included. The
`check` job passes only when all jobs pass; use it as the required merge check.
Superseded PR runs are cancelled, while production-branch checks finish.

The shared setup action installs the frozen lockfile and caches the pnpm store.
The build also caches `.next/cache`, scoped by runner platform, lockfile and
Node version, with a fresh entry per commit. Action versions are pinned by SHA
and maintained by Dependabot.

Native Vercel Git builds are disabled for both previews and `main`
(`vercel.json`: `git.deploymentEnabled=false`, no ignored-build-step shortcut,
`bunVersion: "1.4.x"`; the release refuses a missing or different value).
A secret-bearing build couples a Convex backend push to the frontend build, so
it must wait for trusted CI. Pull requests run credential-free local browser
checks instead of native previews. The disabled Git trigger takes effect only
when this configuration reaches `main` as part of the coordinated cutover in the
[release runbook](docs/operations/release-runbook.md).

### Merging changes

A maintainer can merge their own pull request after the required `check`, both
CodeQL analyses and native `CodeQL` result pass. Human reviews are optional;
`CODEOWNERS` routes review requests and identifies maintainers. Main still
requires pull requests, current automated checks and resolved conversations,
and blocks force pushes and deletion. There is no second-person approval wait.

### Automatic production release

Production releases automatically, with no manual approval, after `Planner
quality` passes on the exact `main` commit. The gated release jobs then:

1. deploy that commit to the isolated staging project/backend and run its
   authenticated browser checks with per-run synthetic identities;
2. take the shared `industrial-sas-production-release` lock (also used by the
   daily `Production backup` workflow), reject a stale `main` SHA, an
   in-flight or unreconciled production build, and refuse without a fresh,
   completed native Convex snapshot that includes storage and expires at least
   24 hours later;
3. build the exact commit with the pinned Vercel CLI (`tools/release`) as a
   production-target deployment without domain assignment. The build command
   validates its environment before `convex deploy` pushes the backend;
4. check that deployment on the candidate host, promote the same deployment ID,
   and verify the live domain.

Re-run a release with a `workflow_dispatch` of `Planner quality` on `main`: it
runs fresh CI for the current `main` commit before any release step and cannot
release another SHA. Dispatching on any other branch runs CI only. A passing
staging check is verification, not a production release. Never run
`vercel --prod`, `vercel deploy`, a dashboard **Redeploy** or a deploy hook for
production: they bypass the lock and can push Convex code outside CI.

Recovery is not symmetric. `vercel rollback` restores a previously serving
frontend artifact only, and only when it is compatible with the current
backend. It does not revert Convex functions, schema or data. A backend defect
gets a reviewed forward fix through the same pipeline. Data restore from a
snapshot is a separate, deliberate operator decision. The runbook's failure
table maps each release outcome to its action.

### Deployment configuration

Vercel project: `rugbykritsakorn-9882s-projects/industrial-sas`.
Convex project: `trustera/industrial-sas`; production deployment:
`greedy-cardinal-537`. Staging uses the separate `industrial-sas-staging`
project and `preview/ci-staging` backend. Reviewed public identifiers are in
`scripts/release/targets.json` and
[platform evidence](docs/operations/ci-cd-platform-evidence.md).

The committed build command runs `scripts/release/assert-deploy-env.mjs`
before and inside `convex deploy`. A build that lacks the release SHA/run, runs
in the wrong project or target, or has a mismatched Convex, Clerk or app URL
fails before the backend push. Only variable names are printed. The
[release runbook](docs/operations/release-runbook.md) lists every frontend
and backend variable and where it belongs, including the backend-only
`OPENROUTER_API_KEY` and the external UploadThing file store. Never set the
developer `CONVEX_DEPLOYMENT`, an admin key or a backup key in Vercel, and
never commit credentials.

After each release, the live checks are read-only. Do not seed or edit
production business records for verification.

Production data repairs (`scripts/*-production.mjs`) are separate operator
actions and never part of a release. They read only `CONVEX_ADMIN_KEY` from a
private `--env-file`, refuse if the deploy-key slot is present, default to
read-only preflight, and never retry a mutation. See the runbook's operator
section before running one.

Telemetry is opt-in. `NEXT_PUBLIC_OBSERVABILITY_SINK` accepts `none`, `console`
or the gated `sentry` sink. Speed Insights uses the same route allowlist and a
same-origin relay that removes DOM attribution, identifiers and URL queries.
Sentry account credentials and alerting remain unconfigured; its local transport
test does not prove production delivery. See the [release runbook](docs/operations/release-runbook.md)
for activation and privacy controls, and the [performance harness](scripts/performance/README.md)
for reproducible lab comparisons.

### Local pagination fixtures and summary migration

`pnpm dev:seed --pagination` adds an optional idempotent pagination profile to
our local demo warehouse: 121 products, 121 buildings, 363 locations, 360 storage
units, and 121 draft batches on `PAGINATION-0000`. The last records include Thai
names, searchable codes and a lot containing `NEEDLE`; repeated timestamps
exercise equal sort values. Each internal seed call processes at most 25 fixture
records. The existing local deployment, loopback URL and `ALLOW_LOCAL_TEST_SEED`
guards still apply. The default `pnpm dev:seed` retains its original sample data.
Both profiles invalidate and rebuild product summaries after raw seed writes.

For an existing deployment, an operator can resume the internal migration with
`pnpm exec convex run staging/summaryBackfill:run '{"warehouseId":"<id>"}'`
until `ready` is true. The authenticated application also exposes bounded
summary preparation to storage-layout managers. A missing projection is shown
as unavailable while preparation runs, never as a zero warehouse total.
Backfill and normal mutations reconcile an idempotent per-unit ledger, so
retries and concurrent edits do not double-count quantities.

Catalogue pages contain 20, 50 or 100 records. Indexed pages use cursor
boundaries; residual substring matching and complex sorting can require several
bounded scan requests before the page is ready. Sparse searches may therefore
read many candidates overall even though each request is bounded. Building
occupancy is a separate per-building query; location placements load only when
the row is expanded. Occupancy retains the geometric-union calculation and
fails explicitly at scoped capacity limits rather than displaying a partial
footprint. Scene reads remain independent of list pagination.

Current architecture audit and implementation roadmap: [HTML report](docs/reviews/architecture-current-2026-11-09/report.html). Verified findings and remaining measurements are linked from the report.
