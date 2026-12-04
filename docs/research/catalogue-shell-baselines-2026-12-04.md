# Warehouse search, LINE and AI usage baseline

## Warehouse search in production

The retained Convex execution sample for `greedy-cardinal-537` spans **2026-12-03 20:20:38 through 2026-12-04 07:59:26 UTC**. The denominator is the 779 completed function executions returned in this window. The byte counts are Convex logical database read bytes.

| Function                      | Completed executions | Errors | Documents read | Bytes read |
| ----------------------------- | -------------------: | -----: | -------------: | ---------: |
| All functions                 |                  779 |      1 |          6,520 |  1,862,160 |
| Search index reconcile sweep  |                  701 |      1 |          6,300 |  1,793,400 |
| Search index reconcile worker |                    0 |      0 |              0 |          0 |

Every one of the 700 successful sweeps read nine documents and 2,562 bytes. The sweep accounted for **96.3%** of bytes in this low-traffic sample, about **3.52 MiB per day** if that per-run cost holds at one sweep per minute. The single failed sweep recorded zero read bytes. The log sample contained no completed repair worker. Consequently there is no observed production repair latency or per-repair cost in this window.

To reproduce the measurement, read `convex logs --deployment greedy-cardinal-537 --history 3000 --jsonl` for one history response. Group only `Completion` entries by normalized function identifier and sum `usageStats.databaseReadDocuments` and `usageStats.databaseReadBytes`. Include failures in the denominator. The command tails after returning history. Collect aggregates and stop it without retaining raw logs.

The [job-scan repair fixture](../../tests/integration/job-scan-search-index.integration.test.ts) repaired three stale scan entries after writes bypassed index maintenance. A subsequent pass checked 12 maintained writes and reindexed zero. In steady state a timestamp-window write becomes eligible after 30 seconds, then waits up to another minute for the next tick before queue and worker time. Increasing the interval would extend that delay. Keep the current cadence pending a busier comparison window and observed repairs. See the [search index contract](../operations/search-index.md).

## LINE delivery with a fake provider

These are observed counts from the [round-trip fixture](../../tests/integration/customer-line-round-trip.integration.test.ts) and [transport fixture](../../tests/integration/customer-line-transport.integration.test.ts). They measure outbound requests and accepted replies across specific scenarios. They do not estimate customer traffic.

| Scenario          | Observation                                                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Incoming mentions | Two distinct mentions, one repeated mention and one ordinary message produced two reviewable questions.                                                                  |
| Group names       | The join acknowledgment made zero inline summary calls. Across two groups the background workers made two summary requests.                                              |
| Reviewed replies  | Two approved replies with delayed or abandoned dispatch produced two outbound reply pushes, two distinct retry keys and two accepted questions.                          |
| Uncertain send    | A lost answer followed by a provider acknowledgment of prior acceptance took two HTTP calls with the same payload and retry key. The caller recorded one accepted reply. |

Reproduce with the two scoped Vitest cases named `sets up a test OA and routes reviewed replies from two employees back to their approved group` and `retries an uncertain group push with the same payload and key and records the original acceptance`.

## AI usage

The [organization usage ledger](../operations/ai-usage-tracking.md) records one operation per request and a separate event per provider attempt. Measure text search, job-ticket scans and location-label scans independently. For a seven-day production window, use completed operation durations for nearest-rank p50/p95, operations with multiple attempts for retry frequency, and successful operations with complete billing for mean cost per priced success. Report billing coverage and keep reported and estimated costs distinct. Calculate the cache ratio from the sum of cached input units over input units on attempts where both values are known.

The production deployment had one active organization. Its complete ledger for **November 27 through December 3, 2026**, in its configured Asia/Bangkok timezone contained 22 operations. The organization and time range were selected before aggregation. All 22 operations succeeded on their first attempt. Each attempt supplied an estimated cost and input-cache counts.

| Workflow            | Successful operations | p50 / p95 latency | Estimated USD total | Mean estimated USD per success | Cached / input units |
| ------------------- | --------------------: | ----------------: | ------------------: | -----------------------------: | -------------------: |
| Text search         |                     1 |  4,599 / 4,599 ms |          0.00022455 |                     0.00022455 |            0 / 1,653 |
| Job-ticket scan     |                    19 |  1,792 / 2,803 ms |          0.01148420 |                     0.00060443 |           0 / 82,729 |
| Location-label scan |                     2 |  1,133 / 1,780 ms |          0.00043860 |                     0.00021930 |            0 / 3,406 |

**Estimated total USD 0.01214735.** The ledger marked every cost as estimated. All rows carried the environment label `unspecified`; deployment identity was verified separately. The single text search and two location-label scans provide too few observations to establish typical latency. No provider calls were made to generate this baseline.

To reproduce, select operations by organization and UTC day with `by_orgId_utcDay_startedAt`, then restrict `startedAt` to the exact local-date interval. Join attempts using `by_orgId_operationId_attemptNo` and check each operation's recorded attempt count against its joined rows. This includes all attempts for an operation started within the window.

## Global search shortcut

Build the [AI usage shell fixture](../../scripts/ai-usage-preview/README.md) at the base (`35c6cf222`) and at the reviewed revision with its Vite production config. The fixture uses the real shell and search components with local auth and Convex stand-ins. Serve both builds over loopback and block external requests.

The paired run used 20 fresh 1440 × 900 Chromium contexts per revision in repeating before/after/after/before order. At `/?hr=ready` in English, wait for network idle and press Ctrl+K. Record elapsed time from capture-phase K keydown to (1) focus entering the search combobox and (2) the first option appearing inside the listbox, observed via DOM mutation. Type a character and verify its value. Sum individually gzipped JavaScript resources requested before the shortcut. Both latency columns use nearest-rank percentiles.

| Revision | Initial JavaScript (gzip bytes) | Focus p50 / p95 | First option p50 / p95 |
| -------- | ------------------------------: | --------------: | ---------------------: |
| Before   |                         374,135 |  10.0 / 10.6 ms |         36.0 / 40.7 ms |
| After    |                         374,289 |  11.4 / 11.9 ms |         35.0 / 37.2 ms |

The paired fixture showed **154 additional startup bytes**, a 1.4 ms increase in median focus time and a 1.0 ms decrease in median time to the first option. Search results were already loaded on demand at the base revision. Opening now starts that fetch before React mounts the dialog. The input stays usable while the chunk is pending, including for Thai text. These results describe a local desktop fixture; production Next.js chunk sizes, mobile network latency and model response times were outside this measurement.
