import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import {
  verifyOwnedChild,
  captureOwnedChild,
  startOwnedSleepGuard,
  waitOwnedExit,
} from "./owned-sleep-guard.mjs";
const identity = {
  pid: 41,
  parentPid: 40,
  startedAt: "known-start",
  cwd: realpathSync(process.cwd()),
  executable: realpathSync(process.execPath),
};
function child(pid) {
  const c = new EventEmitter();
  Object.assign(c, {
    pid,
    exitCode: null,
    signalCode: null,
    kills: [],
    kill(signal) {
      this.kills.push(signal);
      this.signalCode = signal;
      this.emit("exit", null, signal);
      return true;
    },
  });
  return c;
}
function fixtures(options = {}) {
  const runner = child(41),
    guard = child(42),
    g = {
      ...identity,
      pid: 42,
      parentPid: 40,
      executable: "/usr/bin/caffeinate",
    },
    calls = [];
  const read = (pid) => (pid === 41 ? identity : g);
  return {
    runner,
    guard,
    g,
    calls,
    options: {
      parentPid: 40,
      read,
      launch(command, args, opts) {
        calls.push({ command, args, opts });
        queueMicrotask(() => guard.emit("spawn"));
        return guard;
      },
      waitExit: async (c) => c.exitCode !== null || c.signalCode !== null,
      ...options,
    },
  };
}
for (const key of ["pid", "parentPid", "startedAt", "cwd", "executable"])
  test(`mismatched ${key} rejects before any guard launch`, async () => {
    const f = fixtures({
      read: () => ({ ...identity, [key]: "reused-or-foreign" }),
    });
    await assert.rejects(
      startOwnedSleepGuard(f.runner, identity, f.options),
      /IdentityMismatch/,
    );
    assert.equal(f.calls.length, 0);
  });
test("gone or already exited child refuses, no PID-only guard", async () => {
  for (const gone of [null, { error: "IdentityUnavailable" }]) {
    const f = fixtures({ read: () => gone });
    await assert.rejects(startOwnedSleepGuard(f.runner, identity, f.options));
    assert.equal(f.calls.length, 0);
  }
  const f = fixtures();
  f.runner.exitCode = 0;
  assert.throws(
    () => verifyOwnedChild(f.runner, identity, f.options.read),
    /Gone/,
  );
});
test("exact guard argv and target recheck; normal target/guard exit safe", async () => {
  const f = fixtures(),
    handle = await startOwnedSleepGuard(f.runner, identity, f.options);
  assert.deepEqual(f.calls, [
    {
      command: "/usr/bin/caffeinate",
      args: ["-i", "-s", "-w", "41"],
      opts: { cwd: identity.cwd, stdio: "ignore" },
    },
  ]);
  handle.assertLive();
  f.runner.exitCode = 0;
  f.guard.exitCode = 0;
  f.guard.emit("exit", 0);
  const r = await handle.close();
  assert.equal(r.safe, true);
  assert.equal(r.cleanup, "guard-exited");
  assert.equal(r.childReverified, true);
  assert.deepEqual(f.guard.kills, []);
});
test("target reused during guard start: no GO; only exact verified guard stopped", async () => {
  const f = fixtures();
  let reads = 0;
  f.options.read = (pid) =>
    pid === 41
      ? ++reads === 1
        ? identity
        : { ...identity, startedAt: "reused" }
      : f.g;
  await assert.rejects(
    startOwnedSleepGuard(f.runner, identity, f.options),
    (e) => {
      assert.equal(e.receipt.childReverified, false);
      assert.equal(e.receipt.safe, false);
      assert.equal(e.receipt.cleanup, "owned-guard-stopped");
      return true;
    },
  );
  assert.deepEqual(f.guard.kills, ["SIGTERM"]);
  assert.deepEqual(f.runner.kills, []);
});
test("unverified guard is never signalled", async () => {
  const f = fixtures();
  f.options.read = (pid) =>
    pid === 41 ? identity : { ...f.g, parentPid: 999 };
  await assert.rejects(
    startOwnedSleepGuard(f.runner, identity, f.options),
    (e) => {
      assert.equal(e.receipt.cleanup, "guard-identity-unconfirmed");
      return true;
    },
  );
  assert.deepEqual(f.guard.kills, []);
});
test("early guard exit remains unsafe after target completes", async () => {
  const f = fixtures(),
    h = await startOwnedSleepGuard(f.runner, identity, f.options);
  f.guard.exitCode = 0;
  f.guard.emit("exit", 0);
  f.runner.exitCode = 0;
  assert.equal((await h.close()).safe, false);
  assert.equal(h.receipt.earlyExit, true);
});
test("running target never killed or timed out by guard close", async () => {
  const f = fixtures(),
    h = await startOwnedSleepGuard(f.runner, identity, f.options);
  assert.equal((await h.close()).cleanup, "runner-still-active");
  assert.deepEqual(f.runner.kills, []);
  assert.deepEqual(f.guard.kills, []);
});
test("stuck owned guard cleanup verifies identity and signals only its handle", async () => {
  const f = fixtures(),
    h = await startOwnedSleepGuard(f.runner, identity, f.options);
  f.runner.exitCode = 0;
  const r = await h.close();
  assert.equal(r.safe, true);
  assert.equal(r.cleanup, "owned-guard-stopped");
  assert.deepEqual(f.guard.kills, ["SIGTERM"]);
});
test("reused guard during cleanup is unsafe and never signalled", async () => {
  const f = fixtures();
  let changed = false;
  f.options.read = (p) =>
    p === 41 ? identity : changed ? { ...f.g, startedAt: "reused" } : f.g;
  const h = await startOwnedSleepGuard(f.runner, identity, f.options);
  changed = true;
  f.runner.exitCode = 0;
  const r = await h.close();
  assert.equal(r.safe, false);
  assert.equal(r.cleanup, "guard-identity-unconfirmed");
  assert.deepEqual(f.guard.kills, []);
});
test("guard close deadline remains unsafe", async () => {
  const f = fixtures({ waitExit: async () => false }),
    h = await startOwnedSleepGuard(f.runner, identity, f.options);
  f.runner.exitCode = 0;
  assert.equal((await h.close()).cleanup, "guard-close-unconfirmed");
  assert.equal(h.receipt.safe, false);
});
test("actual disposable Node identity proves PID/start/parent/cwd/executable; no caffeinate/network/browser", async () => {
  const c = spawn(process.execPath, ["-e", "process.stdin.resume()"], {
    cwd: process.cwd(),
    stdio: ["pipe", "ignore", "ignore"],
  });
  await new Promise((resolve, reject) => {
    c.once("spawn", resolve);
    c.once("error", reject);
  });
  try {
    const actual = captureOwnedChild(c, {
      executable: realpathSync(process.execPath),
    });
    assert.equal(actual.pid, c.pid);
    assert.equal(actual.parentPid, process.pid);
    assert.ok(actual.startedAt);
    verifyOwnedChild(c, actual);
    assert.throws(
      () => verifyOwnedChild(c, { ...actual, startedAt: "reused" }),
      /IdentityMismatch/,
    );
  } finally {
    c.stdin.end();
    assert.equal(await waitOwnedExit(c), true);
  }
  assert.equal(c.exitCode, 0);
});
