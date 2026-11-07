// Diagnostic-only, synchronous observations. Never calls browser/network APIs,
// changes accounting, or participates in an admission/permission decision.
const timelines = new WeakMap();
const MAX_EVENTS = 2048;
const phases = new Set([
  "fetch",
  "body",
  "session-identity",
  "accounted",
  "fulfill",
  "complete",
  "not-sent",
  "drain",
]);
const purposes = new Set([
  "sign-in",
  "auth",
  "environment-touch",
  "auth-cache-write",
  "session-touch",
]);
const errorTypes = new Set([
  "Error",
  "TimeoutError",
  "AbortError",
  "TypeError",
]);
const errorCodes = new Map([
  ["Unplanned setup foreground", "foreground-precondition"],
  ["Foreground document changed", "foreground-document-changed"],
  ["Foreground opener is not unique", "foreground-opener-not-unique"],
  ["Foreground opener/SDK binding failed", "foreground-binding-failed"],
  ["Setup foreground proof failed", "foreground-proof-failed"],
  ["Setup URL changed before planned step", "setup-url-changed"],
  ["Scoped auth teardown unsafe", "scoped-teardown-unsafe"],
  ["Local-state restore deadline", "local-restore-deadline"],
  ["CloseDeadlineExceeded", "close-deadline"],
  ["CloseRejected", "close-rejected"],
]);
const safeCount = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : null);
export function redactSetupError(error) {
  try {
    return {
      code: errorCodes.get(error?.message) ?? "other-error",
      type: errorTypes.has(error?.name) ? error.name : "OtherError",
    };
  } catch {
    return { code: "other-error", type: "OtherError" };
  }
}

export function snapshotForegroundPrecondition({
  spec,
  index,
  foregroundProof,
  foregroundArmed,
  foregroundConsumed,
  phasesConsumed,
  record,
  current,
  ownedPage,
  origin,
  destination,
  auth,
  accounting,
}) {
  // Playwright's url/mainFrame/isClosed read locally cached state synchronously.
  // A failed diagnostic read is represented as unavailable, never permission.
  let pageClosed = null,
    mainFrameMatches = null,
    exactUrlMatches = null,
    originMatches = null,
    recordPathMatches = null,
    credentialsAbsent = null;
  try {
    if (ownedPage) pageClosed = ownedPage.isClosed();
    if (ownedPage && record)
      mainFrameMatches = record.frame === ownedPage.mainFrame();
    if (record) {
      const raw = record.frame.url(),
        url = new URL(raw);
      exactUrlMatches = raw === destination;
      originMatches = url.origin === origin;
      recordPathMatches = url.pathname === record.path;
      credentialsAbsent = !url.username && !url.password;
    }
  } catch {
    /* No diagnostic exception may replace the original rejection. */
  }
  return {
    plannedSpecPresent: Boolean(spec),
    openingIndexMatches: Boolean(spec && index === spec.openingStep),
    proofPresent: Boolean(foregroundProof),
    armed: Boolean(foregroundArmed),
    consumed: Boolean(foregroundConsumed),
    consumedCount: safeCount(foregroundConsumed),
    phaseCount: safeCount(phasesConsumed),
    phaseCountMatches: phasesConsumed === 1,
    ownedPagePresent: Boolean(ownedPage),
    recordPresent: Boolean(record),
    currentRecordMatches: Boolean(record && record === current),
    pageClosed,
    mainFrameMatches,
    exactUrlMatches,
    originMatches,
    recordPathMatches,
    credentialsAbsent,
    durableIdentityPresent: Boolean(auth.durableSessionId),
    sessionEqualsDurable: auth.sessionId === auth.durableSessionId,
    authClosing: Boolean(auth.closing),
    preexistingRefusalCount: safeCount(accounting.state.refusals.length),
    preexistingUncertaintyCount: safeCount(
      accounting.state.uncertainties.length,
    ),
    transportsClosed: Boolean(accounting.state.transportsClosed),
  };
}

export function recordSetupDiagnostic(accounting, kind, data) {
  try {
    const key = accounting.state;
    let timeline = timelines.get(key);
    if (!timeline) {
      timeline = {
        start: process.hrtime.bigint(),
        sequence: 0,
        events: [],
        dropped: 0,
      };
      timelines.set(key, timeline);
    }
    let fields;
    if (kind === "foreground-arm-rejected")
      fields = snapshotForegroundPrecondition(data);
    else if (["setup-start", "foreground-arm-start"].includes(kind))
      fields = {};
    else if (kind === "http-lifecycle")
      fields = {
        phase: phases.has(data.phase) ? data.phase : "other-phase",
        purpose: purposes.has(data.purpose) ? data.purpose : null,
        deliverySequence: safeCount(data.deliverySequence),
        errorType:
          data.errorType === undefined
            ? null
            : errorTypes.has(data.errorType)
              ? data.errorType
              : "OtherError",
        responseComplete: data.responseComplete === true,
        fulfilled: data.fulfilled === true,
      };
    else return undefined;
    const timing = Object.freeze({
      sequence: ++timeline.sequence,
      monotonicElapsedMs:
        Number(process.hrtime.bigint() - timeline.start) / 1e6,
      wallTimeMs: Date.now(),
    });
    const event = Object.freeze({ kind, ...timing, ...fields });
    if (timeline.events.length < MAX_EVENTS) timeline.events.push(event);
    else timeline.dropped++;
    return timing;
  } catch {
    return undefined;
  }
}

export function setupDiagnosticSummary(accounting) {
  const timeline = timelines.get(accounting.state);
  return {
    clock:
      "process.hrtime.bigint elapsed + Date.now wall; ordering is observed, not causality",
    cap: MAX_EVENTS,
    dropped: timeline?.dropped ?? 0,
    events: timeline?.events.map((event) => ({ ...event })) ?? [],
  };
}
