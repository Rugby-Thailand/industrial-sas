# Stage 3 finite initial-state series — review bundle

Live execution is **not released**. Production source remains `bcdabcf366ba52216fcc6dadf9048a4b260fbbe8`, integrated main `786ac6f30ca92f26b7a8f721a0bba20d4e11e6fe`, build `Y25a37TZriCUpCaMx-gY0`. The completed units/cards operation is consumed and is not repeated here. Catalogue/new are included because their previous calibration used older source.

## Fixed table

| Batch | Exact manifest definitions                 | Shots | Maximum contexts / actual documents / route phases |
| ----- | ------------------------------------------ | ----- | -------------------------------------------------- |
| 1     | `fg-catalogue`, `fg-new`                   | 8     | 9 / 10 / 10                                        |
| 2     | `fg-empty`, `fg-product`                   | 8     | 9 / 10 / 10                                        |
| 3     | `fg-packing`, `fg-batch-draft`             | 8     | 9 / 10 / 10                                        |
| 4     | `fg-batch-created`, `fg-pallet-unmeasured` | 8     | 9 / 10 / 10                                        |
| 5     | `fg-pallet-ready`, `fg-pallet-stored`      | 8     | 9 / 10 / 10                                        |
| 6     | `fg-pallet-reserved`, `fg-measurement`     | 8     | 9 / 10 / 10                                        |
| 7     | `fg-storage`, `fg-move`                    | 8     | 9 / 10 / 10                                        |
| 8     | `fg-stack`, `fg-pallet-stored-resolved`    | 8     | 9 / 10 / 10                                        |
| 9     | `fg-move-editor`                           | 4     | 5 / 6 / 6                                          |

All definitions use TH/light and EN/dark, 390×844 DPR2 and 1440×900 DPR1. Each batch has one owned bootstrap ticket/session and one exact context/page per shot. It is one fair phase per batch, with the heavy lock released between batches. The proposed command is `python3 /tmp/industrial-ui-heavy.py node scripts/ui-loop/s3/initial-series-runtime.mjs 5 N`, where `N` must be the next fixed batch number; it is not an arbitrary screen list. The current release flag prevents live execution.

The immutable `initial-state-series-plan.json` pins the manifest, fixture, exact ID hashes and locale-path hashes. Its SHA256 is `f0fdb7f00150e56d7a4e36cfea4cbc291842005c04a3ccf4d5b79d405fe93bdd`. Exact resolved initial URLs are retained privately at `output/ui-loop/s3/loop-5/initial-series/resolved-initial-urls.json` (0600, business record identifiers only). No query normalization, wildcard or re-encoding is accepted.

Stored-unavailable, reserved-unavailable and move-unavailable remain blocked evidence. A read-only check of the existing saved ARIA snapshot requires their unavailable warning. Reserved-unavailable also requires Confirm stored to be disabled. This happens after the capture closes its context, adds no page call or interaction, and makes a missing blocked state fail the batch. ARIA state is not itself proof that every warning fits inside the captured viewport; actual pixels still require inspection.

## Reused behavior and durable stop

The existing exact-entry allocator, document factory, capture core and scoped drains accept the authenticated fixed batch plan. No helper is created per pair. The private document core is byte-identical, including exact URL equality, immutable document/SDK checks, phase ownership and final-send validation. Twenty existing transitive helpers remain byte-identical, including HTTP/WS/worker/LNA/auth/cleanup policies and the compiled cache-action binding.

`initial-series-ledger.mjs` records the running batch durably before preflight or ticket creation. An exclusive marker prevents competing attempts. State binds source/build, manifest, fixture, table and runtime-boundary hashes. Completion requires the current attempt's full successful capture/cleanup receipt, exact batch and roles, all responded deliveries, closed accounting and valid blocked-state evidence. A failed preflight, operation, cleanup or receipt stops the whole series. An interrupted process leaves running state/marker, preventing retry or advancement; there is no automatic reset/recovery path. The runner never launches the next batch itself.

The series performs no setup clicks, local draft edits, read faults, extra navigation, reload, popup/subframe admission, business delivery, additional ticket within a batch or retry. A failure stops the remaining series. Twelve reserved-fixture shots remain CLOSED: `fg-pallet-reserved-resolved`, `fg-destination-manual` and `fg-destination-denied` are excluded.

## Separate caller work

`guard-footer-runtime-preparation.json` describes exact future routes, phase/document ceilings, actual targets and existing literal caller regressions. It is not executable admission and is outside this series.

Source inspection distinguishes Product Cancel and Packing Review's caller-owned `DialogFooter` from `NavigationGuardProvider`. Finished-goods callers do not directly use `ConfirmDialog`. ProductScreen's dirty global navigation guard requires recovery-unavailable local draft state (`dirty && storageWarning`), while pending registration uses `busy`. Normal persisted draft screenshots must not be relabelled as global guard coverage. The proposed exact-key browser storage failure and unsent pending-write hold require separate review; neither is implemented or released here. No successful physical write/completion claim is made.

The offline checks exercise all 68 exact entries, foreign/reencoded IDs and queries, duplicate roles/batches, document reloads, one-session claims, scoped ceilings, first-failure stop, durable process interruption and blocked-state evidence. Credential-free Chromium uses a disposable local server for batch 2's query/ID paths and batch 9's smaller ceiling; it establishes adapter behavior, not application pixels or real authentication. Default compatibility/focus/calibration/units/cards regressions remain separate evidence. Final receipts and hashes are in `initial-series-offline-result.json`.
