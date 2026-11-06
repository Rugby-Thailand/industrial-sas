# Stage 4: storage layouts

The unchanged application baseline is `435651050dedb02cde4a00505da8bc1dfe248d25`. The screen manifest covers the building catalogue, creation, building/floor workspaces, spot and exact-position editors, readiness, and representative empty, loading, error, dirty and pending states. `state-inventory.json` records the reviewed navigation targets and literal caller cases; it does not replace the navigation contract.

This stage owns production storage-layout presentation and tests. Geometry, validation, stock constraints, backend logic, shared primitives and `features/storageKit` remain under their existing owners.

## Reproduce local evidence

Use the coordinator's verified loopback backend and Clerk TEST environment. The ignored `.env.local` and `output/local-test-data.json` must be provisioned from that authorized environment; never commit either. `scripts/ui-loop/s4/discover.mjs` reads existing fixture profiles and writes Stage 4 aliases only to this worktree's ignored fixture copy. It does not seed or mutate the backend.

All heavy phases run from this worktree through `python3 /tmp/industrial-ui-heavy.py`. Submit one phase at a time. Do not queue the next until the previous finishes. The shared wrapper serializes fixture access and admits stages round-robin.

- Build: `node scripts/ui-loop/s4/build.mjs output/ui-loop/s4/loop-N`. This preserves `tsconfig.json` bytes around the `.next-loop` build.
- Serve the resulting app with `node scripts/ui-loop/s4/serve.mjs output/ui-loop/s4/loop-N`. It starts a directly owned Next process on port 3174 and records its build identity and PID. Capture/runtime helpers reject a stale source, build, or stopped server. Never use `serve-loop.sh` or stop another stage's processes.
- Standard screenshots: `node scripts/ui-loop/s4/capture-batch.mjs N START COUNT`, with `COUNT` at most 8. The index is over manifest entries without a custom runner.
- Supplemental screenshots: `node scripts/ui-loop/s4/capture-supplement.mjs N`. A named read response or outgoing create command is held in the browser; no building is created. This proves presentation, not successful completion. From loop 1, the same bounded phase also records two phone footer views of the New building screen, because the app scrolls inside its shell; `fullPage` alone does not show those actions.
- Back/draft runtime: `node scripts/ui-loop/s4/runtime.mjs N th-mobile`, repeated in separate slots for `th-desktop`, `en-mobile`, and `en-desktop`. These cases exercise no save action; they do not count every transport mutation or establish backend quiescence. Crons and scheduled writes are outside this navigation evidence.
- Pending/completion runtime (not executed; requires a separately approved root fixture window and reviewed snapshot/restore protocol): `node scripts/ui-loop/s4/runtime-write.mjs N en-mobile`, with one variant per slot. The command below is a helper description, not authorization to execute it. It temporarily changes the discovered unoccupied spot's label, restores it before releasing the lock, and checks geometry/content preservation. Normal revision and audit metadata advance. A failed cleanup is a blocking finding, never a pass.
- After all four variants of both runtime suites, `node scripts/ui-loop/s4/collect-runtime.mjs N` joins their observed results for the blind auditor. Missing reports, different build identities, or failed cleanup prevent a complete-runtime claim.
- Diagnostics: `node scripts/ui-loop/s4/validate-evidence.mjs N`. Inspect every unexpected console error, failed screenshot, overflow and serious/critical axe finding even if capture exited 0.
- Focused tests always use `VITEST_MAX_WORKERS=1`. Full checks, builds, browser batches and model groups require the shared lock.

Registered-location captures are a separate, currently CLOSED fixture proposal. See [the exact payload, fences, drain and root admission contract](registered-location-fixture-proposal.md). The final root controller must hold the existing heavy slot from snapshot through restore verification and spawn the owned child directly; never nest a Stage 4 heavy wrapper inside that window. Root accepted the targeted `5c09cf68` review fixes and the root admission shape, independently verifying the 21/21 receipt and file/log hashes. Live auth compatibility and root snapshot/restore/quiescence integration remain unproven; the window remains CLOSED. Browser closure alone does not establish backend quiescence in the presence of crons or scheduled writes. Offline guard/worker tests use only fake transports and disposable in-memory HTTP servers, without auth or fixture data. They do not establish successful Clerk cleanup or restoration against the real backend.

After a capture, `node scripts/ui-loop/s4/snapshot-source.mjs DIR` freezes tracked application source as read-only evidence under that loop’s ignored output directory. This is a file snapshot, not another checkout. Audit wrappers verify every source-file hash and relocate only source paths in the generated prompt to that snapshot. They preserve the frozen rubric, benchmark, decisions, screen descriptions, and images. The effective prompt and source/image hashes are recorded, allowing later implementation to proceed without changing the code a baseline auditor sees.

Generate blind prompts with the unchanged `scripts/ui-loop/audit.mjs --stage 4 --loop N --auditor sol --prompt-only` (and `opus`). Run one model group per slot with `s4/sol-audit.mjs DIR GROUP` or `s4/kiro-audit.mjs DIR GROUP`. The latter uses only Kiro CLI with `claude-opus-5.5 --effort high`. The group runners record input hashes and reject incomplete or mismatched output. Aggregate and score only with the frozen shared `audit.mjs --score` implementation.

## Evidence limits

The harness uses the existing admin persona. Phone screenshots use Chromium emulation, not physical cameras, keyboards or warehouse field conditions. The invalid-building-link screen intentionally uses an invalid ID and demonstrates error recovery; it does not establish live missing-record coverage. Missing-record, permission, and other unexercised branches must remain explicit coverage limits even when their component tests pass.

No audit score or gate pass is claimed until its current-source model output, process status, complete screen membership, diagnostics, and runtime evidence have been checked. Annotation checkpoints follow the frozen plan: first stage minimum 8, then every two loops and each gate pass.
