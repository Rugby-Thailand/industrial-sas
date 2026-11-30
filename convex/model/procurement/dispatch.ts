/**
 * Supplier dispatch of one purchase order revision: the durable send intent,
 * its provider attempts and their recovery. Pure, so every transition can be
 * tested without a database or a provider.
 *
 * Only recorded provider acceptance or documented manual-send evidence issues
 * a revision. A known failure stays unissued and may be retried with the same
 * revision and idempotency key. A timeout, ambiguous answer or abandoned
 * lease needs reconciliation first: a provider status check or manual-send
 * evidence. Nothing here retries an external side effect on its own.
 */

export const DISPATCH_LIMITS = Object.freeze({
  /** Provider attempts per revision, including controlled retries. */
  attempts: 5,
  /** A claimed send is in flight this long; then it needs reconciliation. */
  leaseMs: 2 * 60_000,
  /** A provider status check is in flight this long. */
  checkMs: 60_000,
  /** Acknowledgement notes. */
  note: 1000,
});

export type DeliveryState =
  | "QUEUED"
  | "SENDING"
  | "ACCEPTED"
  | "FAILED"
  | "UNKNOWN"
  | "MANUAL"
  | "CANCELED";

/** What the exception owner does next; WAIT means the worker owns it. */
export type DeliveryAction =
  | "WAIT"
  | "RETRY"
  | "RECONCILE"
  | "SEND_MANUALLY"
  | "CONTACT_SUPPLIER"
  | "NONE";

export type SendOutcome =
  | { readonly kind: "ACCEPTED"; readonly providerMessageId?: string }
  | { readonly kind: "FAILED"; readonly code: string }
  | { readonly kind: "UNKNOWN"; readonly code: string };

export type StatusOutcome =
  | { readonly kind: "ACCEPTED"; readonly providerMessageId?: string }
  | { readonly kind: "NOT_FOUND" }
  | { readonly kind: "NOT_ACCEPTED" }
  | { readonly kind: "UNKNOWN"; readonly code: string };

export interface Attempt {
  readonly number: number;
  readonly leaseId: string;
  readonly claimVersion: number;
  readonly workerReported?: boolean;
  readonly startedAt: number;
  readonly recipient: string;
  readonly outcome?: "ACCEPTED" | "FAILED" | "UNKNOWN";
  readonly code?: string;
  readonly providerMessageId?: string;
  readonly settledAt?: number;
}

export interface Delivery {
  readonly state: DeliveryState;
  /** Bumped by every transition; a claim settles only the version it made. */
  readonly version: number;
  /** An attempt may have reached the provider without confirmed acceptance. */
  readonly uncertain: boolean;
  readonly attempts: readonly Attempt[];
  readonly leaseId?: string;
  readonly leaseExpiresAt?: number;
  readonly failureCode?: string;
  readonly accepted?: {
    readonly at: number;
    readonly providerMessageId?: string;
  };
  /** Provider acceptance arrived after the order or change was canceled. */
  readonly conflict?: "ACCEPTED_AFTER_CANCEL";
  readonly check?: {
    readonly checkId: string;
    readonly expiresAt: number;
    readonly completedAttemptId?: string;
  };
  readonly lastCheck?: {
    readonly at: number;
    readonly outcome: StatusOutcome["kind"];
  };
  readonly acknowledged?: {
    readonly at: number;
    readonly acceptedConflict?: boolean;
  };
}

/**
 * The fields a transition replaces; `undefined` clears an optional field.
 * Acknowledgement carries its actor and note, so the caller writes it.
 */
export type DeliveryPatch = {
  -readonly [Key in Exclude<keyof Delivery, "acknowledged">]?:
    Delivery[Key] | undefined;
};

export type Refused = { readonly refused: string };
const refused = (code: string): Refused => ({ refused: code });
export const isRefused = (value: object): value is Refused =>
  "refused" in value;

/** One idempotency key per order revision, so the provider can deduplicate. */
export const dispatchKey = (orderId: string, revision: number): string =>
  `po-${orderId}-r${revision}`;

