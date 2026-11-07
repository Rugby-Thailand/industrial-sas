import test from "node:test";
import assert from "node:assert/strict";
import {
  readFileSync,
  writeFileSync,
  mkdtempSync,
  mkdirSync,
  existsSync,
  rmSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import {
  exactRemainingOperation,
  createRemainingStore,
  openRemainingAttempt,
  runtimeReceiptSafe,
} from "./remaining-setup-ledger.mjs";
import {
  REMAINING_BOUNDARY,
  verifyRemainingBoundary,
} from "./remaining-setup-control.mjs";
import { loadSetupBatch } from "./setup-series-plan.mjs";
import { offlineSafeReceipt } from "./remaining-setup-test-fixture.mjs";
const text = (p) => readFileSync("scripts/ui-loop/s3/" + p, "utf8");
function temp(t) {
  const root = mkdtempSync(join(tmpdir(), "s3-remaining-unit-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function admitted(t, n = 2) {
  const root = temp(t),
    store = createRemainingStore(n, join(root, "state")),
    state = store.claim(n, "boundary", {});
  store.update(state, { status: "admitted" });
  const attempt = openRemainingAttempt(state, store),
    plan = attempt.loadPlan();
  return { root, store, state, attempt, plan };
}
function complete(store, state, attempt, plan) {
  mkdirSync(dirname(store.paths.runtime), { recursive: true });
  writeFileSync(
    store.paths.runtime,
    JSON.stringify(offlineSafeReceipt(plan, state)),
  );
  attempt.finish(store.paths.runtime);
  store.update(state, { status: "complete" });
  writeFileSync(
    store.paths.supervision,
    JSON.stringify({
      operation: state.operation,
      attemptId: state.attemptId,
      boundarySha256: state.boundarySha256,
      fullSuccess: true,
      childExited: true,
      childExitCode: 0,
      guard: { safe: true, earlyExit: false, cleanup: "guard-exited" },
    }),
  );
  writeFileSync(
    store.paths.submit,
    JSON.stringify({
      operation: state.operation,
      attemptId: state.attemptId,
      completed: true,
      heavyExitCode: 0,
      diagnostic: null,
    }),
  );
}
test("false release, accepted02 pins, exact table and default state absence", () => {
  const b = verifyRemainingBoundary(undefined, { requireRelease: false });
  assert.equal(b.liveRelease, false);
  assert.throws(() => verifyRemainingBoundary(), /LiveNotReleased/);
  assert.equal(existsSync(b.stateDirectory), false);
  const p = JSON.parse(
    readFileSync(
      "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/remaining-setup-plan.json",
    ),
  );
  const original = JSON.parse(
    readFileSync(
      "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/setup-fault-series-plan.json",
    ),
  );
  assert.deepEqual(p.operations, original.operations.slice(1));
  assert.equal(p.operations.flatMap((x) => x.definitions).length, 16);
  assert.equal(
    p.operations.reduce((n, x) => n + x.shots, 0),
    64,
  );
  assert.equal(p.operations.at(-1).routePhasesMaximum, 10);
});
test("literal operations2–10 only; no1 replay, wildcard, normalized or extra argument", () => {
  for (let n = 2; n <= 10; n++)
    assert.equal(exactRemainingOperation([String(n)]), n);
  for (const args of [
    [],
    ["1"],
    ["0"],
    ["11"],
    ["02"],
    ["2.0"],
    ["2", "3"],
    ["all"],
  ])
    assert.throws(() => exactRemainingOperation(args), /2Through10Only/);
});
test("source fullSuccess and original safe expression retained", () => {
  const gate = (s) =>
    s.slice(
      s.indexOf("  report.fullSuccess ="),
      s.indexOf("  const receipt =", s.indexOf("  report.fullSuccess =")),
    );
  assert.equal(
    gate(text("remaining-setup-runtime.mjs")),
    gate(text("setup-series-runtime.mjs")),
  );
  const safe = (s) => {
    const a = s.indexOf("const safe =");
    return s.slice(a, s.indexOf(";\n", a) + 1).replace(/\s+/g, "");
  };
  assert.equal(
    safe(text("remaining-setup-ledger.mjs")),
    safe(text("setup-series-ledger.mjs")),
  );
});
test("strict false boundary rejects changed accepted basis, plans or scope", () => {
  const b = JSON.parse(readFileSync(REMAINING_BOUNDARY));
  for (const patch of [
    { operations: [1, 2] },
    { accepted02RootResultSha256: "wrong" },
    { stateDirectory: "/tmp/old" },
    { shots: 72 },
    { automaticNextLaunch: true },
    { remainingPlanSha256: "wrong" },
  ])
    assert.throws(() =>
      verifyRemainingBoundary({ ...b, ...patch }, { requireRelease: false }),
    );
});
test("all nine original operations pass synthetic original gate; each defect refuses", () => {
  for (let n = 2; n <= 10; n++) {
    const p = loadSetupBatch(n),
      a = { attemptId: "offline", operation: n },
      r = offlineSafeReceipt(p, a);
    assert.equal(runtimeReceiptSafe(p, r, a.attemptId, n), true);
    for (const mutate of [
      (x) => (x.seriesBatch = 1),
      (x) => (x.accounting.safe = false),
      (x) => (x.accounting.refusals = 1),
      (x) => (x.accounting.uncertainties = 1),
      (x) => (x.accounting.applicationMutationDeliveries = 1),
      (x) => (x.accounting.authDeliveries[0].status = "forwarded"),
      (x) => (x.authDrainSummary.pendingHandlers = 1),
      (x) => (x.authDrainSummary.deliveries[0].fulfilled = false),
      (x) => (x.cleanupOutcomes[0].sessionReadbackVerified = false),
      (x) => (x.cleanupOutcomes[0].consumedCleanupVerified = false),
      (x) => (x.captureResults[0].localState.entries[0].restored = false),
      (x) => (x.captureResults[0].stateEvidence.passed = false),
      (x) => (x.captureResults[0].role = "foreign"),
      (x) => x.captureResults.pop(),
    ]) {
      const bad = structuredClone(r);
      mutate(bad);
      assert.equal(runtimeReceiptSafe(p, bad, a.attemptId, n), false);
    }
    if (p.shots[0].fault) {
      const bad = structuredClone(r);
      bad.captureResults[0].readFaultEvidence.changed = 0;
      assert.equal(runtimeReceiptSafe(p, bad, a.attemptId, n), false);
    }
  }
});
test("full2–10 progression needs runtime+guard+submit finalization; no autochain; permanent claims retained", (t) => {
  const root = temp(t);
  for (let n = 2; n <= 10; n++) {
    const store = createRemainingStore(n, join(root, "state")),
      state = store.claim(n, "boundary", {});
    store.update(state, { status: "admitted" });
    const a = openRemainingAttempt(state, store),
      p = a.loadPlan();
    complete(store, state, a, p);
    assert.equal(store.readSeries().status, "supervised");
    assert.ok(existsSync(join(root, "state/claim.lock")));
    const finished = store.finalize();
    assert.equal(finished.nextOperation, n === 10 ? null : n + 1);
    assert.equal(finished.status, n === 10 ? "complete" : "ready");
    assert.ok(
      existsSync(
        join(root, `state/operation-${String(n).padStart(2, "0")}.lock`),
      ),
    );
    assert.equal(existsSync(join(root, "state/claim.lock")), false);
  }
  assert.throws(() =>
    createRemainingStore(2, join(root, "state")).claim(2, "boundary", {}),
  );
});
for (const status of ["queued", "admitted", "running", "failed"])
  test(`${status} or interrupted state blocks every next/duplicate attempt`, (t) => {
    const root = temp(t),
      s = createRemainingStore(2, join(root, "state")),
      a = s.claim(2, "b", {});
    if (status !== "queued") s.update(a, { status });
    assert.throws(() => s.claim(2, "b", {}), /EEXIST/);
    assert.throws(
      () => createRemainingStore(3, join(root, "state")).claim(3, "b", {}),
      /EEXIST/,
    );
    assert.ok(existsSync(join(root, "state/claim.lock")));
  });
test("wrong order after successful2 irreversibly stops new series", (t) => {
  const { root, store, state, attempt, plan } = admitted(t);
  complete(store, state, attempt, plan);
  store.finalize();
  assert.throws(
    () => createRemainingStore(4, join(root, "state")).claim(4, "boundary", {}),
    /Order/,
  );
  assert.equal(store.readSeries().status, "failed");
  assert.equal(store.readSeries().nextOperation, null);
  assert.throws(
    () => createRemainingStore(3, join(root, "state")).claim(3, "boundary", {}),
    /EEXIST/,
  );
});
test("missing/corrupt state and starting at3 refuse without recovery", (t) => {
  const root = temp(t);
  assert.throws(
    () => createRemainingStore(3, join(root, "state")).claim(3, "b", {}),
    /StartAt2/,
  );
  mkdirSync(join(root, "state"));
  assert.throws(
    () => createRemainingStore(2, join(root, "state")).claim(2, "b", {}),
    /IncompleteState/,
  );
  assert.ok(existsSync(join(root, "state/claim.lock")));
});
for (const defect of ["guard", "submit", "runtime-hash"])
  test(`final ${defect} defect blocks advancement`, (t) => {
    const { root, store, state, attempt, plan } = admitted(t);
    complete(store, state, attempt, plan);
    const p =
      defect === "guard"
        ? store.paths.supervision
        : defect === "submit"
          ? store.paths.submit
          : store.paths.runtime;
    const j = JSON.parse(readFileSync(p));
    if (defect === "guard") j.guard.safe = false;
    if (defect === "submit") j.completed = false;
    if (defect === "runtime-hash") j.fullSuccess = false;
    writeFileSync(p, JSON.stringify(j));
    assert.throws(() => store.finalize(), /Unsafe/);
    assert.equal(store.readSeries().status, "failed");
    assert.equal(store.readSeries().nextOperation, null);
    assert.ok(existsSync(join(root, "state/claim.lock")));
    assert.throws(
      () =>
        createRemainingStore(3, join(root, "state")).claim(3, "boundary", {}),
      /EEXIST/,
    );
  });
test("supplement is separate proposal with14 images, exact scope and no admission code", () => {
  const p = JSON.parse(
    readFileSync(
      "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/setup-pixel-supplement-proposal.json",
    ),
  );
  assert.equal(p.liveRelease, false);
  assert.equal(p.admissionChangeImplemented, false);
  assert.equal(
    p.operations.reduce((n, x) => n + x.images, 0),
    14,
  );
  assert.ok(p.operations.every((x) => x.images <= 8));
  assert.deepEqual(
    p.operations.map((x) => [
      x.contextsMaximum,
      x.documentsMaximum,
      x.routePhasesMaximum,
    ]),
    [
      [3, 4, 4],
      [7, 8, 8],
      [7, 8, 8],
    ],
  );
});
