# Stage 3 setup/fault and guard/footer offline boundary

Status: implementation and offline validation only. No live release. Production remains `bcdabcf366ba52216fcc6dadf9048a4b260fbbe8`, build `Y25a37TZriCUpCaMx-gY0`. No server switch, backend request, new Clerk ticket, business write, UI edit or fixture execution occurred in this boundary.

The accepted initial series is independently copied (not hardlinked) under `output/ui-loop/s3/loop-5/accepted-initial-boundary/`; its archive hash is `6a88c54abaf491d0c094382c231d5db05c6cebab52ec76bc4e0d2cddacc11f8f`. Original plans, runner, ledger and captures are retained. The copy preserves every accepted helper byte before proposed owned-helper changes. The root acceptance receipt hash is `6e798f4d599c2a032a37ea9f3ac8ba7c4309051523d7e4028aa75e0629a0320a`.

## Fixed setup/fault series

`setup-fault-series-plan.json` binds all 18 definitions, exact manifest definition hashes, resolved raw locale paths, fixture hash, ordered setup steps, local-state keys and foreground budgets. There are ten operations: eight ordinary pairs (8 shots each), then loading and error separately (4 each). Bootstrap plus one page/context per shot gives at most 9 contexts / 10 actual documents. The error operation alone consumes an extra exact catalogue-to-designated-product SPA phase per shot; its 5 contexts / 6 actual documents have 10 route phases. No reserved-resolved, manual or denied fixture definition is present.

| Operation | Definitions                             | Shots | Contexts / docs / route phases |
| --------- | --------------------------------------- | ----: | ------------------------------ |
| 1         | filters, product-batches                |     8 | 9 / 10 / 10                    |
| 2         | product-cancel, packing-filled          |     8 | 9 / 10 / 10                    |
| 3         | packing-measured, packing-review        |     8 | 9 / 10 / 10                    |
| 4         | batch-storage, batch-editor             |     8 | 9 / 10 / 10                    |
| 5         | destination-empty, product-actions      |     8 | 9 / 10 / 10                    |
| 6         | measurement-fields, storage-editor      |     8 | 9 / 10 / 10                    |
| 7         | stack-controls, product-batch-card      |     8 | 9 / 10 / 10                    |
| 8         | packing-dimensions, storage-coordinates |     8 | 9 / 10 / 10                    |
| 9         | loading                                 |     4 | 5 / 6 / 6                      |
| 10        | error                                   |     4 | 5 / 6 / 10                     |

The release flag is false. The runner rejects before state creation or preflight networking. The future state directory is fixed; its fsynced ledger records running before resources, binds the boundary/plan/fixture/source, and permanently stops on failed, incomplete, corrupt, repeated or out-of-order attempts. It never starts the next operation or resets a prior failure.

### Distinct proposed route/foreground permissions

The error route has a one-use arm immediately before the exact designated product link. Only the fixed final raw URL is permitted, with the same immutable document and exact owned SDK object references. It retains all auth caps and rejects reload/foreign query/session/frame/SDK replacement.

Five definitions open one foreground: Filters Sheet, Product Cancel Dialog, Packing Review Dialog, and BatchManager Storage/Edit Dialogs. Their initial query/hash must be absent. An init-script observer binds the exact pinned opener element, one trusted click, one native history push, the source-defined React disclosure key and history origin/index, and the exact visible caller title/slot. BatchManager uses its explicit source-defined draft scope and exact lot opener; the saved ARIA must also contain that lot. The resulting raw URL is bound once privately. A second push, unrelated/reencoded/duplicate key, new document, wrong title/slot, changed SDK identity or extra query/hash cannot acquire permission. Root correction `6a28f660` additionally passes both exact setup proofs into the final atomic SDK observation. Every other byte of the auth capture/verification tail remains checked against the accepted archive; the proposed route hook is an explicit diff before it. This is a new allowance for root inspection, not an inherited initial-series permission.

Source chain: `useBackDisclosure` creates `overlay${useId().replaceAll(":", "")}` and `foreground:${scope}`; `useWorkflowStep.enter` writes that single value `1` and its origin/index; `browser/history.updateBrowserQuery` pushes one incremented `appNavigationIndex`. Product and Packing use default disclosure scope; BatchManager supplies its own `useId` draft scope. No React fiber inspection or production instrumentation is used.

