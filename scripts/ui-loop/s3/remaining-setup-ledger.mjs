// New finite ledger. It never reads old state as admission or launches a next phase.
import {
  mkdirSync,
  readFileSync,
  existsSync,
  openSync,
  writeFileSync,
  fsyncSync,
  closeSync,
  renameSync,
  unlinkSync,
} from "node:fs";
import { resolve, dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { loadSetupBatch } from "./setup-series-plan.mjs";
import { sha256 } from "./recorded-build.mjs";
import { diagnosticTime } from "./setup-diagnostic-control.mjs";
export const REMAINING_ROOT = "output/ui-loop/s3/loop-5/setup-remaining-02-10";
export const REMAINING_STATE = REMAINING_ROOT + "/state";
export const ACCEPTED02_SHA256 =
  "bac5c2c3f2c8e7a68511c76ac48d0035ac2b7ada95511fb78fccea658d02ed34";
const binding = {
  source: "bcdabcf366ba52216fcc6dadf9048a4b260fbbe8",
  build: "Y25a37TZriCUpCaMx-gY0",
};
export function exactRemainingOperation(args) {
  if (args.length !== 1 || !/^([2-9]|10)$/.test(args[0]))
    throw Error("RemainingOperation2Through10Only");
  return Number(args[0]);
}
export function createRemainingStore(number, directory = REMAINING_STATE) {
  exactRemainingOperation([String(number)]);
  const statePath = resolve(directory, "series.json"),
    claimPath = resolve(directory, "claim.lock");
  const operationRoot = resolve(
    dirname(directory),
    "operations",
    `op-${String(number).padStart(2, "0")}`,
  );
  const paths = {
    operationRoot,
    supervision: join(operationRoot, "supervision.json"),
    submit: join(operationRoot, "submit-startup.json"),
    runtime: join(operationRoot, "capture/runtime-remaining-setup.json"),
  };
  const readSeries = () => JSON.parse(readFileSync(statePath));
  const save = (value) => {
    const temp = resolve(directory, `state-${randomUUID()}.tmp`),
      fd = openSync(temp, "wx", 0o600);
    try {
      writeFileSync(fd, JSON.stringify(value, null, 2) + "\n");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, statePath);
    const d = openSync(directory, "r");
    try {
      fsyncSync(d);
    } finally {
      closeSync(d);
    }
  };
  const current = () => {
    const s = readSeries();
    if (s.current?.operation !== number)
      throw Error("RemainingCurrentOperationMismatch");
    return s.current;
  };
  return {
    paths,
    read: current,
    readSeries,
    claim(operation, boundarySha256, submitIdentity) {
      if (operation !== number) throw Error("RemainingOperationMismatch");
      const existed = existsSync(directory);
      if (!existed) {
        if (number !== 2) throw Error("RemainingMustStartAt2");
        mkdirSync(dirname(resolve(directory)), {
          recursive: true,
          mode: 0o700,
        });
        mkdirSync(directory, { mode: 0o700 });
      }
      const lock = openSync(claimPath, "wx", 0o600);
      let series;
      try {
        if (existed && !existsSync(statePath))
          throw Error("RemainingIncompleteState");
        series = existed
          ? readSeries()
          : {
              binding: { boundarySha256, accepted02: ACCEPTED02_SHA256 },
              status: "ready",
              nextOperation: 2,
              attempts: [],
              current: null,
            };
        if (
          series.binding?.boundarySha256 !== boundarySha256 ||
          series.binding?.accepted02 !== ACCEPTED02_SHA256 ||
          series.status !== "ready"
        )
          throw Error("RemainingSeriesStopped");
        if (series.nextOperation !== number) {
          series.status = "failed";
          series.nextOperation = null;
          series.reason = "operation-order";
          save(series);
          throw Error("RemainingOperationOrder");
        }
        const permanent = openSync(
          resolve(
            directory,
            `operation-${String(number).padStart(2, "0")}.lock`,
          ),
          "wx",
          0o600,
        );
        try {
          writeFileSync(
            permanent,
            "Permanent operation claim; never reset or reuse\n",
          );
          fsyncSync(permanent);
        } finally {
          closeSync(permanent);
        }
        const attemptId = randomUUID();
        writeFileSync(
          lock,
          JSON.stringify({ operation: number, attemptId, boundarySha256 }) +
            "\n",
        );
        fsyncSync(lock);
        mkdirSync(dirname(operationRoot), { recursive: true, mode: 0o700 });
        mkdirSync(operationRoot, { mode: 0o700 });
        const state = {
          operation: number,
          attemptId,
          status: "queued",
          runtimeStatus: "not-started",
          boundarySha256,
          submitIdentity,
          requested: diagnosticTime(),
          nextOperation: null,
        };
        series.current = state;
        series.status = "active";
        series.attempts.push({
          operation: number,
          attemptId,
          status: "active",
        });
        save(series);
        return state;
      } finally {
        closeSync(lock);
      } // Failure/interruption leaves the global claim in place.
    },
    update(expected, patch) {
      const s = readSeries(),
        value = s.current;
      if (
        !value ||
        value.operation !== number ||
        value.attemptId !== expected.attemptId ||
        value.boundarySha256 !== expected.boundarySha256 ||
        s.status !== "active" ||
        ["failed", "complete"].includes(value.status)
      )
        throw Error("RemainingStateNotContinuable");
      const next = { ...value, ...patch };
      if (
        next.operation !== number ||
        next.attemptId !== value.attemptId ||
        next.boundarySha256 !== value.boundarySha256 ||
        next.nextOperation !== null
      )
        throw Error("RemainingIdentityChanged");
      s.current = next;
      if (next.status === "failed") {
        s.status = "failed";
        s.nextOperation = null;
        s.attempts.at(-1).status = "failed";
      }
      if (next.status === "complete") s.status = "supervised";
      save(s);
      return next;
    },
    finalize() {
      const s = readSeries(),
        c = s.current;
      if (
        s.status !== "supervised" ||
        c?.operation !== number ||
        c.status !== "complete" ||
        c.runtimeStatus !== "passed"
      )
        throw Error("RemainingNotFinalizable");
      try {
        const rb = readFileSync(paths.runtime),
          r = JSON.parse(rb),
          v = JSON.parse(readFileSync(paths.supervision)),
          submit = JSON.parse(readFileSync(paths.submit)),
          lock = JSON.parse(readFileSync(claimPath));
        if (
          c.runtimeReceiptSha256 !== sha256(rb) ||
          !runtimeReceiptSafe(loadSetupBatch(number), r, c.attemptId, number) ||
          v.operation !== number ||
          v.attemptId !== c.attemptId ||
          v.boundarySha256 !== c.boundarySha256 ||
          v.fullSuccess !== true ||
          v.childExited !== true ||
          v.childExitCode !== 0 ||
          v.guard?.safe !== true ||
          v.guard.earlyExit !== false ||
          !["guard-exited", "owned-guard-stopped"].includes(v.guard.cleanup) ||
          submit.attemptId !== c.attemptId ||
          submit.operation !== number ||
          submit.completed !== true ||
          submit.heavyExitCode !== 0 ||
          submit.diagnostic !== null ||
          lock.attemptId !== c.attemptId ||
          lock.operation !== number ||
          lock.boundarySha256 !== c.boundarySha256
        )
          throw Error("RemainingFinalEvidenceUnsafe");
        s.attempts.at(-1).status = "passed";
        s.attempts.at(-1).receipts = {
          runtime: sha256(rb),
          supervision: sha256(readFileSync(paths.supervision)),
          submit: sha256(readFileSync(paths.submit)),
        };
        s.status = number === 10 ? "complete" : "ready";
        s.nextOperation = number === 10 ? null : number + 1;
        save(s);
        unlinkSync(claimPath);
        const d = openSync(directory, "r");
        try {
          fsyncSync(d);
        } finally {
          closeSync(d);
        }
        return s;
      } catch (error) {
        s.status = "failed";
        s.nextOperation = null;
        s.current.status = "failed";
        s.current.reason = "final-evidence";
        s.attempts.at(-1).status = "failed";
        save(s); // Preserve the claim: no later phase can recover or skip this failure.
        throw error;
      }
    },
  };
}

export function runtimeReceiptSafe(plan, r, attemptId, number) {
  const safe =
    plan &&
    r.seriesAttemptId === attemptId &&
    r.seriesBatch === number &&
    r.sourceCommit === binding.source &&
    r.buildId === binding.build &&
    r.fullSuccess === true &&
    r.completed === true &&
    r.callbackCompleted === true &&
    r.postflight?.verified === true &&
    r.accounting?.safe === true &&
    r.accounting.refusals === 0 &&
    r.accounting.uncertainties === 0 &&
    r.accounting.applicationMutationDeliveries === 0 &&
    r.accounting.sessionsClosed === true &&
    r.accounting.transportsClosed === true &&
    r.accounting.authDeliveries?.every((d) => d.status === "responded") &&
    r.captureResults?.length === plan.shots.length &&
    r.captureResults.every(
      (c, i) =>
        c.passed === true &&
        c.role === plan.shots[i].role &&
        c.stateEvidence?.passed === true &&
        c.localState?.closed === true &&
        c.localState.failures.length === 0 &&
        c.localState.entries.every((e) => e.restored) &&
        c.setupSteps?.length === plan.shots[i].screen.steps.length &&
        c.setupSteps.every(
          (step, index) => step.index === index && step.completed,
        ) &&
        (!plan.shots[i].fault ||
          (c.readFaultEvidence?.matched >= 1 &&
            c.readFaultEvidence.changed >= 1)),
    ) &&
    r.authDrainSummary?.frozen === true &&
    r.authDrainSummary.pendingHandlers === 0 &&
    r.authDrainSummary.deliveries.every(
      (d) => d.responseComplete && d.fulfilled && !d.errorType,
    ) &&
    r.authDrainSummary.cancellations.every(
      (d) => d.abortConfirmed && !d.errorType,
    ) &&
    r.cleanupOutcomes?.length === 1 &&
    r.cleanupOutcomes.every(
      (c) =>
        c.privateMode0600 &&
        c.ticketDelivery === "responded" &&
        (c.consumedCleanupVerified ||
          (c.ticketStatus === "revoked" && c.ticketRevoke === "responded")) &&
        c.sessionRevoke === "responded" &&
        c.sessionReadbackVerified &&
        c.failures?.length === 0,
    );
  return Boolean(safe);
}
export function openRemainingAttempt(
  admission,
  store = createRemainingStore(admission.operation),
) {
  const number = admission.operation;
  exactRemainingOperation([String(number)]);
  const c = store.read();
  if (
    c.status !== "admitted" ||
    c.attemptId !== admission.attemptId ||
    c.boundarySha256 !== admission.boundarySha256
  )
    throw Error("RemainingAttemptNotAdmitted");
  store.update(admission, { status: "running", runtimeStatus: "running" });
  let plan,
    finished = false;
  const fail = (reason) => {
    if (finished) return;
    store.update(admission, {
      status: "failed",
      runtimeStatus: "failed",
      reason: ["preflight", "operation", "invalid-receipt"].includes(reason)
        ? reason
        : "operation",
    });
    finished = true;
  };
  return {
    attemptId: admission.attemptId,
    batch: number,
    fail,
    loadPlan() {
      if (plan || finished) throw Error("RemainingPlanAlreadyAllocated");
      plan = loadSetupBatch(number);
      return plan;
    },
    finish(path) {
      if (finished) throw Error("RemainingAlreadyFinished");
      if (resolve(path) !== store.paths.runtime)
        throw Error("RemainingReceiptPathMismatch");
      const bytes = readFileSync(path),
        r = JSON.parse(bytes);
      if (!runtimeReceiptSafe(plan, r, admission.attemptId, number)) {
        fail("invalid-receipt");
        throw Error("RemainingResultUnsafe");
      }
      store.update(admission, {
        runtimeStatus: "passed",
        runtimeReceiptSha256: sha256(bytes),
      });
      finished = true;
    },
  };
}
