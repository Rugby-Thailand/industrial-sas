# Operating AI usage tracking

The report at `/th/ai-usage` and `/en/ai-usage` opens on **this month** in the organization's timezone. Job ticket photos (`JOB_TICKET_SCAN`), location label photos (`LOCATION_LABEL_SCAN`) and AI Search (`AI_SEARCH`) have separate operation counts, confirmed costs and averages in the same ledger. Below a compact toolbar (period, filter icon, date range and timezone, Export CSV), the report shows three open summary columns: the confirmed USD total with its baht equivalent, the estimated total including the funding fee estimate (inference and fee shown separately), and unknown/pending cost coverage. A feature strip follows (one row per feature on phones); each entry applies or clears its feature filter. Then come **Usage breakdown**, **Recent activity** (expandable call details) and the read-only **Automatic baht estimate** section. Both tables keep their column headers when empty and scroll horizontally inside their section on narrow screens. The statement sums only the features shown and is labelled as a filtered total when any filter applies. Filters (feature, user, warehouse, requested model, environment) open in a side sheet and also scope the breakdown, Recent activity and CSV. Tracking starts before each provider request and does not depend on saving a ticket. A location label operation can never be linked to a saved job ticket. This change has been verified on an isolated local deployment; production has not been deployed or provisioned by this task.

**Usage breakdown** can be grouped by user and model (the default), user, warehouse, feature or requested model. Grouping and sorting regroup the report's complete breakdown before its local paging, so the footer total equals the statement total of the features shown, with call coverage stated. Sorting is descending by confirmed USD or by provider calls. Under USD, a group with no cost data for any call is listed after every group with a known amount and is never ranked as $0; a partly priced group ranks by its confirmed lower bound and keeps its unknown-call count. CSV export is unchanged and does not depend on grouping.

The page URL reproduces only an allowlist: `period` (`today`, `week`, `custom`; This month is the default and omitted), `from` and `to` for custom dates (validated YYYY-MM-DD, up to 93 days), `feature`, `group` and `sort`. These are written by replacing the current history entry, so Back still leaves the report. User, warehouse, model and environment filters stay in memory and never enter the URL; the report says so while one is active. Dates in a link are read in the reader's own organization timezone and authorized scope. An invalid owned parameter shows a notice and falls back to its default. Saved views with member or warehouse selections are not implemented.

The user and warehouse filters are one searchable list each (a combobox). Typing narrows the server-paged choices, arrow keys and Enter choose, Escape clears typed text without closing the sheet, **More results** appends up to five pages before asking for a narrower search, and the selected choice keeps its name when a search or page excludes it.

## Enable on a deployment

Deploy the additive Convex schema/functions and the matching application through the existing release process. Existing scans and older clients remain valid; their operation reference is optional. New organizations receive the two organization-scoped permissions through their default `ORG_ADMIN` role.

Set these variables on the **Convex deployment**, using the existing deployment administration process:

| Variable                       | Purpose                                                                                                               |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `OPENROUTER_API_KEY`           | Existing provider credential; keep server-side.                                                                       |
| `OPENROUTER_MODEL`             | Optional image-scan model override on the OpenRouter path.                                                            |
| `OPENAI_API_KEY`               | Server-side OpenAI Platform credential for job-ticket and location-label scans.                                       |
| `AI_IMAGE_PROVIDER`            | `openai` or `openrouter` for both image scans. Unset: OpenAI when `OPENAI_API_KEY` is set. Rollback lever, no deploy. |
| `OPENAI_IMAGE_MODEL`           | Optional image-scan model override on the OpenAI path (default `gpt-6-luna`).                                         |
| `OPENROUTER_SEARCH_MODEL`      | Optional existing AI Search model override.                                                                           |
| `AI_USAGE_ENVIRONMENT`         | Set explicitly to `production`, `staging` or `local`; this is copied into each attempt.                               |
| `AI_USAGE_BILLING_ACCOUNT_REF` | Optional non-secret account label, at most 80 characters; defaults to `default`.                                      |

An unset environment remains `unspecified` outside the local fallback. Do not mix deployments by assuming the client selects this value. Demo extraction without a provider call produces no billed event.

For each existing organization, run the internal provisioning command with trusted deployment administration access, selecting the intended deployment using the existing CLI configuration:

```sh
pnpm exec convex run aiUsage/provision:organization '{"orgId":"<Convex organization ID>"}'
```

