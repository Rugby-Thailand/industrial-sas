# Stage 3 first-failure diagnostics — offline only

The finite live series remains stopped. Original `3a0d3f30` result, runtime receipt, failed ledger, released boundary, helper pins, runner, table and guard plan are unchanged. No retry, new ticket, backend request, app/build/server change or fixture action occurred. The root stop receipt SHA is `1933a037f8fae6d865fb966aba35692fec693c2707fc64db334530c70660d9d2`.

## Diagnostic change

The exact original `armSetupForeground` predicate and throw remain. Immediately before that throw, a synchronous snapshot records only:

- Planned spec/opening-index match; proof/armed/consumed flags and phase count.
- Own page/main-frame/current-record/closed flags, exact raw URL/origin/path equality and absence of URL credentials, as booleans only.
- Durable identity presence/equality, auth-closing, existing refusal/uncertainty counts and transport closure.

The snapshot reads Playwright's cached synchronous `url`, `mainFrame` and `isClosed` methods. It does not evaluate the page, query SDK state, await anything, change accounting or grant permission. A diagnostic read exception cannot replace the original rejection. Missing data is explicit null/false; equality alone is not an ownership proof.

One bounded timeline is keyed by the shared accounting state, so scoped contexts use the same sequence. Setup start, arm start/rejection and existing HTTP lifecycle callbacks receive an increasing sequence, `process.hrtime.bigint` elapsed milliseconds and `Date.now` wall milliseconds. Only static event/purpose/phase/error enums, booleans and counts are retained. The cap is 2,048 events with an explicit dropped count. This can establish observed ordering in a future separately reviewed run; it does not infer causality or recover missing timing from the old attempt.

Capture results retain `failureEvidence.primary` separately from `failureEvidence.localState` and `.close`, using exact allowlisted error enums and types. Unknown messages become `other-error`; raw messages/stacks stay in the existing private0600 receipt. Existing public `error` behavior, failure gates, closure attempts and sticky uncertainty remain. The final atomic setup route/foreground SDK correction is retained.

Five existing runtime helpers change only for diagnostics: document-budget, auth-drain, session, setup-execution and capture-owned-core. One new helper is setup-diagnostics. The proposed 37-helper closure is recorded separately in `setup-first-failure-diagnostics.json`; it does not update the stopped runner's 36 pins or authorize execution. The original HTTP/socket policy, final-send code, SDK observer, lifecycle, per-context/final drain permissions and teardown deadlines remain byte-identical.

## Original elapsed and power evidence

The original receipt spans **2026-11-07 13:22:21.593–13:37:30.624 +07**. A bounded local `pmset -g log` read covering 13:20–13:40 records Sleep at **13:22:26** with a reported duration of **902 seconds**, and DarkWake at **13:37:28**. The redacted artifact retains timestamps/event types and omits reasons/identifiers.

This establishes a local sleep interval during the attempt. It does not establish whether token timeout preceded the arm rejection, which original arm predicate failed, whether sleep caused the transport failure, or safe consumer closure. The original false closure flags and unknown historical tickets remain unchanged. No network request or cleanup call was used to investigate them.

## Offline evidence

The tests compare nineteen actual rejected arm cases against the stopped policy, including prior refusal/uncertainty, plus a valid arm control. Capture/verify outcomes, accounting and evaluation counts must match. Pure snapshots cover inaccessible/private flag combinations. Installed HTTP-handler tests exercise both timeout-before-arm and arm-before-timeout ordering without real network; the original final-proof valid/zero-send regressions remain.

A source-invariance test removes only the explicit diagnostic statements/properties/imports and compares normalized syntax kinds, literal values and ordered children for both full modules. It also checks unchanged transport/SDK/lifecycle/teardown code byte-for-byte. The first 293-case run passed 292; its sole failure was printer layout after removing an object property, not a policy difference. That original failed receipt is preserved. The second attempt remained red because Prettier intentionally preserved multiline object layout; the third included SourceFile raw-text metadata in the syntax comparison. Both failed receipts remain preserved. The final comparator excludes that metadata, retaining exact ordered syntax structure and literal values after removal of only explicit diagnostic additions.

Preserved originals, power history, separate diagnostic patch and source-order map are under `output/ui-loop/s3/offline-first-failure/`. No new capture result, stage score, fixture release or live permission is claimed. Guard auth admission and all twelve reserved shots remain CLOSED.

## Final validation

The focused 52-case phase and full **295-case Node suite** passed, including 28 new diagnostic cases and the unchanged fourteen final atomic proof/installed zero-send regressions. The full phase also passed five credential-free Chromium proofs, 106 caller tests, 68 navigation fixtures/inventory, normal full ESLint, owned Prettier and diff checks. No new build or typecheck is claimed. All 37 proposed helper bytes match the passing phase's immutable inputs, and all 911 production input hashes were checked before/after.

Passing full receipt: `output/ui-loop/s3/offline-setup-boundary/phases/checks-1794034983200/receipt.json`, SHA `fbb985da53ee7131650077aaf45a6ac8ba63bd0a50740031383bd4451fd1f2ab`. Focused receipt: `phases/first-failure-node-1794034973968/receipt.json`, SHA `45c0ce2d23b0b1a41a2ec9b8f9b76fe32e45f9ba1ac7fec6ccfc6280a9cc176d`. The accompanying JSON binds every red/green receipt, log and proposed helper hash.

Disposable offline resources closed normally. This does not change the historical failed attempt's unconfirmed consumer closure, incomplete delivery or false accounting flags. The stopped ledger remains failed with one attempt, and no live authorization exists.
