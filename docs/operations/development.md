# Development details

The [README](../../README.md#quick-start) has the short version. This page keeps
the details.

## Source

Application source: `codex/storage-planner-release-2026-09-09` at `a29e299`.
Historical documents and generated review artifacts are excluded. Tests remain
part of the application. This app does not include the former ERP modules or
full inventory transaction ledger.

The [module map](../architecture/module-map.md) shows where a change belongs,
the allowed import direction between domain rules, Convex handlers and the
frontend, the command/idempotency policies, and the supported HR sizes.

## Main checkout

Use Node.js 24 and pnpm 10.33.2. In the main checkout, install with
`pnpm install --frozen-lockfile` and configure `.env.local` from `.env.example`.
The main checkout uses its existing local Convex deployment on port 3320 and
Next.js on port 3100 by default. To create that deployment the first time, run
`pnpm exec convex dev --once` and choose to run Convex locally without an
account. It writes `CONVEX_DEPLOYMENT=anonymous:…` and the loopback
`NEXT_PUBLIC_CONVEX_URL` to `.env.local`, which `pnpm dev` and the seed require. Set `ALLOW_LOCAL_TEST_SEED=true` in both the
main checkout's app environment and its local Convex deployment before seeding.

## Linked worktrees

1. Run `pnpm worktree:setup` to link the main checkout's env files and install
   dependencies and pinned Bun. Setup saves the worktree's ports in
   `.worktree.json` and reuses them on subsequent runs.
2. Run `pnpm dev` and wait for `[dev] Ready: http://localhost:<port>`. Convex
   keeps its data in this checkout's `.convex/worktree/`, including across
   restarts. The worktree runner enables local test seeding automatically.
3. In another terminal in the same worktree, run `pnpm dev:seed`, then
   `pnpm dev:login` to open the signed-in app for the shared Clerk test user.

Use Ctrl+C in the worktree's dev terminal to stop its stack.

### Several stacks on one Mac

`pnpm dev` first waits for a dev slot, shared by all worktrees through
`~/.cache/agent-dev`. The number of slots depends on the machine's memory: about
4 GB for each stack after 12 GB for everything else, so five on 32 GB.
`DEV_SLOTS` overrides the number and `DEV_SLOTS=0` turns the limit off. While a
stack waits, one that no browser has been connected to for 10 minutes stops and
passes its slot on.

Next runs on Turbopack with `turbopackMemoryEviction: "full"`, which drops
compiled pages from memory once they are saved in `.next/dev/cache`. Local dev
also uses the native React Compiler instead of about ten Babel processes. Builds
keep the Babel compiler. Measured on 2026-12-29 by opening the same 28 pages from
a cold cache:

| Dev server                    | Memory after  | Page loads in total |
| ----------------------------- | ------------- | ------------------- |
| webpack                       | 10.9 GB       | 714 s               |
| Turbopack, default settings   | 3.0 to 4.1 GB | 100 to 110 s        |
| Turbopack with these settings | 1.2 GB        | 143 s               |

Other work on the Mac affects the times. The cache takes about 2 GB of disk for
each worktree.

## Local development seed

`pnpm dev:seed` bootstraps a local demo tenant, warehouse, and baseline building
against an anonymous/local Convex backend (requires `ALLOW_LOCAL_TEST_SEED=true`
and a loopback `NEXT_PUBLIC_CONVEX_URL`). Pass `--hr` to also seed local HR
fixtures.

`pnpm dev:quotations` gives the test user the five roles for quotations and
orders, and makes four quotations and two orders when there are none. Name roles
to see the pages as somebody else, such as `pnpm dev:quotations SALES_COST`, or
`none` for somebody without a right. Other roles stay. Run it after `pnpm dev:seed`.

## Before a release

Run `pnpm check`, `pnpm build`, and `pnpm audit:prod` before releasing.
`pnpm format:check` checks formatting. Physical camera scanning still requires
a device check.

## Previews and generated files

Put new throwaway previews, raw captures, recordings, and generated review
reports under the ignored `output/` directory. Keep maintained source,
selected design evidence, and concise decisions in the repository. When
retiring a preview, update its documentation links and remove only its own
tests; preserve coverage for shared or maintained tools.

## Typecheck

`pnpm typecheck` generates Next route types and then runs Bun's standalone
TypeScript checker (`bun --check`, TypeScript 7.0.2 semantics) with the exact
Bun in `.bun-version` (1.4.3). It runs the binary directly from the ignored
`.cache/bun-checker/` in the main Git checkout. Linked worktrees share that
cache and fall back to their own checkout if Git cannot resolve the main
checkout. On first use, `scripts/ci/install-bun-checker.mjs` installs Bun from
the checksum-verified official release archive. `pnpm dev` and `pnpm dev:web`
resolve the same cached pin automatically. Two checks run at a time on one
machine, through `~/.cache/agent-typecheck`. `pnpm build` and `pnpm start` need
Bun first on `PATH`. The installer prints that entry, and CI runs the same
installer. Bare `bun check` runs the aggregate `check` script.

`pnpm typecheck:ts6` generates the same Next route types and runs TypeScript
6.0.3 with `tsc --noEmit`; CI does not run it. TypeScript 6 remains installed
for the editor, typescript-eslint and ordinary local builds. CI smoke delegates
type validation to the contracts lane through the guarded
`CI_EXTERNAL_TYPECHECK` contract, and production builds use that contract only
after the aggregate quality gate passes.

## Next.js on Bun

Next.js runs on Bun: `pnpm dev` runs its Next half directly with the cached
pin (Convex stays on Node); `pnpm dev:web`, `pnpm build` and `pnpm start` use
`bun run --bun --no-env-file next …`. The commands also set
`BUN_OPTIONS=--no-env-file` so Bun does not preload `.env` files before Next
selects them, including in Next's child processes. `pnpm dev:web:node`,
`pnpm build:node` and `pnpm start:node` are the Node fallbacks. Installation,
Vitest, the Playwright runner, Convex and the release tooling stay on Node and
pnpm. Hosted Vercel Functions use `bunVersion: "1.4.x"`, and `GET /api/runtime`
reports the serving runtime. See [Bun runtime](bun-runtime.md) for exceptions,
setup, rollback and deferred work.
