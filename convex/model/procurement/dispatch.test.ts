import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  DISPATCH_LIMITS,
  acknowledge,
  cancel,
  checkResult,
  claim,
  dispatchKey,
  expire,
  isRefused,
  needsAttention,
  nextAction,
  recordManual,
  refuseClaim,
  retry,
  settle,
  startCheck,
  unresolved,
  type Delivery,
  type DeliveryPatch,
  type SendOutcome,
} from "./dispatch";

const NOW = 1_000_000;
const queued: Delivery = {
  state: "QUEUED",
  version: 1,
  uncertain: false,
  attempts: [],
};
const apply = (delivery: Delivery, patch: DeliveryPatch | null): Delivery => {
  if (patch === null) throw new Error("Expected a transition");
  return { ...delivery, ...patch, version: delivery.version + 1 } as Delivery;
};
const claimed = (delivery = queued, leaseId = "lease-1", now = NOW) =>
  apply(delivery, claim(delivery, { leaseId, recipient: "po@s.example", now }));
const settled = (
  delivery: Delivery,
  outcome: SendOutcome,
  leaseId = "lease-1",
  now = NOW + 10,
) => {
  const result = settle(delivery, {
    leaseId,
    version: delivery.version,
    outcome,
    now,
  });
  if (result === null) throw new Error("Expected a settlement");
  return { delivery: apply(delivery, result.patch), finalize: result.finalize };
};

describe("dispatch claims", () => {
  it("claims a queued send once under a lease and records the attempt", () => {
    const sending = claimed();
    expect(sending).toMatchObject({
      state: "SENDING",
      leaseId: "lease-1",
      leaseExpiresAt: NOW + DISPATCH_LIMITS.leaseMs,
      attempts: [{ number: 1, leaseId: "lease-1", recipient: "po@s.example" }],
    });
    expect(nextAction(sending)).toBe("WAIT");
    expect(needsAttention(sending)).toBe(false);
    // A second claim, live or expired, never makes another attempt.
    expect(
      claim(sending, { leaseId: "lease-2", recipient: "x", now: NOW }),
    ).toBeNull();
    expect(
      claim(sending, {
        leaseId: "lease-2",
        recipient: "x",
        now: NOW + DISPATCH_LIMITS.leaseMs * 2,
      }),
    ).toBeNull();
  });

  it("fails a send that may not be attempted without counting an attempt", () => {
    const failed = apply(queued, refuseClaim(queued, "RECIPIENT_UNVERIFIED"));
    expect(failed).toMatchObject({
      state: "FAILED",
      failureCode: "RECIPIENT_UNVERIFIED",
      attempts: [],
    });
    expect(nextAction(failed)).toBe("RETRY");
    expect(refuseClaim(failed, "AGAIN")).toBeNull();
  });

  it("keeps one idempotency key per revision", () => {
    expect(dispatchKey("po1", 2)).toBe(dispatchKey("po1", 2));
    expect(dispatchKey("po1", 2)).not.toBe(dispatchKey("po1", 3));
  });
});

