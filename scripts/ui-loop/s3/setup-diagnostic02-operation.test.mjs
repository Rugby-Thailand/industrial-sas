import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  existsSync,
  realpathSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import {
  exactDiagnosticOperation,
  createDiagnosticStore,
  verifyDiagnosticBoundary,
  DIAGNOSTIC_BOUNDARY,
  DIAGNOSTIC_ROOT,
  diagnosticDuration,
} from "./setup-diagnostic02-control.mjs";
import { openDiagnosticAttempt } from "./setup-diagnostic-ledger.mjs";
import {
  superviseDiagnostic,
  verifyFairAdmission,
} from "./setup-diagnostic-wrapper.mjs";
import { sha256 } from "./recorded-build.mjs";
const boundary = () => JSON.parse(readFileSync(DIAGNOSTIC_BOUNDARY));
const text = (p) => readFileSync(`scripts/ui-loop/s3/${p}`, "utf8");
function temporary(t) {
  const root = mkdtempSync(join(tmpdir(), "s3-diagnostic-offline-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = createDiagnosticStore(join(root, "state"));
  const state = store.claim(1, "fake-boundary", { pid: 42 });
  return { root, store, state };
}
function fakeChild() {
  const c = new EventEmitter();
  Object.assign(c, {
    pid: 500,
    exitCode: null,
    signalCode: null,
    connected: true,
    sent: [],
    send(m) {
      this.sent.push(m);
    },
    kill(s) {
      this.signalCode = s;
      this.emit("exit", null, s);
    },
  });
  return c;
}
function finish(c, code = 0) {
  c.exitCode = code;
  c.emit("exit", code);
}
function safeReceipt(attempt, plan) {
  return {
    seriesAttemptId: attempt,
    seriesBatch: 1,
    sourceCommit: boundary().sourceCommit,
    buildId: boundary().buildId,
    fullSuccess: true,
    completed: true,
    callbackCompleted: true,
    postflight: { verified: true },
    accounting: {
      safe: true,
      refusals: 0,
      uncertainties: 0,
      applicationMutationDeliveries: 0,
      sessionsClosed: true,
      transportsClosed: true,
      authDeliveries: [{ status: "responded" }],
    },
    captureResults: plan.shots.map((s) => ({
      passed: true,
      role: s.role,
      stateEvidence: { passed: true },
      localState: { closed: true, failures: [], entries: [{ restored: true }] },
      setupSteps: s.screen.steps.map((_, index) => ({
        index,
        completed: true,
      })),
    })),
    authDrainSummary: {
      frozen: true,
      pendingHandlers: 0,
      deliveries: [{ responseComplete: true, fulfilled: true }],
      cancellations: [],
    },
    cleanupOutcomes: [
      {
        privateMode0600: true,
        ticketDelivery: "responded",
        consumedCleanupVerified: true,
        sessionRevoke: "responded",
        sessionReadbackVerified: true,
        failures: [],
      },
    ],
  };
}
test("only literal operation1; every other operation and extra argument refused", () => {
  assert.equal(exactDiagnosticOperation(["1"]), 1);
  for (const args of [
    [],
    ["0"],
    ...Array.from({ length: 9 }, (_, i) => [String(i + 2)]),
    ["01"],
    ["1.0"],
    ["1", "2"],
    ["1", "--state=/tmp/x"],
  ])
    assert.throws(() => exactDiagnosticOperation(args), /Operation1Only/);
});
test("false release refuses before state; full offline pins and unchanged37 closure verify", () => {
  assert.equal(boundary().liveRelease, false);
  assert.throws(() => verifyDiagnosticBoundary(), /LiveNotReleased/);
  verifyDiagnosticBoundary(boundary(), { requireRelease: false });
  assert.equal(existsSync(DIAGNOSTIC_ROOT), false);
  assert.equal(Object.keys(boundary().helperHashes).length, 37);
  for (const [file, hash] of Object.entries(boundary().helperHashes))
    assert.equal(sha256(readFileSync(`scripts/ui-loop/s3/${file}`)), hash);
});
test("pin/scope corruption fails closed; no alternate operation/state", () => {
  for (const patch of [
    { operation: 2 },
    { contexts: 10 },
    { stateDirectory: "/tmp/other" },
    { fileHashes: { "scripts/ui-loop/s3/session.mjs": "wrong" } },
  ])
    assert.throws(
      () =>
        verifyDiagnosticBoundary(
          { ...boundary(), ...patch },
          { requireRelease: false },
        ),
      /ScopeMismatch|PinnedInputChanged/,
    );
});
test("immutable original fullSuccess and ledger safe predicates retained byte-for-byte", () => {
  const gate = (s) =>
    s.slice(
      s.indexOf("  report.fullSuccess ="),
      s.indexOf("  const receipt =", s.indexOf("  report.fullSuccess =")),
    );
  assert.equal(
    gate(text("setup-diagnostic02-runtime.mjs")),
    gate(text("setup-series-runtime.mjs")),
  );
  const safe = (s) =>
    s.slice(
      s.indexOf("      const safe ="),
      s.indexOf(";\n", s.indexOf("      const safe =")) + 1,
    );
  assert.equal(
    safe(text("setup-diagnostic-ledger.mjs")),
    safe(text("setup-series-ledger.mjs")),
  );
});
for (const status of ["queued", "running", "failed", "complete"])
  test(`exclusive attempt cannot be reclaimed after ${status}`, (t) => {
    const { store, state } = temporary(t);
    if (status !== "queued") store.update(state, { status });
    assert.throws(() => store.claim(1, "fake-boundary", {}), /EEXIST/);
    assert.equal(store.read().nextOperation, null);
    assert.throws(
      () => store.update(state, { operation: 2 }),
      /IdentityChanged|NotContinuable/,
    );
  });
test("success is terminal with no next batch; same complete cleanup gate required", (t) => {
  const { store, state, root } = temporary(t);
  store.update(state, { status: "admitted" });
  const a = openDiagnosticAttempt(state, store),
    plan = a.loadPlan();
  const path = join(root, "result.json");
  writeFileSync(path, JSON.stringify(safeReceipt(state.attemptId, plan)));
  a.finish(path);
  assert.equal(store.read().runtimeStatus, "passed");
  store.update(state, { status: "complete" });
  assert.throws(() => openDiagnosticAttempt(state, store), /NotAdmitted/);
  assert.throws(() => a.loadPlan(), /AlreadyAllocated/);
  assert.equal(store.read().nextOperation, null);
});
for (const defect of [
  "local-restore",
  "response",
  "drain",
  "session",
  "consumption",
  "business",
  "shot",
  "state",
])
  test(`original gate rejects ${defect}`, (t) => {
    const { store, state, root } = temporary(t);
    store.update(state, { status: "admitted" });
    const a = openDiagnosticAttempt(state, store),
      plan = a.loadPlan(),
      r = safeReceipt(state.attemptId, plan);
    if (defect === "local-restore")
      r.captureResults[0].localState.entries[0].restored = false;
    if (defect === "response")
      r.accounting.authDeliveries[0].status = "forwarded";
    if (defect === "drain") r.authDrainSummary.pendingHandlers = 1;
    if (defect === "session")
      r.cleanupOutcomes[0].sessionReadbackVerified = false;
    if (defect === "consumption")
      r.cleanupOutcomes[0].consumedCleanupVerified = false;
    if (defect === "business") r.accounting.applicationMutationDeliveries = 1;
    if (defect === "shot") r.captureResults.pop();
    if (defect === "state") r.captureResults[0].stateEvidence.passed = false;
    const path = join(root, "result.json");
    writeFileSync(path, JSON.stringify(r));
    assert.throws(() => a.finish(path), /Unsafe/);
    assert.equal(store.read().status, "failed");
    assert.throws(() => store.claim(1, "x", {}), /EEXIST/);
  });
test("fair identity matches owner/parent/start/cwd/executable; reused/gone foreign chain refused", () => {
  const cwd = realpathSync(process.cwd()),
    exe = realpathSync(process.execPath);
  const submit = {
      pid: 10,
      parentPid: 1,
      startedAt: "s",
      cwd,
      executable: exe,
    },
    heavy = {
      pid: 20,
      parentPid: 10,
      startedAt: "h",
      cwd,
      executable: "/python",
    },
    phase = { pid: 30, parentPid: 20, startedAt: "p", cwd, executable: exe };
  const state = { submitIdentity: submit, heavyIdentity: heavy },
    byId = { 10: submit, 20: heavy, 30: phase },
    options = {
      owner: `20 ${cwd}\n`,
      phasePid: 30,
      parentPid: 20,
      read: (p) => byId[p],
    };
  assert.deepEqual(verifyFairAdmission(state, options), phase);
  for (const key of ["pid", "parentPid", "startedAt", "cwd", "executable"])
    assert.throws(
      () =>
        verifyFairAdmission(state, {
          ...options,
          read: (p) => (p === 20 ? { ...heavy, [key]: "foreign" } : byId[p]),
        }),
      /Mismatch/,
    );
  assert.throws(
    () => verifyFairAdmission(state, { ...options, read: () => null }),
    /Mismatch/,
  );
  assert.throws(
    () => verifyFairAdmission(state, { ...options, owner: `99 ${cwd}\n` }),
    /Mismatch/,
  );
});
test("queue wall and monotonic durations remain separate; elapsed difference is not a cause", () => {
  assert.deepEqual(
    diagnosticDuration(
      { wallTimeMs: 100, monotonicNs: "1000000" },
      { wallTimeMs: 90100, monotonicNs: "1001000000" },
    ),
    { wallElapsedMs: 90000, monotonicElapsedMs: 1000 },
  );
});
for (const scenario of [
  "success",
  "runtime-failure",
  "guard-unsafe",
  "preflight-failure",
  "identity-failure",
])
  test(`supervisor ${scenario}: one child, GO only after verified guard, no retry`, async (t) => {
    const { store, state } = temporary(t),
      events = [],
      c = fakeChild();
    let creates = 0;
    c.send = (m) => {
      c.sent.push(m);
      if (m.kind === "diagnostic-go") {
        events.push("go");
        store.update(state, {
          status: scenario === "runtime-failure" ? "failed" : "running",
          runtimeStatus: scenario === "runtime-failure" ? "failed" : "passed",
        });
        queueMicrotask(() => finish(c, scenario === "runtime-failure" ? 1 : 0));
      }
    };
    const report = await superviseDiagnostic({
      state,
      store,
      verifyPins() {
        events.push("pins");
        if (scenario === "preflight-failure")
          throw Error("DiagnosticPinnedInputChanged");
      },
      verifyAdmission() {
        events.push("fair");
        return { pid: 7 };
      },
      createChild() {
        creates++;
        queueMicrotask(() =>
          c.emit("message", { kind: "diagnostic-child-ready", pid: c.pid }),
        );
        return c;
      },
      capture() {
        events.push("identity");
        if (scenario === "identity-failure")
          throw Error("OwnedChildIdentityMismatch");
        return { pid: c.pid };
      },
      async startGuard() {
        events.push("guard");
        return {
          receipt: { childReverified: true },
          assertLive() {
            events.push("verified");
          },
          async close() {
            events.push("guard-close");
            return { safe: scenario !== "guard-unsafe" };
          },
        };
      },
      persist(r) {
        events.push("receipt");
        assert.equal(r.fullSuccess, scenario === "success");
      },
      wait: async (child) => {
        finish(child, 1);
        return true;
      },
    });
    assert.equal(creates, scenario === "preflight-failure" ? 0 : 1);
    assert.equal(
      store.read().status,
      scenario === "success" ? "complete" : "failed",
    );
    assert.equal(store.read().nextOperation, null);
    assert.equal(report.fullSuccess, scenario === "success");
    assert.equal(
      c.sent.filter((m) => m.kind === "diagnostic-go").length,
      ["preflight-failure", "identity-failure"].includes(scenario) ? 0 : 1,
    );
    assert.equal(
      events.filter((e) => e === "guard").length,
      ["preflight-failure", "identity-failure"].includes(scenario) ? 0 : 1,
    );
    assert.ok(
      !events.includes("go") ||
        events.indexOf("verified") < events.indexOf("go"),
    );
    assert.ok(
      !events.includes("guard-close") ||
        events.indexOf("guard-close") < events.indexOf("receipt"),
    );
  });
