// Synthetic OFFLINE gate input only. Never used by the production remaining runner.
export function offlineSafeReceipt(plan, admission) {
  return {
    kind: "OFFLINE synthetic full-gate fixture; no auth/capture proof",
    seriesAttemptId: admission.attemptId,
    seriesBatch: admission.operation,
    sourceCommit: "bcdabcf366ba52216fcc6dadf9048a4b260fbbe8",
    buildId: "Y25a37TZriCUpCaMx-gY0",
    fullSuccess: true,
    completed: true,
    callbackCompleted: true,
    postflight: { verified: true },
    accounting: {
      safe: true,
      refusals: 0,
      uncertainties: 0,
      applicationMutationDeliveries: 0,
      sessionsClosed: true,
      transportsClosed: true,
      authDeliveries: [{ status: "responded" }],
    },
    captureResults: plan.shots.map((s) => ({
      passed: true,
      role: s.role,
      stateEvidence: { passed: true },
      localState: { closed: true, failures: [], entries: [{ restored: true }] },
      setupSteps: s.screen.steps.map((_, index) => ({
        index,
        completed: true,
      })),
      ...(s.fault ? { readFaultEvidence: { matched: 1, changed: 1 } } : {}),
    })),
    authDrainSummary: {
      frozen: true,
      pendingHandlers: 0,
      deliveries: [{ responseComplete: true, fulfilled: true }],
      cancellations: [],
    },
    cleanupOutcomes: [
      {
        privateMode0600: true,
        ticketDelivery: "responded",
        consumedCleanupVerified: true,
        sessionRevoke: "responded",
        sessionReadbackVerified: true,
        failures: [],
      },
    ],
  };
}