describe("dispatch settlement", () => {
  it("issues on provider acceptance", () => {
    const { delivery, finalize } = settled(claimed(), {
      kind: "ACCEPTED",
      providerMessageId: "m-1",
    });
    expect(finalize).toBe(true);
    expect(delivery).toMatchObject({
      state: "ACCEPTED",
      uncertain: false,
      accepted: { at: NOW + 10, providerMessageId: "m-1" },
    });
    expect(delivery.leaseId).toBeUndefined();
    expect(nextAction(delivery)).toBe("NONE");
  });

  it("keeps a known failure unissued and allows a controlled retry of the same revision", () => {
    const { delivery, finalize } = settled(claimed(), {
      kind: "FAILED",
      code: "REJECTED",
    });
    expect(finalize).toBe(false);
    expect(delivery).toMatchObject({
      state: "FAILED",
      uncertain: false,
      failureCode: "REJECTED",
    });
    expect(nextAction(delivery)).toBe("RETRY");
    expect(needsAttention(delivery)).toBe(true);
    expect(unresolved(delivery)).toBe(false);
    const again = apply(delivery, retry(delivery) as DeliveryPatch);
    expect(again).toMatchObject({ state: "QUEUED" });
    expect(claimed(again, "lease-2").attempts).toHaveLength(2);
  });

  it("sends an unconfigured provider or an exhausted send to manual sending", () => {
    const unconfigured = settled(claimed(), {
      kind: "FAILED",
      code: "PROVIDER_NOT_CONFIGURED",
    }).delivery;
    expect(nextAction(unconfigured)).toBe("SEND_MANUALLY");
    let delivery: Delivery = queued;
    for (let attempt = 1; attempt <= DISPATCH_LIMITS.attempts; attempt += 1) {
      delivery = settled(
        claimed(delivery, `lease-${attempt}`),
        { kind: "FAILED", code: "REJECTED" },
        `lease-${attempt}`,
      ).delivery;
      if (attempt < DISPATCH_LIMITS.attempts)
        delivery = apply(delivery, retry(delivery) as DeliveryPatch);
    }
    expect(nextAction(delivery)).toBe("SEND_MANUALLY");
    expect(retry(delivery)).toEqual({ refused: "RETRY_LIMIT" });
  });

  it("sends a timeout to reconciliation and never retries it blindly", () => {
    const { delivery } = settled(claimed(), {
      kind: "UNKNOWN",
      code: "TIMEOUT",
    });
    expect(delivery).toMatchObject({ state: "UNKNOWN", uncertain: true });
    expect(nextAction(delivery)).toBe("RECONCILE");
    expect(unresolved(delivery)).toBe(true);
    expect(retry(delivery)).toEqual({ refused: "RECONCILE_REQUIRED" });
  });

  it("ignores a stale lease or version and keeps a late definitive result", () => {
    const sending = claimed();
    const failure = { kind: "FAILED" as const, code: "REJECTED" };
    expect(
      settle(sending, {
        leaseId: "other",
        version: sending.version,
        outcome: failure,
        now: NOW,
      }),
    ).toBeNull();
    const moved = settle(sending, {
      leaseId: "lease-1",
      version: sending.version - 1,
      outcome: failure,
      now: NOW,
    });
    expect(moved).toBeNull();
    // An expired lease reconciles; the worker's late acceptance still issues.
    const expired = apply(
      sending,
      expire(sending, {
        leaseId: "lease-1",
        now: NOW + DISPATCH_LIMITS.leaseMs,
      }),
    );
    expect(expired).toMatchObject({
      state: "UNKNOWN",
      uncertain: true,
      failureCode: "LEASE_EXPIRED",
    });
    expect(
      settle(expired, {
        leaseId: "lease-1",
        version: sending.version,
        outcome: failure,
        now: NOW + DISPATCH_LIMITS.leaseMs + 1,
      })?.patch,
    ).toMatchObject({
      state: "FAILED",
      uncertain: false,
      attempts: [{ outcome: "FAILED", code: "REJECTED" }],
    });
    const late = settle(expired, {
      leaseId: "lease-1",
      version: sending.version,
      outcome: { kind: "ACCEPTED" },
      now: NOW + DISPATCH_LIMITS.leaseMs + 5,
    });
    expect(late?.finalize).toBe(true);
    expect(late?.patch.state).toBe("ACCEPTED");
    // A live lease never expires.
    expect(expire(sending, { leaseId: "lease-1", now: NOW + 1 })).toBeNull();
  });
});

