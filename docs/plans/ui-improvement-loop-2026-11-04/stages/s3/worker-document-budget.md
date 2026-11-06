# Stage3 offline Worker and compatibility-document refinement

This follows the separately committed 77-test SDK schema boundary `dea0a8c5`. No real auth, fixture, production frontend or backend change is part of this refinement. Prior failed probes/refusals and historical unknown tickets remain unchanged. The recorded loop1 production source remains `585262daa9bf314b2baf1e3a135c87afd05f2367`, build `Sj8B06ynG0pYehEEg2v5z`.

## Worker feature availability

The installed context fence defines Worker and SharedWorker as own, nonconfigurable, nonwritable globals whose value is undefined, before page scripts in every document/frame. Service workers remain blocked at context creation. All existing HTTP and WebSocket transport fences remain installed. There is no Worker name, Blob, token or socket exception and no Worker realm is created by this approach.

Pinned public clerk-js6.41.0 (body SHA256 `7bd4ad8268ab4ccd9230bd2604d772b9a33c84bcdcec94093c31eda7690d44e3`) checks Worker availability at the pretty derivative lines4151–4154, and selects ordinary global timers at4177–4184 when no Worker exists. This supports the fallback choice; it does not establish the cause of any historical refusal. Attempting direct construction now fails because undefined is not a constructor. The SDK availability check does not manufacture a refusal.

## Compatibility operation only

`document-budget.mjs` has a fixed two-document plan on one explicitly owned page: `/th/sign-in`, followed by `/th/finished-goods`, at the exact configured app origin. Every new JavaScript document receives an immutable per-document identity before app scripts and an admission promise. Admission checks the actual Playwright binding source page/main frame and current URL against the init script's initial origin/path and the next plan entry. HTTP handshake redirects do not execute init scripts and cannot consume or expand the document plan.

One exact environment touch is allowed per admitted document. No allowance is granted to another context/page, a popup, subframe, blank document, changed origin/path, unexpected order or reload beyond the plan. Same-document history changes do not admit a new document or reset its cap. The request's frame and immutable document identity are checked when acquiring an allowance, then again after asynchronous cookie lookup immediately before delivery. A stale document, duplicate touch, refusal, uncertainty or teardown prevents delivery. Concurrent touches have a single final-send winner. Sign-in remains once per attempt with the existing exact ticket/SDK metadata. No POST redirect is followed; auth writes remain separate from business-mutation accounting.

This is not a capture budget. The six-shot focus runner currently creates six additional contexts/documents, and the adapted capture runner creates contexts per requested variant. Neither has document admission for those pages and neither is released to run. A subsequent reviewed operation plan must enumerate their contexts/documents, preferably reusing an owned page where practical; this change does not infer or grant that expansion.

## Evidence and limits

The auth-free suite passes89 tests in `output/ui-loop/s3/loop-1/worker-document-all-attempt-3.log`, including installed-adapter document replacement during cookie lookup, subframe refusal, duplicate/concurrent touch limits, and all existing auth schema, redirect, asset, socket, read-fault and teardown negatives. The fair-slot Chromium phase passed2 tests: 16 Worker/SharedWorker constructor/immutability checks across two contexts (main, immediate iframe, srcdoc and popup), zero worker/service-worker/socket/HTTP events, and a separate disposable GET-only server proving two committed documents and refusal of a third reload. The latter consumes test allowances directly and delivers no real auth writes. Chromium evidence and helper hashes are recorded in `worker-document-evidence.json` alongside this document, with an identical copy at `output/ui-loop/s3/loop-1/worker-document-evidence.json`. No live compatibility, session cleanup success, six-shot focus proof or stage gate is claimed by offline tests.
