# Offline Clerk cache action, token metadata and consumption binding

Prepared under root's explicit offline authorization after the failed compatibility receipt1793980782498. No new auth ticket, cleanup retry, fixture write or production-source change accompanies this boundary. The earlier failed receipt, ticket uncertainty and historical unknown receipts remain unchanged. Probe pins deliberately still name the previous reviewed helper boundary, so this change is not executable auth release.

## Exact source and recorded-build binding

Installed `@clerk/nextjs` ClerkProvider registers `onBeforeSetActive` and invokes `invalidateCacheAction`. The installed server action only deletes a synthetic Clerk cache cookie. The recorded loop1 build `Sj8B06ynG0pYehEEg2v5z` has one node action exported as `invalidateCacheAction`, with57 workers. The helper verifies the complete manifest hash, exported name/source filename, action-ID hash, complete compiled chunk hash and the compiled cookie-only function/registration. It never executes the compiled server code or prints the manifest/action ID/encryption key.

- Manifest SHA256: `f7b2147bf4e5bacdebebf87056d008757f0c70d249fc4213ed1facd18cf08710`
- Compiled server chunk2318 SHA256: `e357259209bcfc934a64e1fc7fd0df481970c0b114a64fb7e19b5cf43823e825`
- Action-ID SHA256: `5ee37b45d8a082e8625b6d4774615af94c238d11d25921841b7b50e4312801f5`

The installed Next16.4.1 server-action reducer uses POST with `Next-Action`, `Accept: text/x-component`, router-state tree and the result of `encodeReply(actionArgs)`. An offline test invokes that installed encoder with zero args: the result is exactly the string `[]`. An inert webpack-loader shim prevents chunk loading; zero chunks are loaded. The first bare import failed because Node has no webpack runtime, and that failed inspection remains in the tool history. Next's installed data-security guide confirms that action IDs are build-specific and exported actions remain callable POST endpoints; the harness therefore binds the complete reviewed action, not just a header's presence.

## Cache write schema

Only POST to the exact app origin and `/th/sign-in`, with no credentials/fragment, is eligible. The request must come from the explicitly owned main sign-in document; its exact current URL/query is compared privately to the request URL at capture and again before delivery. The existing two-document compatibility budget is unchanged. A consumed environment-touch allowance does not prevent independent document identity checks for cache/token requests, and those checks cannot reset the touch cap.

The action header must match the pinned reviewed action, body must be exactly `[]`, Origin must equal the app base, Accept must be exactly `text/x-component`, and content type must be text/plain with optional UTF-8 charset. The required router tree is bounded JSON rooted at the empty root segment. Optional next-url must match the owned current path or path/query. Duplicate query keys, method overrides, foreign actions/URLs/documents, arbitrary args and a second cache delivery are denied. The one attempt-wide cap and live refusal/uncertainty/closing checks run again at final delivery. The response must be200 RSC without Location or action-redirect headers. Redirects are never followed. This is accounted as `auth-cache-write`, separately from zero business mutations.

## Session-token schema

Pinned public clerk-js6.41.0, pretty lines7990–8020, builds ordinary `/tokens` with organizationId plus optional tabState. `rw` at4222 checks document.hasFocus; otherwise the SDK uses document visibility. Token.create10733–10743 POSTs the body and transport13680–13740 snake-cases the form keys.

The exact returned owned session `/tokens` endpoint permits only exact owned organization_id plus optional tab_state=`focused|visible|hidden`. When present, that state must equal a private snapshot of the owned main document's focus/visibility and still match at final delivery. Unknown/unreliable state cannot authorize a supplied value. The `/tokens/convex` template endpoint permits only an empty body. Unknown keys, duplicate fields, foreign sessions/orgs, token, force_origin, debug and expired_token remain denied. The earlier redacted key is not retroactively labelled tab_state.

Safe diagnostics expose only action-ID-match, empty-args-match, query-match booleans, the fixed auth purpose and a static tab-state enum. They never output request URL/query values, raw headers/body or credentials.

## Confirmed consumption is distinct from revocation