`UPGRADED` adds `aiUsage.read` and `aiUsage.configure` only to an active, seeded administrator whose grants exactly match the previous planner + HR defaults. `CURRENT` is safe to repeat. `CUSTOMIZED` preserves grants: deliberately assign the desired AI usage permissions through the organization's existing access administration process. Warehouse managers and HR roles do not receive these permissions by default.

Both permissions are organization-scoped and independent of warehouse and HR access. A custom role holding only `aiUsage.read` sees **AI usage** in the menu, lands on the report instead of a storage denial, and reads it without `masterData.warehouse.read`; it receives no warehouse list, storage or HR data. The report shows labels only for the users and warehouses that appear in its usage rows. Every reader sees the same automatic estimate; `aiUsage.configure` no longer unlocks anything in the report (the permission remains provisioned for compatibility).

If an organization still has the pre-HR planner-only administrator, complete the existing HR provisioning process first (`hr/provisioning:provisionOrganization`, using its Clerk organization ID), then provision AI usage. AI usage provisioning does not silently add unrelated HR grants.

Baht estimates are automatic; there is no settings form or save action. The web server loads two public sources and caches each for one day (86,400 s) in the Next.js data cache (`unstable_cache`, `src/lib/aiUsage/usageEstimate.server.ts`):

- USD/THB from `https://api.frankfurter.dev/v2/rate/usd/thb` ([Frankfurter](https://frankfurter.dev/)), accepted only as `base: USD`, `quote: THB`, a finite rate between 0 and 1000 and a real calendar date not after tomorrow.
- The card funding policy from the stripe branch of `getTotalFeeString` in `https://openrouter.ai/docs/faq.md` (on 2026-10-11: `5.5% ($0.80 minimum)`). The markdown is matched as text and never executed; the branch must appear exactly once inside that function, with a percentage up to 20% and a minimum up to US$50.

Each source is cached independently, so one failure does not discard the other. A failed or invalid refresh is not cached; within one server process a source makes one request at a time with a 4 s deadline and a 512 KiB body limit, and waits 10 minutes after a failure before retrying. The shared cache bounds refreshes to about one per day across processes; a stale entry is served while one background refresh runs. Cached values are re-validated when read. A value older than 25 hours is labelled **Not refreshed**; a missing or invalid one is **Unavailable**, and baht is then not estimated from it. No rate is fabricated, a missing fee is never treated as 0%, and old manually saved `aiCostSettings` rows are never read as automatic data. Requests carry no credentials or tenant data, and the cache holds only these two public facts; tenant usage stays in Convex behind the existing permission checks. The snapshot is streamed from the page's Server Component, so read-only `aiUsage.read` members get it without any configure permission.

The section shows the rate and its publisher date, the funding percentage and minimum per purchase, each source's last check time and status, and the snapshot version and load time. Export CSV is enabled once the snapshot loads and freezes that snapshot: every row carries `estimate_cache_version`, `estimate_loaded_at`, the rate, its date, fetch time, status and source URL, and the funding percentage, minimum, fetch time, status and source URL. The final `record_type` column distinguishes `ATTEMPT` rows from an `ESTIMATE_SNAPSHOT` row emitted when there are no attempts; that snapshot row has no operation, cost or usage values.

`aiUsage/reports:configure` remains registered for tabs still running the previous frontend: it writes nothing and answers `{ ok: false, code: "SETTINGS_RETIRED" }`. Existing `aiCostSettings` rows are retained as history only.

## Read and reconcile costs

USD reported by the provider is authoritative. Integer nano-USD values preserve small amounts when totals are combined. The provider adapter (`convex/lib/providerUsage.ts`) is the only place the reported decimal is converted, to the nearest nano-USD, and the decimal is kept beside it; a missing or invalid cost is `UNKNOWN`, never zero. THB is an estimate: confirmed USD × the automatic daily reference rate; estimated funding fee = estimated THB × the published card funding percentage / 100. Provider inference cost, the funding-fee estimate and the resulting estimate including that fee remain separate. OpenRouter's credits API reports total credits and usage, not the fee actually paid: the percentage is the published fee for buying credits by card, with a minimum per purchase, so the fee estimate is a proportional allocation and not an invoice line. Actual fees vary with each purchase and payment method.

A scan/search operation can have multiple provider attempts. Image scans retain the existing maximum of two attempts; AI Search sends one. An HTTP 5xx answer is retried once when the remaining budget allows, whatever its body: the body is read within the response-size and attempt limits only to record usage, and an oversized, malformed or stalled error body records unknown cost for that attempt without preventing the retry. 4xx/429, timeouts, network errors and unusable successful answers are not retried. Retries increase attempt counts without increasing photo/query counts. Average cost includes only finished operations for which every attempt has confirmed cost. Missing cost is `UNKNOWN`; an explicitly reported zero is a confirmed free call.

Begin, finalize and summary updates are transactional. The durable begin precedes each provider request, and no request starts after the total provider deadline: if the begin is still unsettled at the deadline nothing is sent (a row it commits later expires as below); if it settles too late, or leaves too little time for a useful retry, the attempt is removed without a request. Finalize retries only the database write, never the billable request. Accounting writes are awaited but finite: each finish (all three database writes and their back-off) or abandon settles within a 5-second accounting budget, and the image helper bounds each such wait by a 6-second backstop window, so a tracked image call returns by its 30-second provider deadline (20 seconds per attempt) plus that window. No request starts, repeats or is replayed in the accounting window, and an accounting timeout never discards a successful provider answer. A pending attempt expires to `INTERRUPTED` after 15 minutes. When an unknown-cost response has a generation ID, a scheduled metadata GET starts after one minute, with at most three lookups and five-minute retry intervals. Each lookup has a ten-second timeout and cannot replay inference.

If all three finalize database writes fail, or the accounting budget ends with a write still unconfirmed, the server emits one static `aiUsage.finalizeFailed` JSON log line: `orgId`, `operationId`, `attemptNo`, `feature`, `writeOutcome` (`REJECTED`, or `UNCONFIRMED` when the last write may still commit), `status`, `httpStatus`, `billingStatus`, `usageSource`, `providerGenerationId`, `actualModel`, `costUsdNano` and the input/output/total unit counts (null when unknown). It contains no image, prompt, query, model output, provider body or credential. The durable pending event remains visible and later expires to `INTERRUPTED` with unknown cost; an `UNCONFIRMED` write that commits after all makes a later recovery answer `CURRENT`.

Direct OpenAI attempts (`provider: OPENAI`) have no generation metadata endpoint: their cost is `ESTIMATED` from the returned token counts and the Standard price table in `convex/lib/providerUsage.ts`, and recovery answers `COST_UNAVAILABLE` for them. Reconcile those against the OpenAI usage dashboard. For OpenRouter attempts, when the line has a `providerGenerationId`, recover the attempt with trusted deployment administration access. The command reads only the provider's generation metadata and never repeats inference. It is a dry run by default:

```sh
pnpm exec convex run aiUsage/recovery:attempt '{"orgId":"<orgId>","operationId":"<operationId>","attemptNo":1,"providerGenerationId":"<providerGenerationId>","status":"<status>"}'
```

`READY` reports the provider cost that would be recorded. Add `"apply":true` to write it: the attempt receives the generation ID, the provider-reported cost (`usageSource: GENERATION_LOOKUP`) and the logged status (only a pending or interrupted status is replaced), and its operation projection and daily summary are re-derived in the same transaction. Repeating an applied recovery answers `CURRENT` and changes nothing. `NOT_FOUND` (no such attempt in that organization), `CONFLICT` (the attempt already has a different generation ID, or another attempt claims this one), `COST_UNAVAILABLE` (no reported cost yet; retry later) and `PROVIDER_UNCONFIGURED` change nothing. Without a generation ID the attempt cannot be recovered individually; reconcile such gaps against the provider account statement. Do not assign a guessed zero cost.

Report attribution uses the UTC day of the **operation's first attempt**. Each event keeps its own attempt start time/day for comparison with provider records. A retry crossing midnight can therefore differ from a provider's daily attribution. Organization date filters read exact boundary slices around the UTC daily summaries; Bangkok uses UTC+7. Timezone support follows the application's existing fixed-offset calendar rules, and unsupported zones produce an explicit report error.

## Check or rebuild a day's summaries

The internal operator command recomputes operation projections and daily summaries from the event ledger without calling the provider. It preserves existing saved-ticket links. Use a UTC date, not the organization's local report date. The default is a dry run:

```sh
pnpm exec convex run aiUsage/rebuild:day '{"orgId":"<Convex organization ID>","utcDate":"2026-10-10"}'
```

The response contains `operationDriftCount` and `summaryDriftCount`. After reviewing drift, explicitly apply the same bounded rebuild:

```sh
pnpm exec convex run aiUsage/rebuild:day '{"orgId":"<Convex organization ID>","utcDate":"2026-10-10","apply":true}'
```

Applying replaces that day's summaries and updates/recreates operation projections in one transaction. Cross-midnight retries are read by operation ID. It never edits the event ledger, FX history or other tenants. A malformed ledger fails with `AI_USAGE_LEDGER_INVALID`. Missing projections can be recreated; a missing projection's former saved-ticket link is not reconstructed. Existing links are retained.

Live finalization and the rebuild derive operation projections and summary keys through the same pure functions (`convex/model/aiUsage/metrics.ts`), so a rebuilt day matches what the live lifecycle would have written.

The command refuses a day with more than 1,000 operation projections, 1,000 summaries or 2,000 attempt rows starting that UTC day. `AI_USAGE_REBUILD_CAPACITY` leaves all rows unchanged. Larger deployments need a separately designed paginated repair job rather than increasing these limits without checking transaction bounds.

## Capacity, history and privacy

The report supports up to 93 days. Summary queries accept at most 1,000 summary rows per UTC day and 3,000 accepted summary rows overall. Operation rows used for exact local-date boundary slices share that overall budget. A query may read at most one additional overflow probe row, so the accepted-row budget is not a strict physical 3,000-row read cap. The summary stops at the first capacity refusal and shows an explicit incomplete-report warning. Narrow the dates when that warning appears.

**Recent activity** lists the selected period's operations newest first, with time in the organization timezone, feature, user, warehouse, requested and actual model, result, provider calls/retries, confirmed USD, the inference-only baht estimate, and unknown or pending cost. Each row expands to show provider calls and retries, the model actually used, duration and operation ID. It loads in pages through the daily index: each request reads at most 99 index rows (plus one probe row per smaller day), so a narrow filter may need several **Show more** requests and never scans the lifetime ledger. Newer activity is announced with a **Show latest** action rather than reshuffling rows already loaded.

CSV paginates operations, exports up to 3,000 operations, includes each attempt, and refuses a partial download if the cap is exceeded. CSV is UTF-8 with a BOM and escapes spreadsheet formulas.

The first tracking date appears in the report. Usage before this release cannot be reliably reconstructed per photo/user from existing tickets; no synthetic historical events are created. Usage history survives removing a draft or deleting a saved scan. Automatic retention/deletion is not enabled.

The usage tables contain whitelisted billing metadata, counts, statuses and attribution. They do not store images, prompts, search text or raw provider bodies. Existing business ticket fields are outside the usage ledger. The report measures provider AI cost; application infrastructure and database costs are separate.

## Verification evidence

The isolated local deployment recorded one real synthetic image extraction and one real AI Search request before any ticket save. Provider-reported costs were USD `0.000591675` and USD `0.000178425`. At the **local QA estimate** of 33.53 THB/USD plus 5.5%, their estimated amounts including funding fee were approximately THB `0.0209` and THB `0.0063`. These are observed test requests, not promised prices for future images or models.

Automated checks cover missing/free cost, unreadable output with usage, retry counting, finalize idempotency, expiry, metadata-only reconciliation, permission/tenant isolation, forged ticket links, date boundaries, immutable FX, capacity refusal and ledger rebuilds. Audit fix round 1 added automated checks for the total deadline around a delayed or unsettled begin, 5xx retries with oversized/malformed/stalled error bodies, location label tracking and link refusal, usage-only access, recent-activity pagination and stale answers, the finalize-failure log and its recovery command. Audit fix round 2 added checks that a CSV export stops without another query or a download when the report unmounts (organization switch or sign-out) between pages, days, or an operation and its attempts; that the provider decoder refuses a forged source and keeps explicit zero, unknown cost and nano precision; and that never-settling or slow finish/abandon writes end within the accounting budget with no extra provider request. Browser checks of the recent-activity list and the usage-only role are pending. Typecheck, lint and production build were verified. Browser checks cover the default month, today/custom dates, settings feedback, CSV and desktop/mobile layout. The statement-and-cards layout (Design 1) has component tests for configured estimates, the no-rate state, unknown versus confirmed-zero cost, fully priced averages and feature-filtered totals; its desktop/mobile browser evidence is recorded separately. The independent finish review scored the settings-feedback correction resolved; its captured visual scope is Thai in the incumbent dark theme.

The 2026-10-11 layout update (reference-matched open report, automatic estimate, sidebar warehouse context and compact theme button) adds tests for upstream validation, cache keys/TTL/single-flight/back-off/staleness, the frozen CSV snapshot, unavailable sources without a zero fee, and the retired mutation; see [the layout review](../reviews/ai-usage-layout-2026-10-11.md). Its visual evidence comes from the loopback fixture in `scripts/ai-usage-preview`, not from an authenticated deployment.