### Local state and faults

Product and packing draft keys are exact fixture/user/warehouse/product-scoped keys in the plan. Draft prestate must be absent; preferences retain their exact prestate. Every owned write/removal checks the last value. Cleanup restores only the attempt-owned last value, never calls clear and never deletes a preexisting draft. Conflicts and restore failures remain unsafe. Values stay inside the context; receipts expose only counts/flags. Guard remounts separately carry an attempt-nonce local lease in `window.name`; it rejects foreign/preexisting names and clears only its own unchanged value.

Loading substitutes only exact `workspace/current:readCurrent({})` subscription updates/failures. Error substitutes only exact `finishedGoods/workflow:getProduct` with the pinned warehouse/product args. Unknown or write-capable client frames are refused before simulation. Auth/control/unrelated query modifications, versions, journals and query removal remain intact. Captures require an observed matching subscription AND actual matched substitution. No business success is forged. Only the exact source-derived injected Convex Error is classified expected; every raw console error is retained privately, and other errors still fail.

## Separate guard/footer runner

`guard-footer-operation-plan.json` specifies six cases × four variants, one four-shot case per future operation. Actual Product Cancel and Packing Review use their caller DialogFooters. The global Product guard is reached only after the exact draft-key failure makes `dirty && storageWarning`; an ordinarily persisted draft is not evidence for that guard.

The pending seam is branded and bound to the same accounting instance. Only the exact current fixture's source-shaped `saveProduct` draft request and browser request-registry ID can be held once. No upstream send is exposed. Revalidation follows awaits; duplicates/refusal/uncertainty/closure reject. The local response is failure only; the actual caller settles its busy state. Terminal Confirm Create is never clicked. The suite exercises Tab/Shift+Tab/focus rectangles, Keep/Discard, explicit Close/Cancel then next Back, pending protection, origin locale/query/hash, Forward and full remount draft retention.

The guard route witness/driver and real-caller fixture are executable offline. Authenticated `withSession` deliberately does **not** admit the multi-route guard plan or expose its pending capability. That distinct auth/document integration still needs a narrow review before any future live guard operation; this bundle does not silently authorize it. Component results do not substitute for production caller captures.

## Preserved failures and limits

Original node attempts retain the mistaken throw-vs-false assertion and historical frozen-helper hash assertions. The old hashes now explicitly read the independent accepted archive; current proposed helper hashes are separately bound. Nothing retroactively changes old results.

The first two real-caller browser attempts failed because lease metadata compared object property order and incorrectly triggered storage failure after remount. The corrected identity compares exact `[area,key,intent]` triples and validates counters; the later eight-case receipt retains both earlier failures. These early red attempts have their original logs/artifacts; later phases additionally snapshot independent exact input bytes and verify all 911 production source inputs before/after.

Eight original credential-free caller PNG/ARIA pairs were inspected. Controls and focus rings are visible; pending Discard is disabled. Thai phone caller footers retain reversed visual versus DOM action order (Discard above Continue; Confirm above Back), an explicit finding. No production sizing, labels or behavior changed to hide it. The fixture uses real components/CSS but synthetic data/router/identity and local fonts: it is not full recorded-app typography, auth, final live caller coverage or a stage score. All twelve reserved-fixture shots remain closed; prior phone disabled-Confirm visibility limits remain unchanged.

The final offline caller trace also records a pending-focus limitation: Keep/Close on the global pending guard leaves `document.activeElement` at BODY while Save draft is disabled. That observation is retained, not counted as opener restoration. Normal Product Continue/Close and Packing native Back/Close explicitly assert restoration to their visible exact opener; those assertions pass. This is source-bound component evidence, not a live Next/Clerk reproduction, and no shared or caller production fix is included.

## Verification and review entry points

The committed `setup-guard-offline-evidence.json` binds every receipt, original log, failure and final pixel inspection. `setup-fault-boundary.json` binds all 36 imported runtime helpers: 17 retain accepted bytes, 9 have explicit proposed diffs, and 10 are new owned helpers. `document-diagnostics.mjs` is now explicitly changed by root correction `6a28f660`; its historical hash still verifies the accepted archive. The exact runner hash is recorded separately. The guard's four runner modules and finite plan are separately pinned. The review requires no new delegated agent.