Clerk documents that a sign-in token can be used only once ([frontend errors](https://clerk.com/docs/guides/development/errors/frontend-api#signintokenalreadyused)); its [revoke method](https://clerk.com/docs/reference/backend/sign-in-tokens/revoke-sign-in-token) promises a revoked object. The installed backend SDK exposes create/revoke but no get method. A revoke failure therefore remains unconfirmed and does not imply consumption.

For a new attempt only, the lifecycle adapter privately binds one exact current-ticket request to a fresh request nonce before delivery. A200 sign-in response with status complete and a created_session_id confirms consumption only when it matches that exact request handle/current ticket. The private0600 receipt records the request/response/session binding before browser fulfillment. No token or URL is persisted. A response persistence failure withholds fulfillment, retains the returned session identity in memory for cleanup and leaves uncertainty sticky.

Cleanup accepts consumption as its explicit basis only after the exact corresponding session is revoked and verified by readback. It records `consumed-confirmed-and-session-revoked`; it does not invent a revoked ticket response or rewrite the initial pending status. The public report carries separate consumption/cleanup booleans. Incomplete, failed, duplicate, foreign or missing response ownership cannot use this alternative; existing exact ticket revoke and session cleanup paths remain, with uncertainty on failure. Old receipts are never loaded for reclassification.

## Validation

All104 auth-free Node tests pass in `output/ui-loop/s3/loop-1/cache-consumption-all-attempt-2.log`. They include installed-adapter positive/negative cache rules, final-send races and concurrent duplicate cap, tab-state changes, actual Next encoding, recorded-build binding, exact response persistence before fulfillment, persistence failure with session retention, consumption nonce/session tampering and failed readback. Original failed test attempts are preserved. Scoped ESLint passes. The original frozen f8131543 Chromium phase passed2/2 (`cache-document-browser-final.log`) and is pinned separately below; no live compatibility result is claimed.

## Persistent receipt failure correction after the pinned boundary

Root identified that the original `close()` could throw on its first receipt save before it reached any SDK cleanup call. The original f8131543 boundary,104-test log and2-test Chromium proof remain separately pinned in `cache-consumption-evidence-f8131543.json`.

The correction makes every receipt persistence error sticky in memory. During cleanup, persistence failures are collected as `receipt/PersistenceUnconfirmed` and cannot skip the exact in-memory-owned session revoke, session readback or applicable ticket cleanup. Consumption-based cleanup is ineligible after any persistence failure. The public consumption-cleanup verifier also rejects a persisted failure flag. No SDK ownership rules, endpoint/method allowance or remote transport timeout changes.

The regression replaces the private test-receipt directory with a regular file so **every** subsequent write fails. It covers failure beginning at response persistence and at cleanup after an earlier durable response. Before the correction, the real cleanup adapter made zero SDK calls (`persistent-cleanup-red-actual.log`). Afterward it attempts the exact fake session revoke/readback and ticket revoke in both cases, returns PersistenceUnconfirmed, and remains unsafe (`persistent-cleanup-green.log`). The earlier test-import failure is separately retained in `persistent-cleanup-red.log`; it is not counted as the demonstrated regression. Full auth-free suite results are in `persistent-cleanup-all-final.log`. No real auth or cleanup retry occurred.

## Explicit capabilities after the fresh diagnostic attempt

The diagnostics-only attempt `1793984384020` is preserved in `refusal-diagnostic-probe-result.json`. It identified this attempt's cache request as raw-equal to the admitted initial URL; the current same document had removed only `__clerk_ticket`. It also observed the `token` field and `sessionMinter=true`. Its active-session-only token comparison was inconclusive. None of those findings reclassifies earlier redacted attempts.

Root explicitly authorized two narrow capabilities after inspecting this evidence:

- Cache action: retain the exact-current-URL case. Alternatively, the request must equal the admitted initial URL **raw**, whose one ticket exactly equals this attempt's private ticket. The current same document must have the same origin/path, no credentials/fragment/duplicate keys, and differ only by removal of that ticket. All remaining decoded query keys/values must match. The owned document/frame/token, reviewed action/body/headers, max-one cap, sticky accounting and final-send checks still apply.
- SDK token: the exact owned `/tokens` endpoint may additionally carry `token` only after the complete created-session response has been durably persisted. The browser must find one unique `Clerk.client.sessions` entry with that exact ID, matching organization and token, while `sessionMinter===true`, document identity/URL and tab state remain bound. `force_origin`, `debug`, `expired_token`, duplicate/unknown fields and template-body expansion remain denied. Requests without `token` keep the earlier behavior.

Pinned SDK lines15073–15179 select the target from `client.sessions`, invoke onBeforeSetActive, then request `c.getToken()` before publishing `Clerk.session`. Lines7990–8027 construct the token body; rw4222 supplies focus state. The capability therefore does not depend on active-pointer publication. A private per-document closure retains only references to the SDK objects/collection/getter/configuration. Browser proof returns booleans, never token values. Final verification independently re-reads the SDK state and checks the retained references immediately before the existing permission/accounting/send boundary. Replaced bindings, even with identical data, are rejected.

The first completed Chromium phase preceded only an added static auth-delivery capability label; its original log remains. The final phase reran all three Chromium checks against the final helpers. `auth-capabilities-boundary.json` pins the116 passing Node tests,3 passing actual Chromium tests, scoped lint and helper hashes. Chromium uses fake SDK objects and a disposable local GET-only document fixture; no Clerk/backend/business calls. All live-probe pins are committed separately after this implementation boundary.

## Exact owned-session touch amendment

The next source-defined capability is based on pinned SDK `_touchPost` at pretty7597–7620, setActive15113–15141 and `#e2`16359–16364. It does not identify the earlier redacted field. Only POST to the exact TEST-origin `/v1/client/sessions/<durable-created-session>/touch` is considered. The unique form keys are `active_organization_id` and optional `intent`. Organization must equal the expected fixture organization and the unique owned `Clerk.client.sessions` entry's `lastActiveOrganizationId`. Intent is absent or exactly `select_org`, `select_session`, or `focus`; unknown, empty and duplicate intent are denied.

Each admitted main document has a separate one-delivery slot for each allowed intent and the absent-intent case. Capture and final-send checks require the same owned frame/document token/current URL, durable session ID, unique SDK session and organization. The SDK object reference check is repeated immediately before sending. Session touch does not require token minting configuration or a lastActiveToken object; the stricter existing token capability remains unchanged. The final synchronous consumption of the document/intent slot prevents concurrent duplicates. Refusal, uncertainty, closing and disconnection keep their existing sticky behavior.

Session touches are recorded as `session-touch` AUTH WRITEs, never business writes. Existing one-sign-in, one-cache-action and one-environment-touch-per-document limits are unchanged. The compatibility plan still admits at most two documents. No-intent compatibility now requires the same explicit organization and SDK/document binding; the old empty-body test fixture was replaced with a bound request while retaining its timeout/response-accounting assertion. Source-defined static diagnostic key `intent` and its three-value enum expose no other values. Private lifecycle, consumption persistence and exact cleanup ownership are unchanged.
