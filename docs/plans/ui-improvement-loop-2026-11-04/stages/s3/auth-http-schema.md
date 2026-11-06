# Stage3 exact TEST SDK bootstrap schema (offline boundary)

No real auth was executed for this change. Production source585262da and build Sj8B06ynG0pYehEEg2v5z remain unchanged. Root explicitly authorized the environment touch as an auth write, not a read override. This boundary retains the original Worker blocker and attempt-wide environment cap; the subsequently requested unavailable-Worker/two-document refinement is separate and not yet implemented here.

## Source chain

The anonymously downloaded public clerk-js6.41.0 entry point exactly matches the already approved body SHA256 `7bd4ad8268ab4ccd9230bd2604d772b9a33c84bcdcec94093c31eda7690d44e3`. Receipt: `output/ui-loop/s3/loop-1/vendor/source-receipt.json`. The pretty file is a formatting-only derivative for inspection, never executed. Its relevant lines:

- Environment.fetch6357–6359 chooses `_basePatch({})` when touch=true. Development bootstrap16190–16200 sets touch=true on a non-accounts app host. `_basePatch`2656 and `_baseMutate`2600 preserve PATCH with absent body.
- fapiClient13618–13637 adds exact API version2026-08-20, JS version6.41.0 and `_method` for non-GET/non-POST. Transport13682–13746 serializes no body for absent body, sets form content type, and carries PATCH as POST.
- SignIn.create8467–8491 adds navigator.language locale (tq1752) and Intl resolved timezone (nH8371) before `_basePost`. Ticket method9706–9708 supplies strategy=ticket and the ticket. No captcha/other-strategy fields are admitted by the harness.
- Development browser hook12151–12155 adds `__clerk_db_jwt` via sf11753–11758. Cookie reader12106–12116 prefers the configured suffixed cookie, then legacy name. Installed shared getCookieSuffix(keys.js200) derives that suffix from the configured TEST publishable key. The harness passively reads those exact names from the same request context's app cookie jar; it never forwards/replaces cookies manually.

## Exact admitted writes

All writes require the configured exact HTTPS TEST Clerk origin, canonical endpoint, no URL credentials/fragment, form content type, unique query/body keys and pinned SDK version keys. Unknown query keys are rejected. Optional `__clerk_db_jwt` must equal the same request context's uniquely scoped configured app cookie (maximum4096 characters); absence is allowed when the SDK has no development token. No token value is logged.

| Endpoint | Method/query | Body | Ownership/cap at this boundary |
| --- | --- | --- | --- |
| `/v1/environment` | POST; exactly one `_method=PATCH` plus pinned SDK metadata | Exactly absent/null/empty serialized body | Auth write; at most one delivery per attempt at this boundary |
| `/v1/client/sign_ins` | POST; no override | Exact current-owned ticket and strategy=ticket; optional locale/timezone must exactly equal actual pre-navigation blank-page navigator/Intl values | One delivery per owned ticket attempt |
| Existing client/session lifecycle | POST; no override | Existing empty client initialization or exact owned organization fields | Existing known session identity and endpoint restrictions preserved |

Override headers/body are always refused. All other query overrides, including environment GET/DELETE and overrides on other endpoints, remain refused. The final delivery boundary revalidates the schema and checks live refusal, uncertainty, closing and closed state after asynchronous cookie lookup. The cap is consumed immediately before route.fetch; failure/timeout cannot retry. POST redirects are never followed. Auth deliveries remain distinct from business-mutation accounting (zero in these offline tests). Existing exact ticket/session revoke/readback and sticky cleanup limits remain unchanged.

## Diagnostics and validation

Refused HTTP diagnostics emit only normalized content-type category, sorted static field-key names (unknown keys redacted), body/query duplicate flags, override location/key and enumerated method, and exactTicketMatches/expectedStrategy/knownOrgMatches booleans. No URLs, values, tokens, cookie/auth headers or IDs are emitted. Auth write delivery diagnostics name only the fixed purpose and POST/PATCH enum.

All77 auth-free tests passed in `output/ui-loop/s3/loop-1/auth-http-all-attempt-2.log`. They include installed-adapter positive touch/sign-in accounting; duplicates/version/path/origin/MIME/cookie-scope/metadata negatives; one-delivery caps; refusal/uncertainty/closure during cookie lookup delivering zero; timeout/redirect refusal; existing mutation/Worker/read-fault/teardown safeguards; and diagnostic redaction. Earlier diagnostic expectation failures, one test syntax error and incomplete fake SDK fixtures are preserved in their original logs, not counted as passes. Scoped ESLint and diff checks passed. No live compatibility or complete cleanup is claimed.

Root subsequently requested immutable unavailable Worker/SharedWorker globals and one environment touch per explicitly admitted main-frame app document, with a compatibility-only total budget2. Those are the next separate boundary, including actual offline Chromium verification. Six-shot/capture budgets are not broadened automatically.
