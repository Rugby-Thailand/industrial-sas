// Durable finite-series ordering. A crash/incomplete attempt blocks continuation.
// This never launches a browser, auth call, backend request or another batch.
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
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  INITIAL_SERIES_PLAN_SHA256,
  INITIAL_SERIES_MANIFEST_SHA256,
  loadInitialSeriesPlan,
  initialBatch,
} from "./initial-state-plan.mjs";
import { FOCUS_FIXTURE_SHA256 } from "./focus-plan.mjs";
import { sha256 } from "./recorded-build.mjs";
export const INITIAL_SERIES_STATE =
  "output/ui-loop/s3/loop-5/initial-series/state";
const binding = Object.freeze({
  source: "bcdabcf366ba52216fcc6dadf9048a4b260fbbe8",
  build: "Y25a37TZriCUpCaMx-gY0",
  table: INITIAL_SERIES_PLAN_SHA256,
  manifest: INITIAL_SERIES_MANIFEST_SHA256,
  fixture: FOCUS_FIXTURE_SHA256,
});
export function openInitialSeriesAttempt(
  number,
  directory = INITIAL_SERIES_STATE,
) {
  const expectedBinding = {
    ...binding,
    runtimeBoundary: sha256(
      readFileSync(
        "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/initial-series-loop5-boundary.json",
      ),
    ),
  };
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const lock = join(directory, "attempt.lock"),
    path = join(directory, "series.json");
  const fd = openSync(lock, "wx", 0o600); // Existing lock is never removed/recovered automatically.
  writeFileSync(fd, JSON.stringify({ pid: process.pid, batch: number }) + "\n");
  fsyncSync(fd);
  const save = (value) => {
    const temporary = join(directory, `state-${randomUUID()}.tmp`);
    const file = openSync(temporary, "wx", 0o600);
    try {
      writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
      fsyncSync(file);
    } finally {
      closeSync(file);
    }
    renameSync(temporary, path);
    const dir = openSync(directory, "r");
    try {
      fsyncSync(dir);
    } finally {
      closeSync(dir);
    }
  };
  const unlock = () => {
    closeSync(fd);
    unlinkSync(lock);
  };
  let state;
  try {
    state = existsSync(path)
      ? JSON.parse(readFileSync(path))
      : {
          binding: expectedBinding,
          status: "ready",
          nextBatch: 1,
          attempts: [],
        };
    if (
      JSON.stringify(state.binding) !== JSON.stringify(expectedBinding) ||
      state.status !== "ready"
    )
      throw Error("Initial series blocked by its prior state");
    if (
      !Number.isInteger(number) ||
      number < 1 ||
      number > 9 ||
      number !== state.nextBatch
    ) {
      state.status = "failed";
      state.reason = "batch-order";
      save(state);
      throw Error("Initial series duplicate or out-of-plan batch refused");
    }
  } catch (error) {
    // Unknown/corrupt/persistence failures leave the lock as a conservative stop.
    // A deliberately recorded order refusal may release it; failed state remains.
    if (state?.status === "failed" && state.reason === "batch-order") unlock();
    else closeSync(fd);
    throw error;
  }
  const attemptId = randomUUID();
  state.status = "running";
  state.attempts.push({ batch: number, attemptId, status: "running" });
  save(state); // Must be durable before preflight or any ticket creation.
  let finished = false,
    plan;
  const fail = (reason) => {
    if (finished) return;
    state.status = "failed";
    state.attempts.at(-1).status = "failed";
    state.attempts.at(-1).reason = [
      "preflight",
      "operation",
      "process-ended-before-receipt",
      "invalid-receipt",
    ].includes(reason)
      ? reason
      : "operation";
    save(state); // Failed persistence leaves running state + lock; never makes retry safe.
    finished = true;
    unlock();
  };
  return {
    attemptId,
    batch: number,
    loadPlan() {
      if (finished || plan) throw Error("Initial batch plan already allocated");
      try {
        plan = initialBatch(loadInitialSeriesPlan(), number);
        return plan;
      } catch (error) {
        fail("preflight");
        throw error;
      }
    },
    fail,
    finish(receiptPath) {
      if (finished) throw Error("Initial batch already finished");
      const bytes = readFileSync(receiptPath),
        r = JSON.parse(bytes);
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
            (plan.shots[i].coverage !== "blocked-unavailable-destination" ||
              (c.stateEvidence.warningPresentInAria === true &&
                (plan.shots[i].screen.id !== "fg-pallet-reserved" ||
                  c.stateEvidence.confirmStoredDisabled === true))),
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
              (c.ticketStatus === "revoked" &&
                c.ticketRevoke === "responded")) &&
            c.sessionRevoke === "responded" &&
            c.sessionReadbackVerified &&
            c.failures?.length === 0,
        );
      if (!safe) {
        fail("invalid-receipt");
        throw Error("Initial series result cannot authorize another batch");
      }
      state.attempts.at(-1).status = "passed";
      state.attempts.at(-1).receiptSha256 = sha256(bytes);
      state.nextBatch = number + 1;
      state.status = number === 9 ? "complete" : "ready";
      save(state);
      finished = true;
      unlock();
    },
  };
}
