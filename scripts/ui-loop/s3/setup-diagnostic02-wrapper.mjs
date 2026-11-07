// Distinct false-release revision. Native/live entry is never invoked by offline tests.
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
} from "./setup-diagnostic02-control.mjs";
import {
  readOwnedProcess,
  captureOwnedChild,
  startOwnedSleepGuard,
} from "./owned-sleep-guard.mjs";
import {
  superviseDiagnostic,
  verifyFairAdmission,
} from "./setup-diagnostic-wrapper.mjs";
import {
  captureStartupChild,
  safeStartupDiagnostic,
} from "./setup-startup-diagnostics.mjs";
const wrapperPath = resolve(
  "scripts/ui-loop/s3/setup-diagnostic02-wrapper.mjs",
);
const runtimePath = resolve(
  "scripts/ui-loop/s3/setup-diagnostic02-runtime.mjs",
);
const cwd = realpathSync(process.cwd()),
  executable = realpathSync(process.execPath);
const childExit = (c) =>
  c.exitCode !== null || c.signalCode !== null
    ? Promise.resolve(c.exitCode)
    : new Promise((r) => c.once("exit", r));
function durableReport(name, report) {
  const fd = openSync(resolve(DIAGNOSTIC_ROOT, name), "wx", 0o600);
  try {
    writeFileSync(fd, JSON.stringify(report, null, 2) + "\n");
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  const d = openSync(DIAGNOSTIC_ROOT, "r");
  try {
    fsyncSync(d);
  } finally {
    closeSync(d);
  }
}
// I/O injection is only for imported credential-free tests; CLI has no override flags/env mode.
export async function submitDiagnostic({
  checkBoundary = () => verifyDiagnosticBoundary(),
  store = createDiagnosticStore(),
  boundaryHash = () => sha256(readFileSync(DIAGNOSTIC_BOUNDARY)),
  createHeavy = () =>
    spawn(
      "/usr/bin/python3",
      [
        "/tmp/industrial-ui-heavy.py",
        executable,
        wrapperPath,
        "--admitted",
        "1",
      ],
      {
        cwd,
        stdio: "inherit",
        env: { ...process.env, VITEST_MAX_WORKERS: "1" },
      },
    ),
  persist = (r) => durableReport("submit-startup.json", r),
} = {}) {
  let phase = "preflight",
    state;
  const report = {
    kind: "single-diagnostic02-submit",
    started: diagnosticTime(),
    heavyIdentityPersisted: false,
    completed: false,
    diagnostic: null,
  };
  try {
    const boundary = checkBoundary();
    if (boundary.nodeExecutable !== executable)
      throw Error("DiagnosticNodeExecutableMismatch");
    phase = "submit-identity";
    const identity = readOwnedProcess(process.pid);
    if (!identity || identity.cwd !== cwd || identity.executable !== executable)
      throw Error("DiagnosticSubmitIdentityMismatch");
    phase = "claim";
    state = store.claim(1, boundaryHash(), identity);
    report.attemptId = state.attemptId;
    phase = "spawn-heavy";
    const heavy = createHeavy();
    await new Promise((r, j) => {
      heavy.once("spawn", r);
      heavy.once("error", j);
    });
    phase = "capture-heavy";
    const heavyIdentity = captureStartupChild(heavy, {
      cwd,
      executable: boundary.pythonExecutable,
    });
    phase = "record-heavy";
    store.update(state, { heavyIdentity });
    report.heavyIdentityPersisted = true;
    phase = "wait-heavy";
    const code = await childExit(heavy);
    report.heavyExitCode = code;
    if (code !== 0 && !["failed", "complete"].includes(store.read().status))
      store.update(state, { status: "failed", reason: "fair-wrapper-exited" });
    report.completed = code === 0 && store.read().status === "complete";
    phase = "complete";
    return report.completed ? 0 : 1;
  } catch (error) {
    error.startupPhase = phase;
    report.diagnostic = safeStartupDiagnostic(
      phase,
      error,
      error?.startupPredicates,
    );
    throw error;
  } finally {
    report.finished = diagnosticTime();
    if (state) persist(report);
  }
}
export async function admitDiagnostic({
  checkBoundary = () => verifyDiagnosticBoundary(),
  store = createDiagnosticStore(),
  boundaryHash = () => sha256(readFileSync(DIAGNOSTIC_BOUNDARY)),
  readOwner = () => readFileSync("/tmp/industrial-sas-ui-heavy.owner", "utf8"),
  createChild = () =>
    fork(runtimePath, ["5", "1"], {
      cwd,
      execPath: executable,
      stdio: ["inherit", "inherit", "inherit", "ipc"],
    }),
  startGuard = startOwnedSleepGuard,
  persist = (r) => durableReport("supervision.json", r),
} = {}) {
  checkBoundary();
  const deadline = performance.now() + 5000;
  while (!store.read().heavyIdentity && performance.now() < deadline)
    await new Promise((r) => setTimeout(r, 20));
  const state = store.read();
  if (state.boundarySha256 !== boundaryHash())
    throw Error("DiagnosticBoundaryChanged");
  return superviseDiagnostic({
    state,
    store,
    verifyPins: checkBoundary,
    verifyAdmission: () => verifyFairAdmission(state, { owner: readOwner() }),
    createChild,
    capture: (c) => captureOwnedChild(c, { cwd, executable }),
    startGuard,
    persist,
  });
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    if (process.argv[2] === "--admitted") {
      exactDiagnosticOperation(process.argv.slice(3));
      process.exitCode = (await admitDiagnostic()).fullSuccess ? 0 : 1;
    } else {
      exactDiagnosticOperation(process.argv.slice(2));
      process.exitCode = await submitDiagnostic();
    }
  } catch (error) {
    console.error(
      JSON.stringify({
        kind: "diagnostic02-stopped",
        ...safeStartupDiagnostic(
          error?.startupPhase,
          error,
          error?.startupPredicates,
        ),
      }),
    );
    process.exitCode = 1;
  }
}