const leaseLive = (delivery: Delivery, now: number) =>
  delivery.state === "SENDING" &&
  delivery.leaseExpiresAt !== undefined &&
  delivery.leaseExpiresAt > now;

const checkLive = (delivery: Delivery, now: number) =>
  delivery.check !== undefined && delivery.check.expiresAt > now;

/** The send still decides what the supplier holds: block new revisions. */
export const unresolved = (delivery: Delivery): boolean =>
  delivery.state === "QUEUED" ||
  delivery.state === "SENDING" ||
  delivery.state === "UNKNOWN";

export function nextAction(delivery: Delivery): DeliveryAction {
  switch (delivery.state) {
    case "QUEUED":
    case "SENDING":
      return "WAIT";
    case "ACCEPTED":
    case "MANUAL":
      return "NONE";
    case "FAILED":
      return delivery.attempts.length >= DISPATCH_LIMITS.attempts ||
        delivery.failureCode === "PROVIDER_NOT_CONFIGURED"
        ? "SEND_MANUALLY"
        : "RETRY";
    case "UNKNOWN":
      return "RECONCILE";
    case "CANCELED":
      // An acceptance after the owner acknowledged mere uncertainty is new.
      if (delivery.conflict !== undefined)
        return delivery.acknowledged?.acceptedConflict
          ? "NONE"
          : "CONTACT_SUPPLIER";
      if (delivery.acknowledged !== undefined) return "NONE";
      return delivery.uncertain ? "RECONCILE" : "NONE";
  }
}

/** Shown in the exception owner's queue until resolved. */
export const needsAttention = (delivery: Delivery): boolean =>
  !["WAIT", "NONE"].includes(nextAction(delivery));

/** Claim a queued send under a fresh lease, or null when not eligible. */
export function claim(
  delivery: Delivery,
  input: {
    readonly leaseId: string;
    readonly recipient: string;
    readonly now: number;
  },
): DeliveryPatch | null {
  if (delivery.state !== "QUEUED") return null;
  if (delivery.attempts.length >= DISPATCH_LIMITS.attempts) return null;
  return {
    state: "SENDING",
    leaseId: input.leaseId,
    leaseExpiresAt: input.now + DISPATCH_LIMITS.leaseMs,
    failureCode: undefined,
    attempts: [
      ...delivery.attempts,
      {
        number: delivery.attempts.length + 1,
        leaseId: input.leaseId,
        claimVersion: delivery.version + 1,
        startedAt: input.now,
        recipient: input.recipient,
      },
    ],
  };
}

/** A queued send that may not be attempted now: nothing reached the provider. */
export function refuseClaim(
  delivery: Delivery,
  code: string,
): DeliveryPatch | null {
  if (delivery.state !== "QUEUED") return null;
  return { state: "FAILED", failureCode: code };
}

const settleAttempt = (
  attempts: readonly Attempt[],
  leaseId: string,
  settled: Partial<Attempt>,
) =>
  attempts.map((attempt) => {
    if (attempt.leaseId !== leaseId) return attempt;
    const { code, ...next } = { ...attempt, ...settled };
    return code === undefined || next.outcome === "ACCEPTED"
      ? next
      : { ...next, code };
  });

/**
 * Record an acceptance from the provider, however late. It issues the
 * revision unless a manual send already did or the change was canceled; a
 * canceled change keeps the acceptance as evidence and raises a conflict.
 */
function accept(
  delivery: Delivery,
  attempts: readonly Attempt[],
  providerMessageId: string | undefined,
  now: number,
): { readonly patch: DeliveryPatch; readonly finalize: boolean } {
  const accepted = {
    at: now,
    ...(providerMessageId === undefined ? {} : { providerMessageId }),
  };
  const base: DeliveryPatch = {
    attempts,
    accepted: delivery.accepted ?? accepted,
    uncertain: false,
    leaseId: undefined,
    leaseExpiresAt: undefined,
    check: undefined,
  };
  if (delivery.state === "CANCELED")
    return {
      patch: { ...base, conflict: "ACCEPTED_AFTER_CANCEL" },
      finalize: false,
    };
  if (delivery.state === "MANUAL" || delivery.state === "ACCEPTED")
    return { patch: base, finalize: false };
  return {
    patch: { ...base, state: "ACCEPTED", failureCode: undefined },
    finalize: true,
  };
}

