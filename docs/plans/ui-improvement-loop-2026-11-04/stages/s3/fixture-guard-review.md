# Stage 3 fixture guard correction

The root fixture window remains **closed**. This patch responds to the review of head `450d994a`; it does not authorize or execute the runtime pass. Production UI source still matches all 457 files in the unchanged-source baseline build.

## Concrete changes

- `session.mjs` creates all contexts through `createFencedContext`; service workers are blocked and context-wide HTTP/WebSocket handlers are installed before the first page. The callback receives no raw browser. Popups inherit the same context fences; supplemental contexts are read-only.
- Socket Actions, Events, admin authentication, component paths, unknown frames and unknown endpoints are refused. Only query/connection/user-auth frames and the three exactly validated business mutations may reach the local backend. Convex debug telemetry defaults false in the installed client and is not enabled by app source; no Event bypass was added.
- Browser HTTP app/backend write transports, method overrides, encoded API paths and automatic redirects are blocked. The only POST exceptions are the exact owned Clerk ticket sign-in, client bootstrap and owned-session token/touch lifecycle on the decoded TEST Clerk origin. Duplicate body fields and foreign sessions/organizations are refused. These auth deliveries also require complete response accounting; auth request bodies/tickets are never recorded.
- `commitBatch` requires one checked package with length/width/height exactly 1000 mm, quantity1, PALLET, exact owned product/lot, capacity1 and existing exact-measurement flags. The reservation pins Z1 zone `n57dsg23bxprqxhfc202aa9v3s8ep571`, location `kh7abbj0brj7h3fkc4cwzdxz7d8epb1f`, zone-local x/y/z0, rotation0 and absent support IDs. The list candidate and separate zone response are checked together; the entire zone must be measured and empty, with a 2000×2000 mm floor support at elevation0 and height3000 mm. Persisted unit and placement geometry are checked after completion.
- Delivery records distinguish held, forwarded, responded and abandoned-before-send. Duplicate paths, request IDs and socket request IDs cannot be delivered. `safeToRestore` requires complete mutation/auth response accounting, every owned browser/context closed and the proven owned Clerk session revoked. Disconnect, timeout, unknown response, send failure and refusal remain sticky; a late response does not clear uncertainty. Root still independently establishes quiescence and owns quarantine/restore.
- Manual reserved screenshots and their manifest are explicitly **presentation only**: no code submitted, no verification result asserted and no physical storage write claimed.

## Offline verification

`VITEST_MAX_WORKERS=1 node --test scripts/ui-loop/s3/runtime-guards.test.mjs`: **14 passed, 0 failed**, using pure guards and fake context/socket/HTTP objects. No browser launch, authentication, network or backend write. Tests cover both main/popup sockets, read-only contexts, fences before the first page, malformed/foreign requests, exact dimensions/destinations, persisted geometry, delivery accounting and uncertainty.

Seven changed helper modules pass `node --check`; scoped ESLint passes with zero warnings. Executing the runner without root window variables exits1 at the closed-window gate before `withSession`/authentication. Logs and machine-readable evidence: `output/ui-loop/s3/runtime-guards-negative-final.log`, `runtime-window-closed-negative.log`, `fixture-guard-evidence.json`.

The exact reviewed runtime and capture files remain in `output/ui-loop/s3/reviewed-450d994a/`, with SHA256 `eb6591920ffe5dd9b35fb67184d9671a5d411da035f181b17f5861728f0c1190` and `d84b365e63caeb94d333174d656aa970e8bbe275e6b444f31b941c2fa3af92b9` respectively. Prior captures, failed attempts and findings remain intact.

## First correction hashes (reviewed at 66c8a68a)

| File                      | SHA256                                                             |
| ------------------------- | ------------------------------------------------------------------ |
| `mutation-runtime.mjs`    | `0b31493e34d8dce6ca76b7d94bd40bc16cf8ca9a49a5f57c1dd0537e0cd4ac9d` |
| `reserved-captures.mjs`   | `4394e88f52c0719ec0cce72e542a969619d5c8a38631cd367791fe58c50ddbb2` |
| `runtime-guards.mjs`      | `beea0304986e97ebcbf16074e89fa853ef83dda3377543294bf98a64b4c3036a` |
| `runtime-guards.test.mjs` | `b4b4c1a1542d679b3a506affd6164d6bf5e38f10d4e651284e919b1c5cdf3af8` |
| `session.mjs`             | `cf233cc3d12a44ca2458d1f466fbe447eb6d92b75f657eb2765e01160ba83788` |

## Limits and execution boundary

Live compatibility of the new narrow Clerk/HTTP guards is **not yet verified**. A refused bootstrap or redirect must fail closed and be reported, never be widened silently. No new fixture mutation or auth session ran for this correction. The unchanged-source baseline still lacks the12 reserved/scanner shots; no full-stage or dual-auditor pass is claimed.

The proposed pass remains `node scripts/ui-loop/s3/mutation-runtime.mjs 0 en phone` with root's snapshot identity and exact Z1 selection. It creates at most one product, one batch, one unit and one reservation; root alone decides whether to open that snapshot window and performs cleanup verification. This child never exports/restores the backend.

## Second correction: workers and final delivery

Root's independent review of `66c8a68a` found that Playwright page/frame socket routing does not cover dedicated or Shared Worker sockets, and that an already held mutation could still release after an intervening refusal. The fixture window remains **closed**.

`installContextFence` now registers an init script before any page exists that replaces both Worker constructors with immutable throwing constructors in every page/frame realm. Attempts are reported to the shared refusal ledger. Service workers remain blocked by context options. No worker fallback or direct worker transport is permitted.

`accounting.forward` now rechecks refusal/uncertainty, session/transport closure and a live armed callback immediately before delivery. The mutation runner supplies `writesArmed && isLive()`, and the socket send closure independently checks live transport and shared accounting again. Held operations cannot release after refusal, uncertainty, disarm or closure.

Offline verification: **16 pure tests passed**, including hold → refusal/uncertainty/disarm/closure → release with zero sends, and an installed socket adapter test that refuses an Action before releasing the held mutation. **One actual Playwright Chromium test passed under the shared heavy lock**:16 Blob Worker/SharedWorker attempts across first page scripts, immediate about:blank iframes, srcdoc scripts and popups in two offline contexts;16 blocked,0 worker events,0 socket events,0 HTTP requests, no auth and no business writes. It closes only its own contexts/browser. These are actual adapter checks, not a claim about live Clerk compatibility.

Evidence is preserved in `output/ui-loop/s3/runtime-guards-review2-negative-final.log`, `runtime-guards-review2-browser.log`, and `fixture-guard-review2-evidence.json`. Exact prior reviewed helpers and hashes remain in `output/ui-loop/s3/reviewed-66c8a68a/`; first-review artifacts remain untouched. Audit group7's own waiting wrapper was withdrawn before any child started to prioritize this offline test; no active holder or other stage process was stopped.

| Current file                      | SHA256                                                             |
| --------------------------------- | ------------------------------------------------------------------ |
| `mutation-runtime.mjs`            | `c9eb2b71e376cb1756fdaa14cf8e05af983350a02402d2d4abab7f59ccb256ee` |
| `runtime-guards.mjs`              | `00aa4c3fdea78d52ce5b5a42a7c5baaa363fe7653977288abf1602083d0c4ffd` |
| `runtime-guards.test.mjs`         | `c59cd3e4da3ed02ef0278705a87929d89da1416cc120a90d0673e630c59bc221` |
| `runtime-guards.browser.test.mjs` | `8af21dacb996ab092361b742cd2600fc95f311e15dadeb50e21b9c01caf660ab` |
