# Registered-location visual fixture proposal

Status: CLOSED; implementation prepared for review only. No fixture runner, creation, or completion command has run. Root owns the backend snapshot window and restore; this runner must not deploy, reseed, start, stop, or restore the backend.

## Executable review surface

- `scripts/ui-loop/s4/registered-fixture.mjs`: bounded 16-shot runner, one exact creation payload, delivered-ID receipt, four held pending commands, closure/drain receipt. It requires the new shared no-save title, so root commits `0e403340` then `9af8f445` must be integrated and the app rebuilt before this helper can capture successfully.
- `registered-browser-fence.mjs`: creates each context with service workers blocked; installs context-wide HTTP and WebSocket handlers before creating any page, including the sign-in context. Backend HTTP is query-only. Every allowed POST uses `maxRedirects: 0`, preventing a 307/308 redirect from forwarding a write outside the fence. Unexpected mutations/actions are blocked; each expected completion is retained as evidence and discarded, with no release callback. The final forwarding boundary accepts only query/auth protocol frames. Closing disables further forwarding before closing all sockets and the context.
- `registered-node-fence.mjs`: only query HTTP and the exact admitted creation mutation can reach fetch. Admission is reread immediately before delivery. A second attempt, changed payload, action, redirect, or closed transport is rejected. A transport deadline aborts but retains the in-flight entry until the underlying fetch and response body actually settle. A later read cannot erase delivery uncertainty.
- `registered-drain.mjs`: attempts every context, exact owned session revocation, owned browser closure, and HTTP drain even after a failure. Timeouts are recorded as failed closures. Any uncertainty, missing held variant, unexpected command, missing acknowledgement, or in-flight transport requires quarantine. The receipt includes the owned Chromium PID and session ID; it never includes tokens, ticket URLs, or raw auth errors.
- `registered-guards.test.mjs`: auth-free Node tests for denied admission, mismatched/repeated writes, action/HTTP fallback/redirect bypass, the real adapter forwarding boundary, all four held commands, incorrect floor correlation, delivery uncertainty and failed/hung drain owners. These tests use fake transport objects; they establish fence behavior, not real browser compatibility or successful fixture cleanup.

The concrete creation payload is in `registered-location-window.example.json`. That file is deliberately CLOSED and cannot authorize execution. Root must supply its own fresh snapshot ID, short expiry, exact application hash and helper hash after review. The helper hash covers the runner, both fences, guard, drain, and build-identity checker. The helper also requires its direct parent PID to match Stage 4's shared-lock owner. An exclusive payload-hashed journal under `output/ui-loop/s4/registered-attempts/` prevents rerunning the same creation after interruption, including with a different loop or snapshot name. Each loop also records `attempt.json`. It never retries a registration, including after an ambiguous response.

The reviewed command, **not executed**, is:

```sh
python3 /tmp/industrial-ui-heavy.py node scripts/ui-loop/s4/registered-fixture.mjs <loop> <root-owned-open-window.json>
```

Root must wait for the helper process to exit and inspect its receipt before restore. Exit 0 means captures and the transport checks completed; it still means **awaiting root restore**, never cleanup passed. Root performs the fresh export, restoration, canonical rows and files comparison, and quarantine if restoration is incomplete. The child performs no archive/delete fallback and no backend lifecycle operation.

## Exact creation API

The existing public mutation is `finishedGoods/jobScanLocations:create` (`convex/finishedGoods/jobScanLocations.ts:518`; client reference `fgRefs.createJobScanLocation`). It requires `masterData.storageLayout.manage` and accepts:

```json
{
  "warehouseId": "<existing local fixture warehouseId>",
  "requestId": "ui-s4-registration-<UUID>",
  "code": "UI-S4-REG-20261106-<8 uppercase UUID characters>",
  "name": "Stage 4 registered-layout evidence",
  "buildingId": "mn72ns56rr6kyd5b7nf2xh4yxd8eqtb8",
  "floorId": "mx7bnx8pjmwjp77rqmrqv5vrxd8epstd"
}
```

The proposed parent is the already discovered ACTIVE `PAGINATION-0001`, floor 1 (10 × 10 m), not DEMO-ANNEX. These IDs must be revalidated against `storageLayouts/catalogue:getStorageBuilding` in the approved window; no assumption that recorded fixture data is still current. Creation inserts one ACTIVE `NAMED_STORAGE` location (version 1), plus the normal write receipt/audit/search bookkeeping. It does not create geometry, placements, storage zones, stock, or change the parent building/floor documents. The backend enforces the building/floor relationship and uniqueness; no bypass or direct DB write is proposed.

## Preconditions and bounded capture

1. Root establishes an exclusive snapshot window and confirms the snapshot identifier. The runner verifies loopback backend, Clerk TEST flags, expected fixture identity, ACTIVE building, the matching floor, and marker absence using `finishedGoods/jobScanLocations:resolve`.
2. Under the shared heavy lock, record the original building/floor/zone geometry and stock fingerprint, call the one registration mutation exactly once, and save its returned location ID and marker in ignored evidence output. The resolve query must return that exact ID. `storageLayouts/namedLayout:namedLocationLayoutTarget` returns `floorNumber`, **not `floorId`**: correlate its location/building/version and `layoutPending: true` with the freshly fetched exact building and the floor whose `floorId` equals the approved creation payload and whose number equals the target's `floorNumber`.
3. Capture at most four definitions (16 TH/light + EN/dark phone/desktop shots): the populated registered-location row, the actual CompleteNamedLayoutDialog, its dirty-exit confirmation, and its pending presentation. Use the actual UI to open the dialog and enter values. For the pending view, intercept and hold the exact outbound `storageLayouts/namedLayout:completeNamedLocationLayout` command; never forward it. Close each owned browser context so no held command can escape later. Do not alter recognition, routing, validation, or the geometry payload.
4. Verify no layout completion was forwarded, no storage zone/placement was created, and the original building/floor geometry and stock fingerprint is unchanged. Record every unexpected console error, overflow, axe violation, and the actual held-command count. No successful-completion claim comes from this held state.

## Cleanup and release

There is no verified public inverse that removes this registration and its receipt/audit/search bookkeeping. Archiving is not an exact cleanup. Root must restore its pre-window backend snapshot before releasing its hold on other stages. The child does not stop or restore the backend.

Root's restoration protocol must account for the returned ID, marker, request receipt, audit/search bookkeeping, and any possibly delivered creation after a timeout. Marker absence alone does not prove restoration. Root owns fresh canonical rows and files comparison, including any quarantine decision. The child's post-capture building/floor/zone/stock comparison is narrower evidence and cannot substitute for that verification. No fixture phase is authorized by this proposal; the window remains CLOSED.