/**
 * A lease expiry is provisional. Record the original worker's definitive
 * answer even after expiry, without reopening a canceled revision.
 */
export function settle(
  delivery: Delivery,
  input: {
    readonly leaseId: string;
    readonly version: number;
    readonly outcome: SendOutcome;
    readonly now: number;
  },
): { readonly patch: DeliveryPatch; readonly finalize: boolean } | null {
  const attempt = delivery.attempts.find(
    (row) =>
      row.leaseId === input.leaseId && row.claimVersion === input.version,
  );
  if (attempt === undefined) return null;
  const { outcome, now } = input;
  if (outcome.kind === "ACCEPTED") {
    if (attempt.outcome === "ACCEPTED" || attempt.outcome === "FAILED")
      return null;
    const attempts = settleAttempt(delivery.attempts, input.leaseId, {
      outcome: "ACCEPTED",
      workerReported: true,
      settledAt: now,
      ...(outcome.providerMessageId === undefined
        ? {}
        : { providerMessageId: outcome.providerMessageId }),
    });
    return accept(delivery, attempts, outcome.providerMessageId, now);
  }

  const expired = attempt.outcome === "UNKNOWN" && !attempt.workerReported;
  if (attempt.outcome !== undefined && !expired) return null;
  const attempts = settleAttempt(delivery.attempts, input.leaseId, {
    outcome: outcome.kind,
    workerReported: true,
    code: outcome.code,
    settledAt: now,
  });
  const current =
    (delivery.state === "SENDING" && delivery.leaseId === input.leaseId) ||
    (expired &&
      attempt === delivery.attempts.at(-1) &&
      delivery.accepted === undefined &&
      (delivery.state === "UNKNOWN" || delivery.state === "CANCELED"));
  if (!current) return { patch: { attempts }, finalize: false };
  return {
    patch: {
      attempts,
      state: delivery.state === "CANCELED" ? "CANCELED" : outcome.kind,
      uncertain: outcome.kind === "UNKNOWN",
      failureCode: outcome.code,
      leaseId: undefined,
      leaseExpiresAt: undefined,
      ...(outcome.kind === "FAILED" ? { check: undefined } : {}),
    },
    finalize: false,
  };
}

/** An abandoned in-flight send may have reached the provider: reconcile it. */
export function expire(
  delivery: Delivery,
  input: { readonly leaseId: string; readonly now: number },
): DeliveryPatch | null {
  if (
    delivery.state !== "SENDING" ||
    delivery.leaseId !== input.leaseId ||
    leaseLive(delivery, input.now)
  )
    return null;
  return {
    state: "UNKNOWN",
    uncertain: true,
    failureCode: "LEASE_EXPIRED",
    leaseId: undefined,
    leaseExpiresAt: undefined,
    attempts: settleAttempt(delivery.attempts, input.leaseId, {
      outcome: "UNKNOWN",
      code: "LEASE_EXPIRED",
      settledAt: input.now,
    }),
  };
}

/** A controlled retry of the same revision after a known failure. */
export function retry(delivery: Delivery): DeliveryPatch | Refused {
  if (delivery.state === "UNKNOWN") return refused("RECONCILE_REQUIRED");
  if (delivery.state !== "FAILED") return refused("NOT_RETRYABLE");
  if (delivery.attempts.length >= DISPATCH_LIMITS.attempts)
    return refused("RETRY_LIMIT");
  return { state: "QUEUED", failureCode: undefined };
}