describe("dispatch reconciliation", () => {
  const unknown = () =>
    settled(claimed(), { kind: "UNKNOWN", code: "TIMEOUT" }).delivery;

  it("issues the same revision when the provider status shows acceptance", () => {
    const delivery = unknown();
    const checking = apply(
      delivery,
      startCheck(delivery, { checkId: "c-1", now: NOW }) as DeliveryPatch,
    );
    expect(startCheck(checking, { checkId: "c-2", now: NOW + 1 })).toEqual({
      refused: "CHECK_IN_PROGRESS",
    });
    expect(
      checkResult(checking, {
        checkId: "c-other",
        outcome: { kind: "NOT_FOUND" },
        now: NOW,
      }),
    ).toBeNull();
    const result = checkResult(checking, {
      checkId: "c-1",
      outcome: { kind: "ACCEPTED", providerMessageId: "m-1" },
      now: NOW + 2,
    });
    expect(result?.finalize).toBe(true);
    const accepted = apply(checking, result!.patch);
    expect(accepted).toMatchObject({
      state: "ACCEPTED",
      lastCheck: { outcome: "ACCEPTED" },
      attempts: [{ number: 1 }],
    });
    expect(accepted.check).toBeUndefined();
  });

  it("keeps a missing provider record uncertain and retries only after definitive rejection", () => {
    const delivery = unknown();
    const checking = apply(
      delivery,
      startCheck(delivery, { checkId: "c-1", now: NOW }) as DeliveryPatch,
    );
    const still = apply(
      checking,
      checkResult(checking, {
        checkId: "c-1",
        outcome: { kind: "UNKNOWN", code: "PROVIDER_ERROR" },
        now: NOW,
      })!.patch,
    );
    expect(still).toMatchObject({ state: "UNKNOWN" });
    expect(nextAction(still)).toBe("RECONCILE");
    const rechecking = apply(
      still,
      startCheck(still, { checkId: "c-2", now: NOW }) as DeliveryPatch,
    );
    const absent = apply(
      rechecking,
      checkResult(rechecking, {
        checkId: "c-2",
        outcome: { kind: "NOT_FOUND" },
        now: NOW,
      })!.patch,
    );
    expect(absent).toMatchObject({
      state: "UNKNOWN",
      uncertain: true,
      lastCheck: { outcome: "NOT_FOUND" },
    });
    expect(retry(absent)).toEqual({ refused: "RECONCILE_REQUIRED" });
    const finalCheck = apply(
      absent,
      startCheck(absent, { checkId: "c-3", now: NOW }) as DeliveryPatch,
    );
    const rejected = apply(
      finalCheck,
      checkResult(finalCheck, {
        checkId: "c-3",
        outcome: { kind: "NOT_ACCEPTED" },
        now: NOW,
      })!.patch,
    );
    expect(rejected).toMatchObject({
      state: "FAILED",
      uncertain: false,
      failureCode: "NOT_DELIVERED",
    });
    expect(retry(rejected)).toEqual({
      state: "QUEUED",
      failureCode: undefined,
    });
  });

  it("does not use a rejection check started before the original worker finished", () => {
    const sending = claimed();
    const now = NOW + DISPATCH_LIMITS.leaseMs;
    const expired = apply(
      sending,
      expire(sending, { leaseId: "lease-1", now }),
    );
    const checking = apply(
      expired,
      startCheck(expired, { checkId: "early", now }) as DeliveryPatch,
    );
    const workerReported = apply(
      checking,
      settle(checking, {
        leaseId: "lease-1",
        version: sending.version,
        now,
        outcome: { kind: "UNKNOWN", code: "TIMEOUT" },
      })!.patch,
    );
    const still = apply(
      workerReported,
      checkResult(workerReported, {
        checkId: "early",
        now,
        outcome: { kind: "NOT_ACCEPTED" },
      })!.patch,
    );
    expect(still).toMatchObject({ state: "UNKNOWN", uncertain: true });
    expect(retry(still)).toEqual({ refused: "RECONCILE_REQUIRED" });
  });

  it("preserves a late acceptance from a check replaced by a newer check", () => {
    const delivery = unknown();
    const checking = apply(
      delivery,
      startCheck(delivery, { checkId: "first", now: NOW }) as DeliveryPatch,
    );
    const now = NOW + DISPATCH_LIMITS.checkMs + 1;
    const rechecking = apply(
      checking,
      startCheck(checking, { checkId: "second", now }) as DeliveryPatch,
    );
    expect(
      checkResult(rechecking, {
        checkId: "first",
        outcome: { kind: "NOT_ACCEPTED" },
        now,
      }),
    ).toBeNull();
    expect(
      checkResult(rechecking, {
        checkId: "first",
        outcome: { kind: "ACCEPTED", providerMessageId: "m-2" },
        now,
      }),
    ).toMatchObject({
      finalize: true,
      patch: { state: "ACCEPTED", accepted: { providerMessageId: "m-2" } },
    });
  });

  it("refuses a status check of a send that is not uncertain", () => {
    expect(startCheck(queued, { checkId: "c", now: NOW })).toEqual({
      refused: "NOT_UNCERTAIN",
    });
    expect(startCheck(claimed(), { checkId: "c", now: NOW })).toEqual({
      refused: "NOT_UNCERTAIN",
    });
  });
});

