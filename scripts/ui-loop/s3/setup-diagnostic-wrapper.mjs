// Future one-attempt launcher. Importing this module performs no operation.
import { spawn, fork } from "node:child_process";
import {
  readFileSync,
  writeFileSync,
  realpathSync,
  openSync,
  fsyncSync,
  closeSync,
} from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { sha256 } from "./recorded-build.mjs";
import {
  DIAGNOSTIC_ROOT,
  DIAGNOSTIC_BOUNDARY,
  exactDiagnosticOperation,
  verifyDiagnosticBoundary,
  createDiagnosticStore,
  diagnosticTime,
  diagnosticDuration,
} from "./setup-diagnostic-control.mjs";
import {
  readOwnedProcess,
  captureOwnedChild,
  verifyOwnedChild,
  startOwnedSleepGuard,
  waitOwnedExit,
} from "./owned-sleep-guard.mjs";
const wrapperPath = resolve("scripts/ui-loop/s3/setup-diagnostic-wrapper.mjs");
const runtimePath = resolve("scripts/ui-loop/s3/setup-diagnostic-runtime.mjs");
const cwd = realpathSync(process.cwd());
const executable = realpathSync(process.execPath);
export function sameIdentity(actual, expected) {
  return (
    !!actual &&
    !!expected &&
    ["pid", "parentPid", "startedAt", "cwd", "executable"].every(
      (k) => actual[k] === expected[k],
    )
  );
}
export function verifyFairAdmission(
  state,
  {
    read = readOwnedProcess,
    owner = readFileSync("/tmp/industrial-sas-ui-heavy.owner", "utf8"),
    phasePid = process.pid,
    parentPid = process.ppid,
  } = {},
) {
  const match = /^(\d+) (.+)\n?$/.exec(owner);
  const phase = read(phasePid),
    heavy = read(parentPid),
    submit = read(state.submitIdentity.pid);
  if (
    !match ||
    Number(match[1]) !== parentPid ||
    match[2] !== cwd ||
    !phase ||
    phase.parentPid !== parentPid ||
    phase.cwd !== cwd ||
    phase.executable !== executable ||
    !heavy ||
    heavy.parentPid !== state.submitIdentity.pid ||
    heavy.cwd !== cwd ||
    heavy.executable !== state.heavyIdentity?.executable ||
    !sameIdentity(heavy, state.heavyIdentity) ||
    !sameIdentity(submit, state.submitIdentity)
  )
    throw Error("DiagnosticFairIdentityMismatch");
  return phase;
}
export function waitReady(child, ms = 10000) {
  return new Promise((resolve, reject) => {
    const end = (error) => {
      clearTimeout(timer);
      child.off("message", message);
      child.off("exit", exited);
      child.off("error", failed);
      error ? reject(error) : resolve();
    };
    const message = (m) =>
      end(
        m?.kind === "diagnostic-child-ready" && m.pid === child.pid
          ? null
          : Error("DiagnosticReadyMismatch"),
      );
    const exited = () => end(Error("DiagnosticChildExitedBeforeReady"));
    const failed = () => end(Error("DiagnosticChildLaunchFailed"));
    const timer = setTimeout(() => end(Error("DiagnosticStartupDeadline")), ms);
    child.on("message", message);
    child.once("exit", exited);
    child.once("error", failed);
  });
}
const childExit = (child) =>
  child.exitCode !== null || child.signalCode !== null
    ? Promise.resolve(child.exitCode)
    : new Promise((resolve) => child.once("exit", resolve));
