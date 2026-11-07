// Rebind preserved supervisor cases to the new sequential ledger; no native guard/auth.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { createRemainingStore } from "./remaining-setup-ledger.mjs";
import { diagnosticDuration } from "./setup-diagnostic-control.mjs";
import {
  superviseDiagnostic,
  verifyFairAdmission,
} from "./setup-diagnostic-wrapper.mjs";
function temporary(t) {
  const root = mkdtempSync(join(tmpdir(), "s3-diagnostic-offline-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = createRemainingStore(2, join(root, "state"));
  const state = store.claim(2, "fake-boundary", { pid: 42 });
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
