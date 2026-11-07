// Exclusive operation1 only. No auth/network/sleep assertions in this module.
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  openSync,
  fsyncSync,
  closeSync,
  renameSync,
  realpathSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { resolve, dirname } from "node:path";
import { sha256 } from "./recorded-build.mjs";
import { loadSetupBatch } from "./setup-series-plan.mjs";
import { readOwnedProcess } from "./owned-sleep-guard.mjs";
export const DIAGNOSTIC_ROOT = "output/ui-loop/s3/loop-5/setup-diagnostic-02";
export const DIAGNOSTIC_STATE = DIAGNOSTIC_ROOT + "/state";
export const DIAGNOSTIC_BOUNDARY =
  "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/setup-diagnostic02-operation-boundary.json";
export function exactDiagnosticOperation(args) {
  if (args.length !== 1 || args[0] !== "1")
    throw Error("DiagnosticOperation1Only");
  return 1;
}
export const diagnosticTime = () => ({
  wallTimeMs: Date.now(),
  monotonicNs: process.hrtime.bigint().toString(),
});
export function diagnosticDuration(start, end) {
  return {
    wallElapsedMs: end.wallTimeMs - start.wallTimeMs,
    monotonicElapsedMs:
      Number(BigInt(end.monotonicNs) - BigInt(start.monotonicNs)) / 1e6,
  };
}
export function verifyDiagnosticBoundary(
  boundary = JSON.parse(readFileSync(DIAGNOSTIC_BOUNDARY)),
  { requireRelease = true } = {},
) {
  if (
    requireRelease &&
    boundary.liveRelease !== "root-reviewed-single-setup-diagnostic-02"
  )
    throw Error("DiagnosticLiveNotReleased");
  if (
    boundary.operation !== 1 ||
    boundary.shots !== 8 ||
    boundary.contexts !== 9 ||
    boundary.documents !== 10 ||
    boundary.phases !== 10 ||
    boundary.attempts !== 1 ||
    boundary.stateDirectory !== DIAGNOSTIC_STATE
  )
    throw Error("DiagnosticScopeMismatch");
  for (const [path, expected] of Object.entries({
    ...boundary.fileHashes,
    ...boundary.immutableStoppedInputs,
  }))
    if (sha256(readFileSync(path)) !== expected)
      throw Error("DiagnosticPinnedInputChanged");
  const plan = loadSetupBatch(1);
  if (
    JSON.stringify([...new Set(plan.shots.map((s) => s.screen.id))]) !==
      JSON.stringify(["fg-filters", "fg-product-batches"]) ||
    plan.shots.length !== 8 ||
    plan.contexts !== 9 ||
    plan.documents !== 10 ||
    plan.phases !== 10
  )
    throw Error("DiagnosticPlanChanged");
  return boundary;
}
export function createDiagnosticStore(directory = DIAGNOSTIC_STATE) {
  const path = resolve(directory, "attempt.json");
  const save = (value) => {
    const temp = resolve(directory, `receipt-${randomUUID()}.tmp`);
    const fd = openSync(temp, "wx", 0o600);
    try {
      writeFileSync(fd, JSON.stringify(value, null, 2) + "\n");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, path);
    const dir = openSync(directory, "r");
    try {
      fsyncSync(dir);
    } finally {
      closeSync(dir);
    }
  };
  const read = () => JSON.parse(readFileSync(path));
  return {
    claim(operation, boundarySha256, submitIdentity) {
      if (operation !== 1) throw Error("DiagnosticOperation1Only");
      mkdirSync(dirname(resolve(directory)), { recursive: true, mode: 0o700 });
      mkdirSync(directory, { mode: 0o700 }); // EEXIST permanently blocks another attempt.
      const fd = openSync(resolve(directory, "attempt.lock"), "wx", 0o600);
      try {
        writeFileSync(
          fd,
          "exclusive single diagnostic attempt; never remove or reuse\n",
        );
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      const value = {
        operation: 1,
        attemptId: randomUUID(),
        status: "queued",
        boundarySha256,
        submitIdentity,
        requested: diagnosticTime(),
        runtimeStatus: "not-started",
        nextOperation: null,
      };
      save(value);
      return value;
    },
    read,
    update(expected, patch) {
      const value = read();
      if (
        value.operation !== 1 ||
        value.attemptId !== expected.attemptId ||
        value.boundarySha256 !== expected.boundarySha256 ||
        value.nextOperation !== null ||
        ["complete", "failed"].includes(value.status)
      )
        throw Error("DiagnosticStateNotContinuable");
      const next = { ...value, ...patch };
      if (
        next.operation !== 1 ||
        next.nextOperation !== null ||
        next.attemptId !== value.attemptId ||
        next.boundarySha256 !== value.boundarySha256
      )
        throw Error("DiagnosticStateIdentityChanged");
      save(next);
      return next;
    },
  };
}
export async function awaitDiagnosticGuard({
  checkBoundary = () => verifyDiagnosticBoundary(),
  readState = () => createDiagnosticStore().read(),
} = {}) {
  if (
    process.argv.length !== 4 ||
    process.argv[2] !== "5" ||
    process.argv[3] !== "1" ||
    !process.send ||
    !process.connected
  )
    throw Error("DiagnosticOwnedChildRequired");
  checkBoundary();
  process.send({ kind: "diagnostic-child-ready", pid: process.pid });
  const message = await new Promise((resolve, reject) => {
    const finish = (error, value) => {
      clearTimeout(timer);
      process.off("message", onMessage);
      process.off("disconnect", onDisconnect);
      error ? reject(error) : resolve(value);
    };
    const onMessage = (m) =>
      m?.kind === "diagnostic-go"
        ? finish(null, m)
        : finish(Error("DiagnosticHandoffRefused"));
    const onDisconnect = () => finish(Error("DiagnosticParentDisconnected"));
    const timer = setTimeout(
      () => finish(Error("DiagnosticHandoffDeadline")),
      10000,
    );
    process.on("message", onMessage);
    process.once("disconnect", onDisconnect);
  });
  const state = readState();
  const actual = readOwnedProcess(process.pid);
  if (
    !actual ||
    ["pid", "parentPid", "startedAt", "cwd", "executable"].some(
      (k) => actual[k] !== state.runnerIdentity?.[k],
    ) ||
    state.status !== "admitted" ||
    state.phaseIdentity?.pid !== process.ppid ||
    state.runnerIdentity?.pid !== process.pid ||
    state.runnerIdentity?.parentPid !== process.ppid ||
    state.runnerIdentity?.cwd !== realpathSync(process.cwd()) ||
    state.runnerIdentity?.executable !== realpathSync(process.execPath) ||
    state.guard?.childReverified !== true ||
    message.boundarySha256 !== state.boundarySha256 ||
    message.attemptId !== state.attemptId ||
    sha256(readFileSync(DIAGNOSTIC_BOUNDARY)) !== state.boundarySha256
  )
    throw Error("DiagnosticHandoffIdentityMismatch");
  return state;
}
