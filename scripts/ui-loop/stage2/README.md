# Stage 2 evidence runners

These helpers use the frozen shared capture, prompt, scoring, ledger and annotation
scripts. Run them from the Stage 2 worktree against its production app on port
3172 and the coordinator-owned local TEST backend. They never start or seed the
backend. Only the reserved `FO99990001` / `UILOOP-PRODUCT-01` pair may be removed by
the cleanup helper.

Submit one bounded phase at a time through `/tmp/industrial-ui-heavy.py`. Wait for
its process to finish before submitting the next phase. Capture batches must name
at most eight definitions. Keep `scan-saved` and `scan-records-delete-confirm` in
the same ordered batch; the runner cleans and verifies the reserved fixture before
and after each locale variant. No other stage may mutate fixtures concurrently.

```sh
python3 /tmp/industrial-ui-heavy.py node scripts/ui-loop/stage2/capture.mjs --loop 1 --only scan-location,scan-location-camera
```

After all captures and current-source runtime checks finish, generate prompts
using the unchanged shared audit script, then run exactly one group per slot:

Each runner also requires `mandatory-inputs-g<N>.md` in the loop directory.
Prepare this neutral manifest with exact frozen paths and SHA-256 hashes for
the full PRODUCT, design-system, benchmark, rubric, decisions and schema files,
every group PNG, the compact runtime companion and its equality receipt. Require
per-input read/unread (or partial) attestation in the existing audit `notes`
field. The benchmark excerpt does not replace the full document. Preserve the
original generated prompts and runner-prefix versions; never put prior findings,
scores or implementer notes into the manifest. An exit-zero/schema-valid report
with unread mandatory inputs is not eligible for the final gate. The verified
companion permits disclosed omission of the oversized original runtime report;
it does not justify claiming the original was read.

```sh
node scripts/ui-loop/audit.mjs --stage 2 --loop 1 --auditor sol --prompt-only
node scripts/ui-loop/audit.mjs --stage 2 --loop 1 --auditor opus --prompt-only
python3 /tmp/industrial-ui-heavy.py node scripts/ui-loop/stage2/audit-sol.mjs 1 1
python3 scripts/ui-loop/stage2/audit-kiro-phase.py 1 1
```

The Kiro phase wrapper acquires the same shared fair lock itself; do not wrap it in a second lock. It records queue/acquisition observations separately from child spawn, PID/start identity, timeout firing/signal source, exit and close. The child retains its20-minute budget; queue wait is not child execution time. Receipts contain no full command arguments or secrets. Preserve each attempt before a retry.

The two audit commands above are separate phases. Repeat for each generated group
only after the previous phase exits. Sol uses `gpt-6.1-sol`; Opus uses
`claude-opus-5.5` through the authorized Kiro CLI. Each runner refuses existing raw
output and records its exit result. After every group completes, run
`node scripts/ui-loop/stage2/validate-audit.mjs 2 sol` (or `opus`) to check exits,
the frozen JSON schema, and exact per-group and full-stage screen coverage. This
uses the schema validator already installed with ESLint and adds no scoring rules.
Use the frozen `audit.mjs --score` with every group's raw JSON to compute the stage
scores. Never give auditors earlier scores, other
auditor output, change annotations or implementation notes.

`runtime-evidence.mjs` extracts exact caller titles from the executed Vitest JSON.
`runtime.mjs` appends real browser checks, including failed attempts. Browser
evidence uses the admin persona and emulated camera; it establishes neither worker
permissions nor physical camera/keyboard usability. Its pending-save check holds
a real local mutation before sending it and then releases it; it does not fabricate
a successful backend response. Run it through the shared lock as its own phase.

A complete authenticated runtime phase uses:

```sh
python3 /tmp/industrial-ui-heavy.py node scripts/ui-loop/stage2/runtime.mjs 2
```

The optional third positional argument filters case names; the fourth is an
attempt number. Each attempt keeps its raw checks and history traces. The merged
report takes the latest result for each case and viewport on the same source.
The ticket case repeats native Back/Forward three times and checks both retained
codes. The delete case exercises both bulk and row-menu Cancel, including return
focus, without deleting those existing rows. The pending-save case writes only
the reserved fixture and the final case cleans it up.

When `test-commands.json` exists in the loop directory, `runtime-evidence.mjs`
records those exact locked commands alongside every retained test attempt.

`provenance.mjs` records the current commit, a content hash of tracked source and
tests, any uncommitted source paths, `.next-build/BUILD_ID`, frozen input hashes and
artifact hashes. Run it only for the current source; never relabel an older capture
after source changes. Preserve prior failed runtime attempts and command logs.

Artifact hashes refer to the original bytes under `output/ui-loop/s2/loop-<n>`.
Committed `audits/loop-<n>-*.json` copies are formatted for review; verify their JSON
content equals the originals rather than treating their formatted bytes as the
hashed artifacts. A backend restart is recorded separately from the frozen
capture/runtime receipt; it never turns an earlier result into a post-restart run.

At the every-two-loop annotation checkpoint, pass `--changes-from 2` to each
Loop 3 capture batch. The owned wrapper forwards that existing shared-harness
option so the Loop 1→3 gallery can mark both intervening implementation loops.
This does not change the frozen capture or scoring implementation.

Loop 3 adds authenticated checks for the read-only location disclosure's history,
direct crop pointer controls and rereading the retained image before acceptance,
and the editor's measured scroll cue and visible final field above its footer.
Package review also checks the same 1–100 fullness bounds through the new controls;
it still does not submit an assignment against existing seed packages. Browser
emulation is not evidence of physical phone or software-keyboard behavior.

The separately prepared `package-runtime.mjs` is closed by default. It requires a
root-pinned package OPEN window and the finalized owned-session/handshake adapter;
ordinary capture authorization does not enable it. Root creates its one disposable
product/batch/unit, and the browser may forward only one exact assignment request.
See the Stage 2 package-completion proposal for the bounded payload and cleanup
contract. Pure guards run with `node --test scripts/ui-loop/stage2/package-runtime-guards.test.mjs`
through the shared lock. No real package assignment is part of `runtime.mjs`.

If a rendered parameterized test title exceeds an auditor's file-reader limit,
preserve the original runtime report. A `runtime-qa-compact.json` companion may
replace only that expansion with the verified literal source title, source
location and original-title hash, retaining every status, count, browser trace and
limitation. The owned runners explicitly link the companion, original report and
its SHA provenance when it exists; frozen shared prompts/scoring stay unchanged.
Record which groups received the companion. A group that could not read the
original keeps that caveat; never relabel its evidence access.

Loop 5 extends the existing runtime phase without another auth bootstrap. The
package accept/reject case checks the rejected code separately from the retained
accepted identity, then exercises Close, Done scanning and manual entry return
through exact-origin Back/Forward; manual return also checks input focus. It does
not submit a package assignment. Two Photo AI cases, one per viewport, collect an
existing image without sending it to AI, check the 48px adjacent remove target,
and verify explicit Close, native Back and Forward preserve the collection. The
crop case now measures both dimensions of its 48px handle.

Every blind group receives a neutral mandatory-input manifest with frozen paths
and hashes. It requires full product/design/rubric/decision/benchmark documents,
the complete compact runtime including every history trace, equality receipts,
and original PNG pixels. Record the auditor's actual access attestation and tool
log limits separately from process/schema validation. A successful process or a
high score alone does not establish compliance. Kiro queue/acquisition receipts
are separate from the child lifecycle and its unchanged 20-minute deadline;
queue wait must not be reported as child execution time.
