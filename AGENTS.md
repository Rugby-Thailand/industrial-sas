<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Start here

| Task                  | Read first                                                                                                                          | Production caller                                                                | Test                                                                                        |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Screen or UI          | [Component lookup](docs/design/component-lookup.md)                                                                                 | [NewProductScreen](src/features/finishedGoods/NewProductScreen.tsx)              | [ProductScreens](src/features/finishedGoods/ProductScreens.test.tsx)                        |
| Convex tenant command | [Command mechanics](docs/architecture/module-map.md#command-mechanics)                                                              | [ProductForm → saveProduct](src/features/finishedGoods/ProductForm.tsx)          | [Finished Goods integration](tests/integration/finished-goods.integration.test.ts)          |
| Schema change         | [Backend compatibility](docs/operations/backend-compatibility.md)                                                                   | [Schema composition](convex/schema.ts)                                           | [Tenant schema boundary](tests/isolation/tenant-schema-boundary.isolation.test.ts)          |
| Back navigation       | [Back contract](docs/contracts/back-navigation.md)                                                                                  | [NewStorageBuildingForm](src/features/storageLayouts/NewStorageBuildingForm.tsx) | [StorageBuildingCompletion](src/features/storageLayouts/StorageBuildingCompletion.test.tsx) |
| HR                    | [HR foundation](docs/operations/hr-foundation.md)                                                                                   | [EmployeesScreen](src/features/hr/EmployeesScreen.tsx)                           | [EmployeesNavigation](src/features/hr/EmployeesNavigation.test.tsx)                         |
| Finished Goods        | [Inventory projections](docs/architecture/module-map.md#projections-inside-tenant-mutations)                                        | [FinishedGoodsCatalogue](src/features/finishedGoods/FinishedGoodsCatalogue.tsx)  | [Catalogue filters](src/features/finishedGoods/FinishedGoodsCatalogue.filters.test.tsx)     |
| Purchasing            | [Purchasing rollout](docs/operations/backend-compatibility.md#purchasing-warehouse-destinations-and-receipt-references-pre-release) | [PurchaseRequestForm](src/features/purchasing/PurchaseRequestForm.tsx)           | [PurchasingScreens](src/features/purchasing/PurchasingScreens.test.tsx)                     |

## Checks

- For each edit, run `pnpm check:fast` for changed-file lint and formatting, related tests, and graph and Back checks when their inputs change. Use `--base <ref>` to change the comparison or pass explicit file paths.
- `pnpm install` installs Lefthook. Pre-commit runs staged ESLint, Prettier and Gitleaks (about 1 s on the shared Mac). Install the optional scanner with `brew install gitleaks`.
- Pre-push runs typecheck, import cycles and promise lint (about 14 s on the shared Mac), plus Back navigation when pushed commits touch its inputs. Fix failures and keep hooks enabled. Avoid `--no-verify`.
- `pnpm arch:score` enforces ceilings for production JS/TS files over 1,000 lines, Convex feature seam bypasses, runtime import cycles, and floating promises. `pnpm arch:score --update` lowers ceilings and prunes resolved exceptions. A ceiling increase needs a reviewed hand edit with a reason.
- Convex features import other features through their root `index.ts` or an [existing edge exception](scripts/ci/architecture-baseline.json). The scorecard checks public functions for a caller outside tests and previews or a reason in the [operator list](scripts/ci/public-convex-operators.json). See the [module map](docs/architecture/module-map.md#architecture-scorecard).
- `pnpm report:unused` reports unused files, exports and dependencies. CI publishes the report in the job summary and makes it blocking only after 20 consecutive green report runs.
- Leave full `pnpm test`, builds and Playwright to CI. Validate locally before pushing and batch review fixes into one push.
- Start new CI audit jobs in report-only mode. Make a job required after 20 consecutive green runs.

## Parallel agents

- Full test, build, Playwright and `pnpm check` commands queue automatically in `~/.cache/agent-heavy` (three slots, with `HEAVY_DIR` and `HEAVY_SLOTS` overrides). CI bypasses the queue.
- Run the app from your own worktree. Each worktree has its own Next, Convex cloud, Convex site, and capture ports, plus persistent local Convex data. All worktrees use the shared Clerk test user.
- Vitest uses two workers locally by default (`VITEST_MAX_WORKERS` overrides the cap). The `guards` project runs one file at a time.
- For Convex API/type conflicts in `convex/_generated`, take either side and let the Convex watcher in `pnpm dev` regenerate them against your local deployment. For `pnpm-lock.yaml`, resolve the manifest first, take either lockfile side and regenerate with `pnpm install --lockfile-only`. Avoid hand-merging either generated output.
- Coordinate so only one agent changes dependencies at a time.
- Treat `docs/plans` and `docs/reviews` as dated history. Start with the maintained guides above.

## New worktrees

- Fetch `origin` and branch from `origin/main`. In the worktree, run `pnpm worktree:setup`, which links env files from the main checkout, installs the pinned dependencies and Bun, and saves that worktree's ports. Rerun it safely to reuse the same ports.
- Run `pnpm dev` and wait for `[dev] Ready: http://localhost:<port>`. In another terminal in the same worktree, run `pnpm dev:seed`, then `pnpm dev:login`. Stop your stack with Ctrl+C in its dev terminal.

- `pnpm typecheck` resolves pinned Bun. For a direct Bun command, run `node scripts/ci/install-bun-checker.mjs` and add the binary to `PATH`.

  ```sh
  export PATH="$PWD/.cache/bun-checker/bun-v1.4.3-bun-darwin-aarch64:$PATH"
  ```

## Which preview proves what

| Preview                                                                                                                                                                                                                                                      | Data                | Sign-in                | Use for                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------- | ---------------------- | ----------------------------------------------- |
| Storage workspace (`pnpm preview:storage-workspace`), AI usage (`pnpm preview:ai-usage`), barcode (`pnpm exec vite --config scripts/barcode-preview/vite.config.mjs`), system audit (`pnpm exec vite --config scripts/system-audit-preview/vite.config.mjs`) | Synthetic fixtures  | None                   | Layout and component behaviour                  |
| [Navigation guard](scripts/navigation-guard-preview/README.md) (`pnpm build:navigation`, then `pnpm test:e2e:navigation`)                                                                                                                                    | Synthetic Convex    | Synthetic Clerk        | Back, Close and completion in real Next routing |
| Local app in this worktree (`pnpm dev`, `pnpm dev:seed`, `pnpm dev:login`)                                                                                                                                                                                   | Seeded local Convex | Shared Clerk test user | Full workflows and permission checks            |

## Agent tools

- In Codex, use Serena's `find_symbol` and `find_referencing_symbols` for symbol and caller lookups. The shared config lives in [.serena/project.yml](.serena/project.yml).
- Use Context7 for library docs and Sentry for production errors. [.mcp.json](.mcp.json) lists both hosted servers. Sentry uses OAuth.
- Use `ast-grep` for structural searches and run `-l ts` and `-l tsx` as separate passes.
- Before working on Convex code, read the [Convex guidelines](convex/_generated/ai/guidelines.md) and follow the [module map](docs/architecture/module-map.md) for tenant registrations and test locations. Use the [performance audit](.agents/skills/convex-performance-audit/SKILL.md) or [migration helper](.agents/skills/convex-migration-helper/SKILL.md) as applicable. Both skills are pinned in [skills-lock.json](skills-lock.json). Use `pnpm dev` when a skill calls for `npx convex dev`.

## Back and navigation changes

Read [the Back navigation contract](docs/contracts/back-navigation.md) and its [reviewed inventory](docs/contracts/back-navigation.json) before adding or changing routes, foreground views, editor closure, or task completion.

Back dismisses the foreground or restores the earlier workflow before leaving its page. Use a named `useWorkflowStep` with a real `enter()`/event or `active` connection, shared Back-aware Dialog/Sheet, and an explicit safe header parent or audited hub. Cancel and completion must consume their owned entries; successful asynchronous writes use the live operation completion owner. Preserve the actual origin's locale, query, and hash, retained drafts, and pending-write protection.

Declare each new route, render-controlling state, and navigation action in the inventory. Presentation decisions record exact semantic component/role targets and need another audit when those targets change. Use existing literal regression case titles from the actual changed callers; shared infrastructure evidence supplements caller coverage. Do not add directory exemptions, label a whole-view editor/camera as presentation, invent evidence, or regenerate policies blindly to satisfy CI.

Run `pnpm check:navigation` and normal ESLint after navigation changes. The gate reads production source as data and checks every page/error route; `pnpm test:navigation` runs its explicit Node fixtures. For runtime changes, run the relevant caller tests covering header/native Back, explicit Close/Cancel followed by the next Back, direct links, locale/query/hash, dirty/pending drafts, nested foregrounds, completion, Forward, and refresh/remount. Static checks do not replace those runtime cases.

## UI components and module boundaries

Before creating a new UI primitive or pulling an upstream registry block, search by task in [the UI component lookup guide](docs/design/component-lookup.md) and inspect its listed production caller so focus, localization, pending-write, and Back-navigation behavior stay intact. Check [the module map](docs/architecture/module-map.md) for permitted layer and feature entry points (including the `jobScan` and `WarehouseLocationLookup` boundaries) and run `pnpm check:graph` after changing imports in scoped features or routes.