describe("cancellation and manual evidence", () => {
  it("refuses to cancel or record manual evidence while an attempt is in flight", () => {
    const sending = claimed();
    expect(cancel(sending, NOW + 1)).toEqual({
      refused: "DISPATCH_IN_PROGRESS",
    });
    expect(recordManual(sending)).toEqual({
      refused: "DISPATCH_IN_PROGRESS",
    });
  });

  it("cancels a queued or failed send outright", () => {
    expect(cancel(queued, NOW)).toMatchObject({
      state: "CANCELED",
      uncertain: false,
    });
    const canceled = apply(queued, cancel(queued, NOW) as DeliveryPatch);
    expect(nextAction(canceled)).toBe("NONE");
    expect(cancel(canceled, NOW)).toBeNull();
  });

  it("keeps an uncertain canceled send open and raises a conflict on late acceptance", () => {
    const delivery = settled(claimed(), {
      kind: "UNKNOWN",
      code: "TIMEOUT",
    }).delivery;
    const canceled = apply(delivery, cancel(delivery, NOW) as DeliveryPatch);
    expect(canceled).toMatchObject({ state: "CANCELED", uncertain: true });
    expect(nextAction(canceled)).toBe("RECONCILE");
    const late = settle(canceled, {
      leaseId: "lease-1",
      version: claimed().version,
      outcome: { kind: "ACCEPTED", providerMessageId: "m-9" },
      now: NOW + 99,
    });
    expect(late?.finalize).toBe(false);
    const conflicted = apply(canceled, late!.patch);
    expect(conflicted).toMatchObject({
      state: "CANCELED",
      conflict: "ACCEPTED_AFTER_CANCEL",
      accepted: { providerMessageId: "m-9" },
    });
    expect(nextAction(conflicted)).toBe("CONTACT_SUPPLIER");
    const closed = apply(conflicted, acknowledge(conflicted) as DeliveryPatch);
    expect(
      nextAction({
        ...closed,
        acknowledged: { at: NOW + 99, acceptedConflict: true },
      }),
    ).toBe("NONE");
    expect(acknowledge(queued)).toEqual({ refused: "NOT_ACKNOWLEDGEABLE" });
    // Acknowledging mere uncertainty does not hide a later acceptance.
    const resigned = { ...canceled, acknowledged: { at: NOW + 2 } };
    expect(nextAction(resigned)).toBe("NONE");
    const later = settle(resigned, {
      leaseId: "lease-1",
      version: claimed().version,
      outcome: { kind: "ACCEPTED" },
      now: NOW + 2,
    });
    const reopened = { ...resigned, ...later!.patch } as Delivery;
    expect(nextAction(reopened)).toBe("CONTACT_SUPPLIER");
    expect(needsAttention(reopened)).toBe(true);
  });

  it("treats an expired in-flight attempt as uncertain when canceled", () => {
    const sending = claimed();
    const canceled = cancel(sending, NOW + DISPATCH_LIMITS.leaseMs);
    expect(canceled).toMatchObject({ state: "CANCELED", uncertain: true });
  });

  it("records a manual send only after a definitive failure of the provider send", () => {
    const failed = settled(claimed(), {
      kind: "FAILED",
      code: "REJECTED",
    }).delivery;
    const manual = apply(failed, recordManual(failed) as DeliveryPatch);
    expect(nextAction(manual)).toBe("NONE");
    expect(recordManual(manual)).toEqual({ refused: "ALREADY_ISSUED" });

    const uncertain = settled(claimed(), {
      kind: "UNKNOWN",
      code: "TIMEOUT",
    }).delivery;
    expect(recordManual(queued)).toEqual({ refused: "DISPATCH_IN_PROGRESS" });
    expect(recordManual(uncertain)).toEqual({ refused: "RECONCILE_REQUIRED" });
  });
});

