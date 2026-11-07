// One-shot gate mirrors the original ledger predicate exactly; no next operation.
import { readFileSync } from "node:fs";
import { loadSetupBatch } from "./setup-series-plan.mjs";
import { sha256 } from "./recorded-build.mjs";
import { createDiagnosticStore } from "./setup-diagnostic-control.mjs";
const binding = Object.freeze({
  source: "bcdabcf366ba52216fcc6dadf9048a4b260fbbe8",
  build: "Y25a37TZriCUpCaMx-gY0",
});
export function openDiagnosticAttempt(
  admission,
  store = createDiagnosticStore(),
) {
  const current = store.read();
  if (
    admission.operation !== 1 ||
    current.status !== "admitted" ||
    current.attemptId !== admission.attemptId ||
    current.boundarySha256 !== admission.boundarySha256
  )
    throw Error("DiagnosticAttemptNotAdmitted");
  store.update(admission, { status: "running", runtimeStatus: "running" });
  const number = 1,
    attemptId = admission.attemptId;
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
    attemptId,
    batch: 1,
    loadPlan() {
      if (finished || plan) throw Error("DiagnosticPlanAlreadyAllocated");
      plan = loadSetupBatch(1);
      return plan;
    },
    fail,
    finish(receiptPath) {
      if (finished) throw Error("DiagnosticAlreadyFinished");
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
              (c.ticketStatus === "revoked" &&
                c.ticketRevoke === "responded")) &&
            c.sessionRevoke === "responded" &&
            c.sessionReadbackVerified &&
            c.failures?.length === 0,
        );

      if (!safe) {
        fail("invalid-receipt");
        throw Error("DiagnosticResultUnsafe");
      }
      store.update(admission, {
        runtimeStatus: "passed",
        runtimeReceiptSha256: sha256(bytes),
      });
      finished = true;
    },
  };
}
