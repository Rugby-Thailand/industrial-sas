# Recorded build binding after the baseline boundary

Baseline source/build preservation is recorded in `frozen-boundary.json` (commit 5bc4cb6f). All 457 production files matched captured commit 435651050dedb02cde4a00505da8bc1dfe248d25. An independent, read-only copy of all 653 build files was verified without hardlinks or symlinks. The original `.next-loop` is retained; new builds use `output/ui-loop/s3/loop-N/app-build`.

`recorded-build.mjs` checks the baseline against the immutable source bundle and both original and preserved build files. Other loops check their own live source and distinct build. Before browser authentication, the mutation/focus/capture adapters require port 3173 to serve a build-specific `_buildManifest.js` matching the recorded artifact. A failed or absent server refuses execution. On 2026-11-06 the first static check refused with ECONNREFUSED; it did not authenticate or mutate anything.

`node scripts/ui-loop/s3/serve-recorded.mjs 0` starts only the existing baseline frontend on 3173, failing if that port is occupied. It records its owned process IDs and forwards cleanup signals only to its child. Root must coordinate switching away from any current Stage3 loop server before its snapshot window. No backend lifecycle is included.

The mutation runner remains gated by the root snapshot-window variables and exact Z1 designation. Its mutation payload, final-send checks, Worker blockers, session closure and response accounting are unchanged from b20fc86e. Only source/build selection and provenance changed. Baseline translations are read from the bundle. The report now distinguishes runner commit from production source commit. All 16 offline guard negatives passed after this adaptation; live auth compatibility and restored-fixture execution remain unverified. Fixture window CLOSED.

Current hashes:

- `mutation-runtime.mjs`: b546a1d528b4e53684b23d92f72bc67fea7c5768dff3dbf97e0729a48090b284
- `runtime-guards.mjs`: 00aa4c3fdea78d52ce5b5a42a7c5baaa363fe7653977288abf1602083d0c4ffd (unchanged)
- `recorded-build.mjs`: c7a48821a8bc938b8f9c4bf5cf59f7e848d33e8fed0616ae237426291c63d2c5
- `serve-recorded.mjs`: e1648d9a8a7603d901a7d7c955a1f192dfe35d5489a004321428725151434d07

Original baseline prompts and audit receipts remain untouched. Group10's receipt records original, mapped and effective prompt hashes and the bundle identity. Exclusive bundle access is a binding auditor instruction and CWD restriction; the CLI read-only sandbox is not an OS-level read jail. No claim of stronger filesystem isolation is made. Missing12 baseline captures remain incomplete and must be added as separately hashed evidence after an authorized root fixture window, without modifying the original frozen bundle.

## Default binding correction

Root requested Next default binding because IPv4-only binding can fail the localized rewrite. The helper now omits `--hostname`, passes the recorded dist directory relative to the project as required by Next, and the pre-auth verifier requires `/en/sign-in` HTTP 200 with HTML after matching the build asset. The first default-binding attempt failed because an absolute distDir was incorrectly supplied; its log is retained. The corrected baseline launch passed both checks at 2026-11-06T12:37:13.313Z, with no authentication or fixture writes (`loop-0/default-binding-proof.json`). Baseline owner/app PIDs were 50060/50196.

Updated helper hashes:

- `recorded-build.mjs`: 93c1a0dfe13974011787efb2e7344d74d58747edc7e3d0c1fa4ac428a623d5c0
- `serve-recorded.mjs`: 5bcf889d3f45670263c993673959474642e5011b8986123661a8bad3aed489c7

## Loop1 fenced sign-in failures

The loop1 production build passed (source585262da, build `Sj8B06ynG0pYehEEg2v5z`), and only verified baseline helper50060/app50196 were stopped. Loop1 helper73941/app74019 now serves3173. Both the build asset and unauthenticated `/en/sign-in` check passed; those GETs do not exercise browser document handshake behavior.

The six-shot focus attempt failed before reaching UI, with no focus captures. A subsequent bounded diagnostic probe also failed: browser document GET `/th/sign-in` returned307; the fence refused it before any browser auth delivery or application mutation. A ticket-free GET with document headers reproduced307 to the TEST Clerk `/v1/client/handshake` endpoint. Installed Clerk backend source implements that document handshake. The current HTTP guard rejects all redirects, including this required auth lifecycle; permission rules are not changed by the diagnostic patch.

