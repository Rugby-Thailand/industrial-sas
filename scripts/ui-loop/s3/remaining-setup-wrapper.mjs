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
  REMAINING_BOUNDARY,
  exactRemainingOperation,
  verifyRemainingBoundary,
  createRemainingStore,
} from "./remaining-setup-control.mjs";
import { diagnosticTime } from "./setup-diagnostic-control.mjs";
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
const wrapperPath = resolve("scripts/ui-loop/s3/remaining-setup-wrapper.mjs");
const runtimePath = resolve("scripts/ui-loop/s3/remaining-setup-runtime.mjs");
const cwd = realpathSync(process.cwd()),
  executable = realpathSync(process.execPath);
const childExit = (c) =>
  c.exitCode !== null || c.signalCode !== null
    ? Promise.resolve(c.exitCode)
    : new Promise((r) => c.once("exit", r));
function durableReport(store, name, report) {
  const fd = openSync(resolve(store.paths.operationRoot, name), "wx", 0o600);
  try {
    writeFileSync(fd, JSON.stringify(report, null, 2) + "\n");
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  const d = openSync(store.paths.operationRoot, "r");
  try {
    fsyncSync(d);
  } finally {
    closeSync(d);
  }
}
// I/O injection is only for imported credential-free tests; CLI has no override flags/env mode.
export async function submitRemaining(
  number,
  {
    checkBoundary = () => verifyRemainingBoundary(),
    store = createRemainingStore(number),
    boundaryHash = () => sha256(readFileSync(REMAINING_BOUNDARY)),
    createHeavy = () =>
      spawn(
        "/usr/bin/python3",
        [
          "/tmp/industrial-ui-heavy.py",
          executable,
          wrapperPath,
          "--admitted",
          String(number),
        ],
        {
          cwd,
          stdio: "inherit",
          env: { ...process.env, VITEST_MAX_WORKERS: "1" },
        },
      ),
    persist = (r) =>
      durableReport(store, "submit-startup.json", { ...r, operation: number }),
  } = {},
) {
  let phase = "preflight",
    state;
  const report = {
    kind: "remaining-setup-submit",
    operation: number,
    started: diagnosticTime(),
    heavyIdentityPersisted: false,
    completed: false,
    diagnostic: null,
  };
  try {
    exactRemainingOperation([String(number)]);
    const boundary = checkBoundary();
    if (boundary.nodeExecutable !== executable)
      throw Error("DiagnosticNodeExecutableMismatch");
    phase = "submit-identity";
    const identity = readOwnedProcess(process.pid);
    if (!identity || identity.cwd !== cwd || identity.executable !== executable)
      throw Error("DiagnosticSubmitIdentityMismatch");
    phase = "claim";
    state = store.claim(number, boundaryHash(), identity);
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
export async function admitRemaining(
  number,
  {
    checkBoundary = () => verifyRemainingBoundary(),
    store = createRemainingStore(number),
    boundaryHash = () => sha256(readFileSync(REMAINING_BOUNDARY)),
    readOwner = () =>
      readFileSync("/tmp/industrial-sas-ui-heavy.owner", "utf8"),
    createChild = () =>
      fork(runtimePath, ["5", String(number)], {
        cwd,
        execPath: executable,
        stdio: ["inherit", "inherit", "inherit", "ipc"],
      }),
    startGuard = startOwnedSleepGuard,
    persist = (r) =>
      durableReport(store, "supervision.json", {
        ...r,
        kind: "remaining-setup-supervision",
        operation: number,
      }),
  } = {},
) {
  exactRemainingOperation([String(number)]);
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
      const number = exactRemainingOperation(process.argv.slice(3));
      process.exitCode = (await admitRemaining(number)).fullSuccess ? 0 : 1;
    } else {
      const number = exactRemainingOperation(process.argv.slice(2));
      process.exitCode = await submitRemaining(number);
      if (process.exitCode === 0) createRemainingStore(number).finalize();
    }
  } catch (error) {
    console.error(
      JSON.stringify({
        kind: "remaining-setup-stopped",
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
