# AI usage: server-side grouping beyond the report cap (UX-116)

Status: phase 1 implemented locally with integration evidence; phases 2–3 open. Backend is held for review.

## Problem

The ordinary report reads at most 1,000 summary rows per UTC day and 3,000 per report. Beyond that the breakdown is partial. Commit `6978336f`/`b71d0b8d` added a validated staged read, but it sends up to 40,000 detail rows to the browser and groups there. The canonical requirement is to group and sort on the server before pagination, so the browser only receives one sorted page of groups.

## Phase 1 (this change): owned, short-lived grouped runs

- `aiUsageGroupedRuns` (additive, tenant table) holds one run: its owner, criteria (pinned answered dates, timezone, filters, grouping), progress, the accumulated groups, and an expiry.
- `aiUsage/groupedRuns:start` (mutation) validates the criteria in the caller's organization and timezone and creates a run, or reuses the caller's live run for identical criteria. Each member keeps at most 3 live runs per organization (a new run evicts the oldest); starting removes up to 20 of the member's expired runs.
- `aiUsage/groupedRuns:step` (mutation) advances the caller's run by exactly one bounded page (at most 100 detail rows) and folds it into per-group totals on the server, using the same revision protocol as the staged read: a day whose revision moves between its pages is restarted, and a final step reads every day's revision in one transaction. Only a matching final check marks the run `READY` with that transaction's time; a mismatch restarts the run, and after three rounds it ends `CHANGING`.
- `aiUsage/groupedRuns:page` (query) returns the run's status and progress and, when ready, one page of groups sorted on the server by the existing rule (confirmed US$ with no-cost groups last, or calls), with the exact total and coverage.
- Grouping and sorting are one pure module, `convex/model/aiUsage/grouping.ts`, used by the server and the client, so they cannot drift; integration tests compare the server result, page by page, with the shared rule over every stored row for user, warehouse, feature and model grouping under both sorts (grouping by all dimensions is refused at the cap; see below).

### Bounds and refusals

- At most 400 page steps and 3 validation rounds per run, at most 500 groups per run, and 15 minutes from creation. Each step rewrites the run document, which holds the accumulated groups plus the current day's groups (at most about 0.5 MB, under Convex's 1 MiB document limit); typical groupings are a few hundred bytes per group. Beyond them the run ends `TOO_LARGE`, `CHANGING` or `EXPIRED`; a page with Convex `SplitRequired` ends it `INCOMPLETE`; a changed organization timezone ends it `TIMEZONE_CHANGED`. None of these is shown as exact.
- Grouping by all dimensions usually exceeds 500 groups at the cap and is refused as `TOO_LARGE` rather than streamed.
- Runs are bound to the creating member and organization: another member or organization gets `NOT_FOUND` with no content, and a caller whose report access was revoked is refused by the existing authorization before any run is read. All three functions use the existing `aiUsage.read` and Clerk scope precondition; no new permission.
- Groups hold IDs only; names come from the existing label lookup.

### What phase 1 does not do

- The browser still drives steps one request at a time (no scheduler), so a closed page simply stops; the run expires.
- The page does not use runs yet: the staged browser read from `b71d0b8d` remains until phase 2.

## Phase 2: switch the page

Use `start`/`step`/`page` for a capped report, show progress and the sorted server page, and remove `breakdownPage`/`breakdownRevisions` and the browser accumulation before the held backend is released (they were never deployed).

## Phase 3: contention evidence

Measure revision-shard and run-step contention with the separate loopback harness (UX-037 phase B). No contention or throughput figures are claimed until then.

## Migration and rollback

All tables and functions are additive and unreleased. Deploy backend before frontend. Expired runs are deleted by later starts; a frontend rollback leaves at most each member's last three runs until their next start. Do not drop the table as an incidental rollback.