Both failed attempts reported `OwnershipUnconfirmed`; neither establishes session closure or safe restoration. The original helper did not retain ticket IDs. Read-only Clerk reconciliation inspected923 sessions across10pages without status filtering: no sessions were created during either exact failed execution interval. A ±60s padded first window includes one already-revoked session created after that attempt had ended; time proximity does not prove ownership and it was untouched. Exact ticket identities/status remain unknown. No session or ticket was revoked by reconciliation. Further authenticated attempts are on hold; fixture window remains CLOSED.

Evidence: `loop-1/focus-runtime.log`, `auth-probe-attempt-1.log`, `auth-reconciliation-1.json`, `unauthenticated-redirect.json`. The new diagnostics expose only categorized origin, method, allowlisted path segments, phase and status; queries, request bodies, identifiers, headers and raw errors are omitted. All17 offline guard cases pass, including installed-adapter diagnostic redaction. No allow rule, final-send condition, Worker blocker or restoration criterion changed. These helper changes do not alter the recorded frontend source/build boundary.

## Future owned auth lifecycle receipts

`auth-lifecycle.mjs` now records returned ticket IDs and delivery state in a private0700 directory with0600 per-attempt files before navigation receives the token. It stores no token, URL, cookie or API key. Cleanup revokes only that returned ticket and the session identified by the owned sign-in response, then requires an exact-ID revoked-session readback. Missing identities, timeouts, stale readbacks or token-revoke refusal remain failures; expiry/consumption is never inferred. This does not repair or reclassify the two historical failures, whose ticket identities remain unknown. No live auth attempt has used this change. All23 offline tests pass (17 transport/diagnostic cases plus6 owned-auth lifecycle cases).

## Offline handshake correction, pending coordinator inspection

The only permitted redirect chain is a bounded GET document handshake between the exact local app origin/path/query and its configured TEST Clerk `/v1/client/handshake`. The original query remains byte-identical (including encoding/order/duplicates); only Clerk handshake transient parameters may be added and removed. The auth endpoint must return to the same original app path/query. Every hop uses `maxRedirects:0`, `maxRetries:0`, a30s timeout, no original Cookie/Authorization/Host forwarding, and explicit delivery/response accounting. At most6 hops are fetched. Redirected POST/PUT/PATCH/DELETE/HEAD, backend ports, app API paths, other auth endpoints, external hosts, method overrides, changed return paths/queries, duplicate handshake fields, credential-bearing URLs and malformed URLs are refused. Existing Worker/socket/geometry/final-send protections remain unchanged.

All30 offline tests pass, including the installed HTTP adapter's approved chain, denied sign-in POST redirect, denied second-hop backend/API target, cycle bound, timeout uncertainty and secret-free diagnostics. The first29-case attempt had28 passes and one diagnostic phase-name mismatch; its log is retained. This correction has not been exercised with a real browser, auth service or backend, and no live compatibility or cleanup success is claimed. Root requested inspection before any authenticated retry.

The root rehearsal consumer hold is acknowledged in `loop-1/rehearsal-consumer-hold.json`: no current Stage3 browser/query consumer, frontend73941/74019 retained, historical ticket uncertainty unchanged. Baseline Sol g12 completed exit0 before holding further heavy launches. Frozen scoring now covers36/40 screens with minimum6/median8; g13 and the three missing fixture states remain outstanding.

## Bounded normal teardown

After coordinator release of the rehearsal consumer hold, authenticated work remains separately held. Normal session teardown now closes all registered contexts with individual5s deadlines, then closes its owned browser with a5s deadline, and proceeds to exact owned auth cleanup even when either stage times out or rejects. The timeout marks sticky uncertainty before auth cleanup. Late completion does not clear uncertainty, mark transports closed or permit safe restoration. Per-capture closes in focus, history and reserved-capture helpers use the same bounded owned-context path so they cannot hang before reaching the session `finally`. The mutation runner diff only passes that closure callback into reserved captures; geometry, payloads, arming and send guards are unchanged.

All36 auth-free tests passed in `loop-1/teardown-all-callers-offline-tests.log`, including both hung context/browser driving the real owned-auth cleanup adapter against fake SDK methods, exact ticket/session IDs and session readback, rejected closes, late completion, per-capture timeout, and normal closure. Scoped ESLint and diff checks passed. No live auth or backend calls were made by these tests. Historical unknown ticket identities remain unknown. Current frontend/source/build remain unchanged.

