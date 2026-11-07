// Static phases/booleans only. Never serialize error text, arguments or environment.
import { captureOwnedChild, readOwnedProcess } from "./owned-sleep-guard.mjs";
const phases = new Set([
  "preflight",
  "submit-identity",
  "claim",
  "spawn-heavy",
  "capture-heavy",
  "record-heavy",
  "wait-heavy",
  "complete",
]);
const errors = new Set([
  "DiagnosticLiveNotReleased",
  "DiagnosticPinnedInputChanged",
  "DiagnosticNodeExecutableMismatch",
  "DiagnosticSubmitIdentityMismatch",
  "DiagnosticFairIdentityMismatch",
  "OwnedChildGone",
  "OwnedChildIdentityMismatch",
]);
const keys = [
  "childPresent",
  "childLive",
  "pidMatches",
  "parentMatches",
  "startPresent",
  "cwdMatches",
  "executableMatches",
  "identityReadSucceeded",
  "secondObservationPresent",
  "referenceStable",
];
export function safeStartupDiagnostic(phase, error, snapshot) {
  return {
    phase: phases.has(phase) ? phase : "unknown",
    error: errors.has(error?.message) ? error.message : "StartupFailure",
    predicates: Object.fromEntries(
      keys.map((k) => [
        k,
        typeof snapshot?.[k] === "boolean" ? snapshot[k] : null,
      ]),
    ),
  };
}
export function captureStartupChild(child, expected, read = readOwnedProcess) {
  let first,
    last,
    reads = 0;
  const observed = (pid) => {
    const actual = read(pid);
    reads++;
    first ??= actual;
    last = actual;
    return actual;
  };
  try {
    return captureOwnedChild(child, expected, observed);
  } catch (error) {
    const actual = last;
    const snapshot = {
      childPresent: !!child,
      childLive:
        !!child && child.exitCode === null && child.signalCode === null,
      identityReadSucceeded: !!actual && !actual.error,
      pidMatches: !!actual && actual.pid === child?.pid,
      parentMatches:
        !!actual && actual.parentPid === (expected.parentPid ?? process.pid),
      startPresent: !!actual?.startedAt,
      cwdMatches: !!actual && actual.cwd === expected.cwd,
      executableMatches: !!actual && actual.executable === expected.executable,
      secondObservationPresent: reads >= 2,
      referenceStable:
        reads < 2
          ? null
          : !!first &&
            !!last &&
            ["pid", "parentPid", "startedAt", "cwd", "executable"].every(
              (k) => first[k] === last[k],
            ),
    };
    // Diagnostic attachment only; exact installed predicate and original thrown error retained.
    error.startupPredicates = snapshot;
    throw error;
  }
}