The preserved `66a494bc` helper boundary passed all 253 Node cases, five disposable Chromium tests (including 17 finite foreground variants), 106 relevant Product/FinishedGoodsTaskBack/ForegroundOrdering tests, and all 68 navigation fixtures plus exact inventory. That checks phase retained its overall red result because ESLint caught a fixture render-time document mutation. The final phase moved the fixture's language/theme update into a layout effect, passed the eight actual caller cases plus two full setup capture-core proofs again, passed normal full ESLint and owned formatting/diff checks, and verified 1,195 files with the pinned Bun 1.4.3 / TypeScript 7.0.2 checker. Existing recorded generated types were used; no typegen or production build ran. No helper permission semantics changed for that fixture-only correction.

The final caller receipt is `output/ui-loop/s3/offline-setup-boundary/guard-callers-1794029892937/receipt.json`; its original PNG/ARIA pairs and `pixel-inspection.json` are retained together. All contexts, disposable HTTP servers and owned local state closed. `consumersClosed=true` refers to those current owned resources, not historical unknown-ticket revocation. No live setup state exists and no TEST ticket or backend request was made. Review is the next step; both live series and guard operations remain unreleased.

## Final atomic proof correction

Root reproduced a gap on `66a494bc`: after route verification, replacing only the active `Clerk.session` object with a same-ID object left the old final SDK check true while the actual setup route proof was false. This was an isolated Node VM reproduction, not a live impact claim. Root commit `6a28f6600b52a4b306910f14d137889bec29b767` now passes the exact record's route and foreground proofs into `observeOwnedSdk`. Their existing browser-local observers run synchronously alongside the SDK/token reference check; the foreground result must equal `expectedUrl`. No new await, endpoint or permission shape is introduced.

`setup-final-proof.test.mjs` preserves root's ten real-policy/real-observer VM regressions and adds four installed-context-handler cases, each with a valid control. For token and session-touch requests under both route and foreground ownership, replacing the active reference at final SDK observation must cause zero `route.fetch`, zero fulfillment and zero auth/business deliveries, with a confirmed abort and sticky existing refusal/uncertainty. Controls must fetch and fulfill exactly once with a responded auth delivery. These are fake identity/transport tests with actual policy/handler code, not live Clerk proof.

Original `66a494bc` review/evidence/false-release boundary and root's original red reproduction are independently preserved read-only under `output/ui-loop/s3/offline-setup-boundary/correction-6a28f660/`. A separate `final-proof-correction.patch` and source-chain supplement bind the correction. The original source-chain and accepted initial-series artifacts remain untouched. Current validation receipts and exact transitive hashes are recorded in the refreshed evidence JSON; no earlier passing receipt is relabeled as validation of the correction.

Current correction validation passed: **267 Node tests**, including the ten actual-policy/observer cases and four installed-handler control/negative pairs; **six credential-free Chromium proofs** across the five-adapter phase and one SDK-reference phase; **106 caller Vitest cases**; **68 navigation fixtures** and inventory; full normal ESLint, owned Prettier and diff checks. The first updated Node run remains red at 266/267 because one capture-function hash still expected the pre-correction source; its original receipt/log are retained. The corrected test asserts both the exact new hash and the historical hash after removing only the two exact proof arguments. No proof check was relaxed.

Passing full-check receipt: `output/ui-loop/s3/offline-setup-boundary/phases/checks-1794031919229/receipt.json` (`7701e860e209e52d1e1c04d6f2b05f295d750dbde5de37f8249258e9766ef5b8`). Additional SDK Chromium receipt: `output/ui-loop/s3/offline-setup-boundary/phases/sdk-browser-1794032202440/receipt.json` (`c3eb8ec09291360ac6d0bb16282448b3632d1a937b3f8ffedb55e2e61357f848`), zero requests, valid control true and replaced-session proof false. All current 36 helper bytes match the passing full-check input snapshot; only the offline phase selector was subsequently extended for that final SDK test. Both phases preserve input snapshots and verify all 911 production source inputs before/after.

No new build or typecheck is claimed for this helper/test-only correction. Prior caller PNGs and their limitations remain historical evidence; this correction generated no new authenticated pixels. Current owned browser contexts and disposable servers are closed, `consumersClosed=true`, setup state remains absent, guard auth admission unavailable, and all reserved windows CLOSED. The refreshed false-release boundary is ready for root inspection; no live execution is released.