// Injectable orchestration seam for offline tests; production dependencies are fixed below.
export async function superviseDiagnostic({
  state,
  store,
  createChild,
  verifyAdmission,
  capture,
  startGuard,
  verifyPins,
  persist,
  now = diagnosticTime,
  wait = waitOwnedExit,
  verifyChild = verifyOwnedChild,
}) {
  const report = {
    kind: "single-operation1-supervision",
    attemptId: state.attemptId,
    boundarySha256: state.boundarySha256,
    requested: state.requested,
    admitted: now(),
    guard: null,
    childStarted: false,
    goSent: false,
    childExited: false,
    childExitCode: null,
    fullSuccess: false,
    error: null,
  };
  report.queue = diagnosticDuration(report.requested, report.admitted);
  let child, identity, guard;
  try {
    verifyPins();
    const phaseIdentity = verifyAdmission();
    if (store.read().status !== "queued")
      throw Error("DiagnosticStateNotQueued");
    child = createChild();
    report.childStarted = true;
    await waitReady(child);
    identity = capture(child);
    report.runnerIdentity = identity;
    guard = await startGuard(child, identity);
    report.guard = guard.receipt;
    verifyPins();
    verifyAdmission();
    guard.assertLive();
    state = store.update(state, {
      status: "admitted",
      admitted: report.admitted,
      phaseIdentity,
      runnerIdentity: identity,
      guard: guard.receipt,
    });
    child.send({
      kind: "diagnostic-go",
      attemptId: state.attemptId,
      boundarySha256: state.boundarySha256,
    });
    report.goSent = true;
    report.childExitCode = await childExit(child);
    report.childExited = true;
    report.guard = await guard.close();
    verifyPins();
    report.fullSuccess =
      report.childExitCode === 0 &&
      report.guard.safe === true &&
      store.read().runtimeStatus === "passed" &&
      store.read().status === "running";
    if (!report.fullSuccess)
      report.error = "DiagnosticChildOrAccountingFailure";
  } catch (error) {
    report.error = [
      "DiagnosticStateNotQueued",
      "DiagnosticFairIdentityMismatch",
      "DiagnosticReadyMismatch",
      "DiagnosticChildExitedBeforeReady",
      "DiagnosticStartupDeadline",
      "OwnedChildGone",
      "OwnedChildIdentityMismatch",
      "SleepGuardStartFailed",
      "DiagnosticPinnedInputChanged",
    ].includes(error?.message)
      ? error.message
      : "DiagnosticSupervisionFailure";
    if (error?.receipt) report.guard = error.receipt;
    if (child && !report.goSent) {
      // Before GO, runtime cannot navigate/authenticate. Stop only the verified own child if IPC abort does not exit.
      if (child.connected) child.send({ kind: "diagnostic-abort" });
      if (!(await wait(child))) {
        try {
          if (!identity) identity = capture(child);
          verifyChild(child, identity);
          child.kill("SIGTERM");
          await wait(child);
        } catch {
          report.childCleanupUnconfirmed = true;
        }
      }
    }
    if (child) {
      report.childExited = child.exitCode !== null || child.signalCode !== null;
      report.childExitCode = child.exitCode;
    }
    if (guard && report.childExited) report.guard = await guard.close();
  } finally {
    report.finished = now();
    report.phase = diagnosticDuration(report.admitted, report.finished);
    // Persist supervision even when runtime has already left a terminal failed ledger.
    persist(report);
    const current = store.read();
    if (!["failed", "complete"].includes(current.status))
      store.update(state, {
        status: report.fullSuccess ? "complete" : "failed",
        supervisionSafe: report.fullSuccess,
        finished: report.finished,
      });
  }
  return report;
}
async function submit() {
  exactDiagnosticOperation(process.argv.slice(2));
  const boundary = verifyDiagnosticBoundary(); // False release refuses before mkdir/spawn.
  if (boundary.nodeExecutable !== executable)
    throw Error("DiagnosticNodeExecutableMismatch");
  const identity = readOwnedProcess(process.pid);
  if (!identity || identity.cwd !== cwd || identity.executable !== executable)
    throw Error("DiagnosticSubmitIdentityMismatch");
  const store = createDiagnosticStore(),
    state = store.claim(1, sha256(readFileSync(DIAGNOSTIC_BOUNDARY)), identity);
  const heavy = spawn(
    "/usr/bin/python3",
    ["/tmp/industrial-ui-heavy.py", executable, wrapperPath, "--admitted", "1"],
    { cwd, stdio: "inherit", env: { ...process.env, VITEST_MAX_WORKERS: "1" } },
  );
  // The fair child waits for this exact identity record before admitting its own runner.
  await new Promise((resolve, reject) => {
    heavy.once("spawn", resolve);
    heavy.once("error", reject);
  });
  const heavyIdentity = captureOwnedChild(heavy, {
    cwd,
    executable: boundary.pythonExecutable,
  });
  store.update(state, { heavyIdentity });
  const code = await childExit(heavy);
  if (code !== 0 && !["failed", "complete"].includes(store.read().status))
    store.update(state, { status: "failed", reason: "fair-wrapper-exited" });
  process.exitCode = code === 0 && store.read().status === "complete" ? 0 : 1;
}
async function admitted() {
  exactDiagnosticOperation(process.argv.slice(3));
  verifyDiagnosticBoundary();
  const store = createDiagnosticStore();
  // Bounded local parent/child metadata handshake; no auth/browser/guard until verified.
  const deadline = performance.now() + 5000;
  while (!store.read().heavyIdentity && performance.now() < deadline)
    await new Promise((r) => setTimeout(r, 20));
  const state = store.read();
  if (state.boundarySha256 !== sha256(readFileSync(DIAGNOSTIC_BOUNDARY)))
    throw Error("DiagnosticBoundaryChanged");
  const report = await superviseDiagnostic({
    state,
    store,
    verifyPins: () => verifyDiagnosticBoundary(),
    verifyAdmission: () => verifyFairAdmission(state),
    createChild: () =>
      fork(runtimePath, ["5", "1"], {
        cwd,
        execPath: executable,
        stdio: ["inherit", "inherit", "inherit", "ipc"],
      }),
    capture: (child) => captureOwnedChild(child, { cwd, executable }),
    startGuard: startOwnedSleepGuard,
    persist: (report) => {
      const fd = openSync(
        resolve(DIAGNOSTIC_ROOT, "supervision.json"),
        "wx",
        0o600,
      );
      try {
        writeFileSync(fd, JSON.stringify(report, null, 2) + "\n");
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      const directory = openSync(DIAGNOSTIC_ROOT, "r");
      try {
        fsyncSync(directory);
      } finally {
        closeSync(directory);
      }
    },
  });
  process.exitCode = report.fullSuccess ? 0 : 1;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    if (process.argv[2] === "--admitted") await admitted();
    else await submit();
  } catch {
    console.error(
      "Diagnostic wrapper stopped; no retry permitted. Inspect retained state.",
    );
    process.exitCode = 1;
  }
}
