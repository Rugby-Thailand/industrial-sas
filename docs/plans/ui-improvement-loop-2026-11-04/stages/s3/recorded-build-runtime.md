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