describe("dispatch invariants", () => {
  type Step =
    | { kind: "claim" }
    | { kind: "settle"; outcome: SendOutcome; stale: boolean }
    | { kind: "expire"; late: boolean }
    | { kind: "retry" }
    | { kind: "check"; outcome: "ACCEPTED" | "NOT_FOUND" | "UNKNOWN" }
    | { kind: "cancel" }
    | { kind: "manual" };
  const step: fc.Arbitrary<Step> = fc.oneof(
    fc.constant({ kind: "claim" as const }),
    fc.record({
      kind: fc.constant("settle" as const),
      stale: fc.boolean(),
      outcome: fc.oneof(
        fc.constant({ kind: "ACCEPTED" as const }),
        fc.constant({ kind: "FAILED" as const, code: "REJECTED" }),
        fc.constant({ kind: "UNKNOWN" as const, code: "TIMEOUT" }),
      ),
    }),
    fc.record({ kind: fc.constant("expire" as const), late: fc.boolean() }),
    fc.constant({ kind: "retry" as const }),
    fc.record({
      kind: fc.constant("check" as const),
      outcome: fc.constantFrom(
        "ACCEPTED" as const,
        "NOT_FOUND" as const,
        "UNKNOWN" as const,
      ),
    }),
    fc.constant({ kind: "cancel" as const }),
    fc.constant({ kind: "manual" as const }),
  );

  it("issues at most once, never claims an uncertain send, and keeps every acceptance", () => {
    fc.assert(
      fc.property(fc.array(step, { maxLength: 40 }), (steps) => {
        let delivery: Delivery = queued;
        let now = NOW;
        let issued = 0;
        let leases = 0;
        let accepted = false;
        for (const next of steps) {
          now += 1000;
          const lease = delivery.leaseId ?? `lease-${leases}`;
          let patch: DeliveryPatch | null = null;
          if (next.kind === "claim") {
            if (delivery.uncertain) {
              expect(
                claim(delivery, { leaseId: "x", recipient: "r", now }),
              ).toBeNull();
            }
            patch = claim(delivery, {
              leaseId: `lease-${leases + 1}`,
              recipient: "r",
              now,
            });
            if (patch !== null) leases += 1;
          } else if (next.kind === "settle") {
            const result = settle(delivery, {
              leaseId: lease,
              version:
                (delivery.attempts.at(-1)?.claimVersion ?? 0) -
                (next.stale ? 1 : 0),
              outcome: next.outcome,
              now,
            });
            if (result !== null) {
              if (next.outcome.kind === "ACCEPTED") accepted = true;
              if (result.finalize) issued += 1;
              patch = result.patch;
            }
          } else if (next.kind === "expire") {
            if (next.late) now += DISPATCH_LIMITS.leaseMs;
            patch = expire(delivery, { leaseId: lease, now });
          } else if (next.kind === "retry") {
            const result = retry(delivery);
            patch = isRefused(result) ? null : result;
          } else if (next.kind === "check") {
            const started = startCheck(delivery, { checkId: "c", now });
            if (!isRefused(started)) {
              const result = checkResult(
                { ...delivery, ...started } as Delivery,
                {
                  checkId: "c",
                  now,
                  outcome:
                    next.outcome === "UNKNOWN"
                      ? { kind: "UNKNOWN", code: "X" }
                      : { kind: next.outcome },
                },
              );
              if (result !== null) {
                if (next.outcome === "ACCEPTED") accepted = true;
                if (result.finalize) issued += 1;
                patch = { ...started, ...result.patch };
              }
            }
          } else if (next.kind === "cancel") {
            const result = cancel(delivery, now);
            patch = result === null || isRefused(result) ? null : result;
          } else {
            const result = recordManual(delivery);
            if (!isRefused(result)) issued += 1;
            patch = isRefused(result) ? null : result;
          }
          if (patch !== null) delivery = apply(delivery, patch);
          expect(issued).toBeLessThanOrEqual(1);
          expect(delivery.attempts.length).toBeLessThanOrEqual(
            DISPATCH_LIMITS.attempts,
          );
          if (delivery.state === "QUEUED")
            expect(delivery.uncertain).toBe(false);
          if (accepted) expect(delivery.accepted).toBeDefined();
        }
      }),
    );
  });
});