Frozen baseline Sol g13 completed exit0 against the immutable bundle (effective prompt hash `c186c2ec28112dcef2ae11f3100a349869ac8441110cbf4f6cf28d80ae4414a5`). The frozen scorer now covers37/40 screens, minimum6/median8. All existing146 baseline shots have their Sol audit; the three fixture definitions/12shots remain missing. Opus and the complete stage gate remain outstanding.

## Authorized compatibility probe and hop diagnostics

The first authorized probe (`loop-1/auth-compatibility-1793971785528.json`) failed before catalogue/session identity. Exactly one allowed handshake GET responded307, then the next redirect was refused. It delivered zero application mutations. The exact current ticket was privately recorded0600 and its matching-ID revoke returned `revoked`; session ownership remained unconfirmed. Context/browser closure returned without a reported failure, but accounting remained unsafe with one refusal/one uncertainty. Original failure evidence and historical unknown tickets remain unchanged.

Coordinator conditionally authorized one additional diagnostic-only probe after offline tests and hash freezing. New rejection diagnostics record stable reason enums, hop/status, categorized origins, static/allowlisted path segments, allowlisted query-key names (unknown keys redacted), and comparison booleans. They never include full URLs, values, credentials, cookies or identifiers. The `permitsAuthRedirect` policy prefix is byte-identical to cdc4f458, SHA256 `ed47b0fa90e9f2047a46143a3681cfefca7accc08f9c8c70a7ecc9a428df1fe8`; policy proof is `loop-1/hop-diagnostic-policy-proof.json`. All40 auth-free tests and scoped ESLint pass.

Installed `@clerk/backend`3.16.4 (`dist/chunk-OGOB3LTO.mjs`, handshake construction around6790 and resolution around6850) constructs `/v1/client/handshake` with `redirect_url`, API version2026-05-12, suffixed-cookies, reason and nonce format. Existing session/development/org state can add further parameters. Resolution removes handshake/help/development/nonce query parameters using URLSearchParams and redirects back in development. This explains the required initial redirect and a possible query reserialization, but does not establish the actual rejected server-side hop; the diagnostic probe must supply that evidence. No policy allowance was expanded based on inference.

## Explicitly authorized semantic query preservation

Coordinator authorized replacing raw query-byte equality with exact once-decoded unique key/value equality, independent of key ordering and equivalent percent encoding. Original and returned persistent keys must each be unique; only the same three existing transient handshake keys may be stripped, and each must also be unique. Missing/added keys, changed values (including nested `redirect_url`), duplicate keys even with identical values, and double-encoding that changes the decoded value are refused. The first app→Clerk `redirect_url` remains equal to `source.href`; endpoint/origin/path, methods, credential/fragment/API restrictions and six-hop limit are unchanged.

Diagnostics now distinguish raw equality, decoded equality and duplicate/missing/added/value-mismatch flags, without values; allowed hops record stable reasons as well. The probe collects these redacted events into its public receipt. This does not reinterpret the previous failure: the old ordered-pair diagnostic could not distinguish reordering from changed values. All42 auth-free tests passed (`loop-1/semantic-query-offline-final.log`), including positive reordered/%20-versus-plus cases and changed/missing/extra/duplicate/double-encoded negatives. Current helper hashes are frozen in `loop-1/semantic-query-helper-hashes.json` before the single authorized compatibility probe.

The semantic-query probe (`loop-1/auth-compatibility-1793972477133.json`) exited1. Its app-return hops show unique decoded persistent values unchanged with raw representation differences; no keys were missing/added/duplicated and no value mismatched. The allowed sequence `exact-test-handshake → preserved-app-query → transient-handshake-removed` repeated twice; hop7 was refused by the unchanged six-hop limit. All six forwarded handshake GETs responded307. Catalogue/session identity were not established, and zero application mutations were delivered. The exact current ticket revoke returned its matching identity/statusrevoked in the private0600 receipt; no session revoke/readback was possible without an owned identity. Browser/context closes reported no failure, but accounting remains unsafe with one refusal and one uncertainty. No automatic retry or policy expansion followed. The reason for repeated handshake beyond the validated query representation remains unproven; no cookie value or auth header was logged.
