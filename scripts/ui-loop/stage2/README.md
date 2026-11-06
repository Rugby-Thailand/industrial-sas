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

```sh
node scripts/ui-loop/audit.mjs --stage 2 --loop 1 --auditor sol --prompt-only
node scripts/ui-loop/audit.mjs --stage 2 --loop 1 --auditor opus --prompt-only
python3 /tmp/industrial-ui-heavy.py node scripts/ui-loop/stage2/audit-sol.mjs 1 1
python3 /tmp/industrial-ui-heavy.py node scripts/ui-loop/stage2/audit-kiro.mjs 1 1
```

The two audit commands above are separate phases. Repeat for each generated group
only after the previous phase exits. Sol uses `gpt-6.1-sol`; Opus uses
`claude-opus-5.5` through the authorized Kiro CLI. Each runner refuses existing raw
output and records its exit result. Use the frozen `audit.mjs --score` with every
group's raw JSON to compute the stage scores; verify complete screen coverage and
all group exits before accepting them. Never give auditors earlier scores, other
auditor output, change annotations or implementation notes.

`runtime-evidence.mjs` extracts exact caller titles from the executed Vitest JSON.
`runtime.mjs` appends real browser checks, including failed attempts. Browser
evidence uses the admin persona and emulated camera; it establishes neither worker
permissions nor physical camera/keyboard usability. Its pending-save check holds
a real local mutation before sending it and then releases it; it does not fabricate
a successful backend response. Run it through the shared lock as its own phase.

`provenance.mjs` records the current commit, a content hash of tracked source and
tests, any uncommitted source paths, `.next-build/BUILD_ID`, frozen input hashes and
artifact hashes. Run it only for the current source; never relabel an older capture
after source changes. Preserve prior failed runtime attempts and command logs.
