// Exact original operations2–10 only; accepted02 is prerequisite, never an admission state.
import { readFileSync, realpathSync } from "node:fs";
import { sha256 } from "./recorded-build.mjs";
import { loadSetupBatch } from "./setup-series-plan.mjs";
import { readOwnedProcess } from "./owned-sleep-guard.mjs";
import {
  createRemainingStore,
  exactRemainingOperation,
  REMAINING_STATE,
  ACCEPTED02_SHA256,
} from "./remaining-setup-ledger.mjs";
export { createRemainingStore, exactRemainingOperation };
export const REMAINING_BOUNDARY =
  "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/remaining-setup-boundary.json";
export const REMAINING_PLAN =
  "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/remaining-setup-plan.json";
export function verifyRemainingBoundary(
  boundary = JSON.parse(readFileSync(REMAINING_BOUNDARY)),
  { requireRelease = true } = {},
) {
  if (
    requireRelease &&
    boundary.liveRelease !== "root-reviewed-remaining-setup-02-10"
  )
    throw Error("RemainingLiveNotReleased");
  if (
    boundary.stateDirectory !== REMAINING_STATE ||
    boundary.accepted02RootResultSha256 !== ACCEPTED02_SHA256 ||
    JSON.stringify(boundary.operations) !==
      JSON.stringify([2, 3, 4, 5, 6, 7, 8, 9, 10]) ||
    boundary.definitions !== 16 ||
    boundary.shots !== 64 ||
    boundary.automaticNextLaunch !== false
  )
    throw Error("RemainingScopeMismatch");
  for (const [p, h] of Object.entries({
    ...boundary.fileHashes,
    ...boundary.immutableStoppedInputs,
  }))
    if (sha256(readFileSync(p)) !== h)
      throw Error("RemainingPinnedInputChanged");
  const planBytes = readFileSync(REMAINING_PLAN),
    plan = JSON.parse(planBytes),
    original = JSON.parse(
      readFileSync(
        "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/setup-fault-series-plan.json",
      ),
    );
  if (
    sha256(planBytes) !== boundary.remainingPlanSha256 ||
    JSON.stringify(plan.operations) !==
      JSON.stringify(original.operations.slice(1)) ||
    plan.accepted02RootResultSha256 !== ACCEPTED02_SHA256
  )
    throw Error("RemainingPlanChanged");
  for (const n of boundary.operations) {
    const p = loadSetupBatch(n),
      x = plan.operations[n - 2];
    if (
      p.shots.length !== x.shots ||
      p.contexts !== x.contextsMaximum ||
      p.documents !== x.actualDocumentsMaximum ||
      p.phases !== x.routePhasesMaximum
    )
      throw Error("RemainingPlanBudgetChanged");
  }
  return boundary;
}
export async function awaitRemainingGuard({
  checkBoundary = () => verifyRemainingBoundary(),
  readState = () =>
    createRemainingStore(exactRemainingOperation([process.argv[3]])).read(),
} = {}) {
  if (
    process.argv.length !== 4 ||
    process.argv[2] !== "5" ||
    !/^([2-9]|10)$/.test(process.argv[3] ?? "") ||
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
    state.operation !== exactRemainingOperation([process.argv[3]]) ||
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
    sha256(readFileSync(REMAINING_BOUNDARY)) !== state.boundarySha256
  )
    throw Error("DiagnosticHandoffIdentityMismatch");
  return state;
}