/** Start a provider status check of an uncertain send. */
export function startCheck(
  delivery: Delivery,
  input: { readonly checkId: string; readonly now: number },
): DeliveryPatch | Refused {
  if (nextAction(delivery) !== "RECONCILE") return refused("NOT_UNCERTAIN");
  if (checkLive(delivery, input.now)) return refused("CHECK_IN_PROGRESS");
  const attempt = delivery.attempts.at(-1);
  return {
    check: {
      checkId: input.checkId,
      expiresAt: input.now + DISPATCH_LIMITS.checkMs,
      ...(attempt?.workerReported
        ? { completedAttemptId: attempt.leaseId }
        : {}),
    },
  };
}

/**
 * Accept a positive result from any check the worker started. Only the
 * current check can apply a negative result, and an absent key cannot prove
 * that a request will never arrive or be accepted.
 */
export function checkResult(
  delivery: Delivery,
  input: {
    readonly checkId: string;
    readonly outcome: StatusOutcome;
    readonly now: number;
  },
): { readonly patch: DeliveryPatch; readonly finalize: boolean } | null {
  const { outcome, now } = input;
  if (
    delivery.check?.checkId !== input.checkId &&
    (outcome.kind !== "ACCEPTED" || delivery.accepted !== undefined)
  )
    return null;
  const lastCheck = { at: now, outcome: outcome.kind };
  if (outcome.kind === "ACCEPTED") {
    const accepted = accept(
      delivery,
      delivery.attempts,
      outcome.providerMessageId,
      now,
    );
    return { ...accepted, patch: { ...accepted.patch, lastCheck } };
  }
  const base = { check: undefined, lastCheck };
  if (
    outcome.kind !== "NOT_ACCEPTED" ||
    delivery.check?.completedAttemptId === undefined ||
    delivery.check.completedAttemptId !== delivery.attempts.at(-1)?.leaseId
  )
    return { patch: base, finalize: false };
  if (delivery.state === "UNKNOWN")
    return {
      patch: {
        ...base,
        state: "FAILED",
        uncertain: false,
        failureCode: "NOT_DELIVERED",
      },
      finalize: false,
    };
  return { patch: { ...base, uncertain: false }, finalize: false };
}

/**
 * The order or pending change is canceled. A send that may already have
 * reached the provider stays uncertain, so a late acceptance is still seen.
 */
export function cancel(
  delivery: Delivery,
  now: number,
): DeliveryPatch | Refused | null {
  if (leaseLive(delivery, now)) return refused("DISPATCH_IN_PROGRESS");
  if (
    delivery.state === "ACCEPTED" ||
    delivery.state === "MANUAL" ||
    delivery.state === "CANCELED"
  )
    return null;
  const inFlight = delivery.state === "SENDING";
  return {
    state: "CANCELED",
    uncertain: delivery.uncertain || inFlight,
    leaseId: undefined,
    leaseExpiresAt: undefined,
    ...(inFlight
      ? {
          attempts: settleAttempt(delivery.attempts, delivery.leaseId!, {
            outcome: "UNKNOWN",
            code: "LEASE_EXPIRED",
            settledAt: now,
          }),
        }
      : {}),
  };
}

/** Manual sending is safe only after a known failure of any provider send. */
export function recordManual(delivery: Delivery): DeliveryPatch | Refused {
  if (delivery.state === "QUEUED" || delivery.state === "SENDING")
    return refused("DISPATCH_IN_PROGRESS");
  if (delivery.state === "UNKNOWN") return refused("RECONCILE_REQUIRED");
  if (delivery.state === "ACCEPTED" || delivery.state === "MANUAL")
    return refused("ALREADY_ISSUED");
  if (delivery.state === "CANCELED") return refused("NOT_FOUND");
  return {
    state: "MANUAL",
    leaseId: undefined,
    leaseExpiresAt: undefined,
    check: undefined,
  };
}

/**
 * The owner closes a canceled send's conflict or remaining uncertainty; the
 * caller records who acknowledged it and why.
 */
export function acknowledge(delivery: Delivery): DeliveryPatch | Refused {
  if (
    delivery.state !== "CANCELED" ||
    !["CONTACT_SUPPLIER", "RECONCILE"].includes(nextAction(delivery))
  )
    return refused("NOT_ACKNOWLEDGEABLE");
  return { check: undefined };
}
