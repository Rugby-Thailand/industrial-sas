import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  readFileSync,
  writeFileSync,
  mkdtempSync,
  mkdirSync,
  existsSync,
  realpathSync,
  openSync,
  closeSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { submitRemaining } from "./remaining-setup-wrapper.mjs";
import {
  REMAINING_BOUNDARY,
  createRemainingStore,
  verifyRemainingBoundary,
} from "./remaining-setup-control.mjs";
import {
  captureStartupChild,
  safeStartupDiagnostic,
} from "./setup-startup-diagnostics.mjs";
import { REMAINING_ROOT } from "./remaining-setup-ledger.mjs";
import { waitOwnedExit } from "./owned-sleep-guard.mjs";
const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const oldPin =
  "/Applications/Xcode.app/Contents/Developer/Library/Frameworks/Python3.framework/Versions/3.9/bin/python3.9";
const exactPin =
  "/Applications/Xcode.app/Contents/Developer/Library/Frameworks/Python3.framework/Versions/3.9/Resources/Python.app/Contents/MacOS/Python";
test("exact machine metadata correction, not an executable allowlist or fallback", () => {
  const b = verifyRemainingBoundary(undefined, { requireRelease: false });
  assert.equal(b.pythonExecutable, exactPin);
  assert.equal(b.liveRelease, false);
  assert.equal(existsSync(REMAINING_ROOT), false);
  assert.throws(() => verifyRemainingBoundary(), /LiveNotReleased/);
});
test("static diagnostic redaction strips messages, paths, arguments and environments", () => {
  const r = safeStartupDiagnostic(
    "capture-heavy",
    {
      message: "OwnedChildIdentityMismatch",
      stack: "SECRET",
      env: { SECRET: "secret" },
    },
    { executableMatches: false, cwdMatches: true, raw: "SECRET" },
  );
  assert.equal(r.phase, "capture-heavy");
  assert.equal(r.error, "OwnedChildIdentityMismatch");
  assert.equal(r.predicates.executableMatches, false);
  assert.ok(!JSON.stringify(r).includes("SECRET"));
  assert.equal(
    safeStartupDiagnostic("SECRET", { message: "SECRET" }).error,
    "StartupFailure",
  );
  assert.equal(safeStartupDiagnostic("SECRET", {}).phase, "unknown");
});
for (const field of ["pid", "parentPid", "startedAt", "cwd", "executable"])
  test(`strict identity predicate retains ${field} negative`, () => {
    const actual = {
        pid: 22,
        parentPid: process.pid,
        startedAt: "start",
        cwd: realpathSync(process.cwd()),
        executable: realpathSync(process.execPath),
      },
      child = { pid: 22, exitCode: null, signalCode: null };
    let reads = 0;
    const read = () =>
      ++reads === 1 ? actual : { ...actual, [field]: "foreign" };
    assert.throws(
      () =>
        captureStartupChild(
          child,
          { cwd: actual.cwd, executable: actual.executable },
          read,
        ),
      (e) => {
        assert.equal(e.message, "OwnedChildIdentityMismatch");
        assert.equal(e.startupPredicates.referenceStable, false);
        return true;
      },
    );
  });
