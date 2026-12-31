<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Start here

| Task                  | Read first                                                                                   | Production caller                                                               | Test                                                                                                                                        |
| --------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Screen or UI          | [Component lookup](docs/design/component-lookup.md)                                          | [NewProductScreen](src/features/finishedGoods/NewProductScreen.tsx)             | [ProductScreens](src/features/finishedGoods/ProductScreens.test.tsx)                                                                        |
| Convex tenant command | [Command mechanics](docs/architecture/module-map.md#command-mechanics)                       | [ProductForm → saveProduct](src/features/finishedGoods/ProductForm.tsx)         | [Finished Goods integration](tests/integration/finished-goods.integration.test.ts)                                                          |
| Schema change         | [Module map](docs/architecture/module-map.md)                                                | [Schema composition](convex/schema.ts)                                          | [Tenant schema boundary](tests/isolation/tenant-schema-boundary.isolation.test.ts)                                                          |
| Copy / i18n           | [Message composition](src/i18n/messages.ts) (`messages/{th,en}/*.json`)                      | [RouteMessages](src/i18n/RouteMessages.tsx)                                     | [Message parity](src/i18n/messages.test.ts)                                                                                                 |
| Back navigation       | [Back and navigation changes](#back-and-navigation-changes)                                  | [ProductForm](src/features/finishedGoods/ProductForm.tsx)                       | [FinishedGoodsTaskBack](src/features/finishedGoods/FinishedGoodsTaskBack.test.tsx)                                                          |
| HR                    | [HR foundation](docs/operations/hr-foundation.md)                                            | [EmployeesScreen](src/features/hr/EmployeesScreen.tsx)                          | [EmployeesNavigation](src/features/hr/EmployeesNavigation.test.tsx)                                                                         |
| Finished Goods        | [Inventory projections](docs/architecture/module-map.md#projections-inside-tenant-mutations) | [FinishedGoodsCatalogue](src/features/finishedGoods/FinishedGoodsCatalogue.tsx) | [Catalogue filters](src/features/finishedGoods/FinishedGoodsCatalogue.filters.test.tsx)                                                     |
| Purchasing            | [Module map](docs/architecture/module-map.md)                                                | [PurchaseRequestForm](src/features/purchasing/PurchaseRequestForm.tsx)          | [PurchasingScreens](src/features/purchasing/PurchasingScreens.test.tsx)                                                                     |
| Quotations            | [Quotations](docs/architecture/quotations.md)                                                | [QuotationScreen](src/features/sales/QuotationScreen.tsx)                       | [Screens by role](src/features/sales/QuotationScreens.test.tsx), [who sees what](tests/integration/sales-who-sees-what.integration.test.ts) |
| Customer's orders     | [Orders](docs/architecture/orders.md)                                                        | None yet: the screens are part O2                                               | [Who sees what](tests/integration/sales-order-who-sees-what.integration.test.ts)                                                            |
| Storage map           | [Storage map](docs/architecture/module-map.md#storage-map)                                   | [StorageMapScreen](src/features/storageMap/StorageMapScreen.tsx)                | [Largest changes](tests/integration/stock-flows-limits.integration.test.ts), and the tests next to each page                                |

## Domain layout

- **Convex schema**: [convex/schema.ts](convex/schema.ts) composes domain table modules — `convex/lib/coreSchema.ts`, `convex/hr/schema/`, `convex/finishedGoods/schema.ts` (with `dailyHistorySchema.ts`), `convex/storageLayouts/schema.ts`, `convex/stock/schema.ts` (with `jobsImportSchema.ts`), `convex/customers/schema.ts`, `convex/customerLine/schema.ts`, `convex/procurement/schema.ts`, `convex/aiUsage/schema.ts`, `convex/sales/schema.ts`, and `convex/dashboard/schema.ts`. Edit only the relevant domain schema file and register new tables in [schemaPolicy.ts](convex/lib/schemaPolicy.ts).
- **Translations**: `messages/th/*.json` and `messages/en/*.json` are split by domain namespace (`common`, `dashboard`, `finishedGoods`, `jobScan`, `storageLayouts`, `customers`, `customerLine`, `customerQuotation`, `purchasing`, `aiUsage`, `sales`, `hr`) and composed in [src/i18n/messages.ts](src/i18n/messages.ts). Keep both locales in sync and verify with [src/i18n/messages.test.ts](src/i18n/messages.test.ts).
- **Convex client refs**: derive client references and types directly from `convex/_generated/api` via `clientRef` / `typedClientRef` in [src/lib/convex/clientRef.ts](src/lib/convex/clientRef.ts) instead of hand-written `makeFunctionReference` wrappers.

## Checks

- For each edit, run `pnpm check:fast` for changed-file lint and formatting, related tests, and graph checks when their inputs change. It compares with this worktree's last green run, or with the merge base when there is none, main was merged in, or a shared config changed. `--full` checks the whole branch again. `--base <ref>` and explicit file paths ignore the last green run. Tests that read files from disk can be missed; CI runs everything.
- `pnpm install` installs Lefthook. Pre-commit runs staged ESLint, Prettier and Gitleaks (about 1 s on the shared Mac). Install the optional scanner with `brew install gitleaks`.
- Pre-push runs typecheck, import cycles and promise lint (about 14 s on the shared Mac). Fix failures and keep hooks enabled. Avoid `--no-verify`.
- `pnpm arch:score` enforces ceilings for production JS/TS files over 1,000 lines, Convex feature seam bypasses, runtime import cycles, and floating promises. `pnpm arch:score --update` lowers ceilings and prunes resolved exceptions. A ceiling increase needs a reviewed hand edit with a reason.
- Convex and `src/features` features import other features through their root `index.ts` or an [existing edge exception](scripts/ci/architecture-baseline.json). `src/components`, `src/lib`, `src/hooks` and `src/i18n` never import `src/features`. The scorecard checks public functions for a caller outside tests and previews or a reason in the [operator list](scripts/ci/public-convex-operators.json). See the [module map](docs/architecture/module-map.md#architecture-scorecard).
- `pnpm report:unused` reports unused files, exports and dependencies, then a report-only production pass for code that only tests use. CI publishes the report in the job summary and makes it blocking only after 20 consecutive green report runs.
- Leave full `pnpm test`, builds and Playwright to CI. Validate locally before pushing and batch review fixes into one push.
- Start new CI audit jobs in report-only mode. Make a job required after 20 consecutive green runs.

## Worktrees & parallel agents

- Full test, build, Playwright and `pnpm check` commands queue automatically in `~/.cache/agent-heavy` (three slots, with `HEAVY_DIR` and `HEAVY_SLOTS` overrides). CI bypasses the queue.
- `pnpm dev` waits for one of this Mac's dev slots (five on 32 GB, `DEV_SLOTS` overrides it). When another worktree is waiting, a stack that nobody has opened for 10 minutes stops. Run `pnpm dev` again to restart it; compiled pages are kept.
- Use `pnpm typecheck`, not `tsc`. Both follow TypeScript 7, but `tsc` takes about 5 GB of memory here and `pnpm typecheck` about 1 GB. Two run at a time.
- Run the app from your own worktree. Each worktree has its own Next, Convex cloud, Convex site, and capture ports, plus persistent local Convex data. All worktrees use the shared Clerk test user.
- Vitest uses two workers locally by default (`VITEST_MAX_WORKERS` overrides the cap). The `guards` project runs one file at a time.
- For Convex API/type conflicts in `convex/_generated`, take either side and let the Convex watcher in `pnpm dev` regenerate them against your local deployment. For `pnpm-lock.yaml`, resolve the manifest first, take either lockfile side and regenerate with `pnpm install --lockfile-only`. Avoid hand-merging either generated output.
- Coordinate so only one agent changes dependencies at a time.

## New worktrees

- Fetch `origin` and branch from `origin/main`. In the worktree, run `pnpm worktree:setup`, which links env files from the main checkout, installs the pinned dependencies and Bun, and saves that worktree's ports. Rerun it safely to reuse the same ports. It refuses a worktree behind `origin/main`; set `ALLOW_STALE_WORKTREE=1` only to work on an older base on purpose.
- Run `pnpm dev` and wait for `[dev] Ready: http://localhost:<port>`. In another terminal in the same worktree, run `pnpm dev:seed`, then `pnpm dev:login`. Stop your stack with Ctrl+C in its dev terminal.

- `pnpm typecheck` resolves pinned Bun. For a direct Bun command, run `node scripts/ci/install-bun-checker.mjs` and add the binary to `PATH`.

  ```sh
  export PATH="$PWD/.cache/bun-checker/bun-v1.4.3-bun-darwin-aarch64:$PATH"
  ```

## Which preview proves what

| Preview                                                                     | Data                | Sign-in                | Use for                              |
| --------------------------------------------------------------------------- | ------------------- | ---------------------- | ------------------------------------ |
| Storage layouts (`pnpm preview:storage-map`)                                | The layouts in code | None                   | A layout somebody is writing         |
| Barcode (`pnpm exec vite --config scripts/barcode-preview/vite.config.mjs`) | Synthetic fixtures  | None                   | Layout and component behaviour       |
| Local app in this worktree (`pnpm dev`, `pnpm dev:seed`, `pnpm dev:login`)  | Seeded local Convex | Shared Clerk test user | Full workflows and permission checks |

## Agent tools

- Use Context7 for library docs and Sentry for production errors. [.mcp.json](.mcp.json) lists both hosted servers. Sentry uses OAuth.
- Use `ast-grep` for structural searches and run `-l ts` and `-l tsx` as separate passes.
- Before working on Convex code, read the [Convex guidelines](convex/_generated/ai/guidelines.md) and follow the [module map](docs/architecture/module-map.md) for tenant registrations and test locations. Use the [performance audit](.agents/skills/convex-performance-audit/SKILL.md) or [migration helper](.agents/skills/convex-migration-helper/SKILL.md) as applicable. Both skills are pinned in [skills-lock.json](skills-lock.json). Use `pnpm dev` when a skill calls for `npx convex dev`.

## Back and navigation changes

Back dismisses the foreground or restores the earlier workflow before leaving its page. Use the shared Back-aware Dialog/Sheet, `useWorkflowStep` for whole-view steps, `PageHeader` with an explicit safe parent, and `useNavigationDraft` for unsaved or pending work. Preserve the origin's locale, query and hash.

For runtime changes, run the relevant caller tests: header/native Back, Close/Cancel followed by the next Back, direct links, locale/query/hash, dirty/pending drafts, nested foregrounds and completion.

## UI components and module boundaries

Before creating a new UI primitive or pulling an upstream registry block, search by task in [the UI component lookup guide](docs/design/component-lookup.md) and inspect its listed production caller so focus, localization, pending-write, and Back-navigation behavior stay intact. Check [the module map](docs/architecture/module-map.md) for permitted layer and feature entry points (including the `jobScan` and `WarehouseLocationLookup` boundaries) and run `pnpm check:graph` after changing imports in scoped features or routes.

Pick colours by job from [the colour guide](docs/design/colors.md). ESLint rejects raw hex, palette classes such as `bg-blue-600` and arbitrary colours such as `bg-[#…]` in `src/**/*.{ts,tsx}`; a test does the same for `src/**/*.module.css`.