for (const scenario of ["old-pin-red", "exact-pin-green"])
  test(`real submit→Python scheduler→phase→waiting Node: ${scenario}`, async (t) => {
    const root = mkdtempSync(join(tmpdir(), "s3-remaining-chain-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const store = createRemainingStore(2, join(root, "state")),
      pin = scenario === "old-pin-red" ? oldPin : exactPin,
      output = resolve("output/ui-loop/s3/offline-remaining-setup/chain-tests");
    mkdirSync(output, { recursive: true });
    const caseDir = join(output, `${scenario}-${Date.now()}`);
    mkdirSync(caseDir);
    const logFd = openSync(join(caseDir, "scheduler.log"), "wx", 0o600);
    let heavy;
    const boundary = verifyRemainingBoundary(undefined, {
      requireRelease: false,
    });
    const options = {
      store,
      checkBoundary: () => ({ ...boundary, pythonExecutable: pin }),
      boundaryHash: () => sha(REMAINING_BOUNDARY),
      createHeavy: () => {
        heavy = spawn(
          "/usr/bin/python3",
          [
            "/tmp/industrial-ui-heavy.py",
            process.execPath,
            resolve("scripts/ui-loop/s3/remaining-setup-chain-fixture.mjs"),
            "phase",
            "2",
          ],
          {
            cwd: process.cwd(),
            stdio: ["ignore", logFd, logFd],
            env: {
              ...process.env,
              UI_HEAVY_TEST_ROOT: join(root, "scheduler"),
              UI_HEAVY_TEST_STAGE: "3",
              S3_OFFLINE_CHAIN_ROOT: root,
            },
          },
        );
        return heavy;
      },
      persist: (r) =>
        writeFileSync(store.paths.submit, JSON.stringify(r, null, 2) + "\n", {
          flag: "wx",
        }),
    };
    let outcome;
    try {
      if (scenario === "old-pin-red")
        await assert.rejects(submitRemaining(2, options), (e) => {
          assert.equal(e.message, "OwnedChildIdentityMismatch");
          assert.equal(e.startupPredicates.executableMatches, false);
          return true;
        });
      else assert.equal(await submitRemaining(2, options), 0);
      assert.ok(heavy);
      assert.equal(await waitOwnedExit(heavy, 10000), true);
      const state = store.read(),
        submit = JSON.parse(readFileSync(store.paths.submit)),
        phase = JSON.parse(readFileSync(store.paths.supervision));
      if (scenario === "old-pin-red") {
        assert.equal(state.status, "failed");
        assert.equal(submit.diagnostic.phase, "capture-heavy");
        assert.equal(submit.diagnostic.predicates.executableMatches, false);
        assert.equal(phase.childStarted, false);
        assert.equal(phase.goSent, false);
        assert.equal(heavy.exitCode, 1);
      } else {
        assert.equal(state.status, "complete");
        assert.equal(state.heavyIdentity.executable, exactPin);
        assert.equal(phase.fullSuccess, true);
        assert.equal(phase.childStarted, true);
        assert.equal(phase.goSent, true);
        assert.equal(phase.childExited, true);
        assert.equal(phase.guard.nativeGuardCreated, false);
        assert.equal(phase.guard.safe, true);
        assert.equal(heavy.exitCode, 0);
        const child = JSON.parse(
          readFileSync(join(store.paths.operationRoot, "harmless-child.json")),
        );
        assert.equal(child.identity.pid, state.runnerIdentity.pid);
        assert.equal(child.identity.startedAt, state.runnerIdentity.startedAt);
        assert.equal(child.identity.parentPid, state.phaseIdentity.pid);
        assert.equal(state.phaseIdentity.parentPid, state.heavyIdentity.pid);
        assert.equal(state.heavyIdentity.parentPid, state.submitIdentity.pid);
        assert.equal(child.authOrNetworkCalls, 0);
      }
      assert.equal(state.nextOperation, null);
      if (scenario === "exact-pin-green") {
        assert.equal(store.readSeries().status, "supervised");
        assert.throws(() => store.claim(2, "again", {}), /EEXIST/);
        assert.equal(store.finalize().nextOperation, 3);
        const next = createRemainingStore(3, join(root, "state"));
        const badOptions = {
          ...options,
          store: next,
          createHeavy: () => {
            heavy = spawn(
              "/usr/bin/python3",
              [
                "/tmp/industrial-ui-heavy.py",
                process.execPath,
                resolve("scripts/ui-loop/s3/remaining-setup-chain-fixture.mjs"),
                "phase",
                "3",
              ],
              {
                cwd: process.cwd(),
                stdio: ["ignore", logFd, logFd],
                env: {
                  ...process.env,
                  UI_HEAVY_TEST_ROOT: join(root, "scheduler"),
                  UI_HEAVY_TEST_STAGE: "3",
                  S3_OFFLINE_CHAIN_ROOT: root,
                  S3_OFFLINE_CHAIN_SCENARIO: "bad-response",
                },
              },
            );
            return heavy;
          },
          persist: (r) =>
            writeFileSync(
              next.paths.submit,
              JSON.stringify(r, null, 2) + "\n",
              { flag: "wx" },
            ),
        };
        assert.equal(await submitRemaining(3, badOptions), 1);
        assert.equal(await waitOwnedExit(heavy, 10000), true);
        assert.equal(next.readSeries().status, "failed");
        assert.equal(next.readSeries().nextOperation, null);
        assert.throws(
          () =>
            createRemainingStore(4, join(root, "state")).claim(
              4,
              sha(REMAINING_BOUNDARY),
              {},
            ),
          /EEXIST/,
        );
        assert.equal(existsSync(join(root, "operations/op-04")), false);
      } else assert.throws(() => store.claim(2, "again", {}), /EEXIST/);
      assert.equal(existsSync(join(root, "scheduler/owner")), false);
      assert.deepEqual(
        JSON.parse(readFileSync(join(root, "scheduler/queue.json"))).waiting,
        [],
      );
      outcome = {
        scenario,
        passed: true,
        heavyExitCode: heavy.exitCode,
        permanentOperationReplayRefused: true,
        followingFailureStopsSeries: scenario === "exact-pin-green",
        disposableSchedulerReleased: true,
        nativeCaffeinate: 0,
        authRuntimeBrowserNetwork: 0,
        state,
        submit,
        phase,
      };
    } finally {
      if (heavy)
        assert.equal(
          await waitOwnedExit(heavy, 10000),
          true,
          "Owned harmless scheduler must exit normally",
        );
      closeSync(logFd);
      for (const name of [
        "state/series.json",
        "state/claim.lock",
        "state/operation-02.lock",
        "state/operation-03.lock",
        ...[2, 3].flatMap((n) =>
          [
            "submit-startup.json",
            "supervision.json",
            "harmless-child.json",
            "capture/runtime-remaining-setup.json",
          ].map((p) => `operations/op-0${n}/${p}`),
        ),
      ])
        if (existsSync(join(root, name)))
          writeFileSync(
            join(caseDir, name.replaceAll("/", "-")),
            readFileSync(join(root, name)),
          );
      if (outcome)
        writeFileSync(
          join(caseDir, "result.json"),
          JSON.stringify(outcome, null, 2) + "\n",
        );
    }
  });
