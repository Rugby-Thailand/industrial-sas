/**
 * Automatic release of eligible repeat orders. Pure, so eligibility, the
 * daily limit and the reservation lifecycle can be tested without a
 * database or a provider.
 *
 * Release rules are versioned per scope: one organization rule and one rule
 * per supplier. Each version is immutable once published; a change publishes
 * the next version. Automatic release is OFF until an organization publishes
 * a rule. The effective mode for one order is the lower of the organization
 * rule and its supplier's rule (OFF < DRY_RUN < ENABLED), so a supplier
 * without a rule is never released automatically.
 *
 * A repeat order is the first issue of an order whose every line repeats a
 * line of an earlier order from the same supplier, in the same currency,
 * that was issued within the rule's window and is fully received: the same
 * item (request category and normalized description), unit and quantity
 * precision, at a net unit price within the allowed variance of that
 * earlier line's net price. The most recently issued qualifying order is the
 * basis for each line.
 *
 * The daily limit counts reservations in the rule's currency on the
 * organization-local calendar day (Asia/Bangkok by default) on which the
 * send was queued. A reservation is held while the send's outcome is
 * unknown, released by a known failure or a settled cancellation, and kept
 * once the supplier accepted it.
 */

import { businessDateOf, timezoneOffsetMinutes } from "../hr/calendar";
import { fail, ok, type Result } from "../result";
import { routingKey } from "./requests";

export type ReleaseMode = "OFF" | "DRY_RUN" | "ENABLED";
const RANK: Readonly<Record<ReleaseMode, number>> = {
  OFF: 0,
  DRY_RUN: 1,
  ENABLED: 2,
};

export const DEFAULT_RELEASE_TIME_ZONE = "Asia/Bangkok";

export const RELEASE_LIMITS = Object.freeze({
  /** Longest repeat window, in days. */
  windowDays: 365,
  /** Widest allowed price variance: 50%. */
  varianceBasisPoints: 5000,
  /** Earlier orders of one supplier searched for a repeat basis. */
  basisOrders: 50,
  /** Request documents to read per decision, including the current order. */
  basisRequests: 100,
  /** Rule and pause notes. */
  note: 500,
});

/** The rule a scope runs on; absent means OFF. */
export const effectiveMode = (
  organization: ReleaseMode | undefined,
  supplier: ReleaseMode | undefined,
): ReleaseMode => {
  const org = organization ?? "OFF";
  const own = supplier ?? "OFF";
  return RANK[org] <= RANK[own] ? org : own;
};

export type Refused = { readonly refused: string };
export const isRefused = (value: unknown): value is Refused =>
  typeof value === "object" && value !== null && "refused" in value;

/**
 * The next version of one rule. Enabling sends only follows a dry run of
 * the same scope, and only the policy owner or a policy administrator may
 * publish an enabled version. Turning a rule down to dry run or off is
 * always allowed, so anyone who manages release can stop it.
 */
export function modeTransition(
  previous: ReleaseMode | undefined,
  next: ReleaseMode,
  canEnable: boolean,
): Refused | null {
  if (next !== "ENABLED") return null;
  if (!canEnable) return { refused: "ENABLE_NOT_ALLOWED" };
  if (previous !== "DRY_RUN" && previous !== "ENABLED")
    return { refused: "DRY_RUN_REQUIRED" };
  return null;
}

/** The organization-local calendar day an instant falls on. */
export function releaseDay(
  instant: number,
  timeZone: string,
): Result<string, { readonly code: "TIMEZONE_UNSUPPORTED" }> {
  const offset = timezoneOffsetMinutes(timeZone);
  return offset.ok ? ok(businessDateOf(instant, offset.value)) : offset;
}

/* Eligibility ------------------------------------------------------------ */

export type HoldReason =
  /** Not authorized, or beyond its approval envelope. */
  | "NOT_RELEASABLE"
  /** A change to an issued order always goes to the buyer. */
  | "AMENDMENT"
  | "RELEASE_RULE_CHANGED"
  | "RECIPIENT_CHANGED"
  | "BASIS_SEARCH_LIMIT"
  | "SUPPLIER_RULE_OFF"
  | "SUPPLIER_INACTIVE"
  | "SUPPLIER_NOT_OPTED_IN"
  | "RECIPIENT_UNVERIFIED"
  | "CURRENCY_MISMATCH"
  | "ORDER_LIMIT"
  | "DAILY_LIMIT"
  | "NO_REPEAT_BASIS"
  | "PRICE_VARIANCE"
  | "PAUSED"
  | "SUPPLIER_PAUSED"
  | "TIMEZONE_UNSUPPORTED";

export const HOLD_REASONS: readonly HoldReason[] = Object.freeze([
  "NOT_RELEASABLE",
  "AMENDMENT",
  "RELEASE_RULE_CHANGED",
  "RECIPIENT_CHANGED",
  "BASIS_SEARCH_LIMIT",
  "SUPPLIER_RULE_OFF",
  "SUPPLIER_INACTIVE",
  "SUPPLIER_NOT_OPTED_IN",
  "RECIPIENT_UNVERIFIED",
  "CURRENCY_MISMATCH",
  "ORDER_LIMIT",
  "DAILY_LIMIT",
  "NO_REPEAT_BASIS",
  "PRICE_VARIANCE",
  "PAUSED",
  "SUPPLIER_PAUSED",
  "TIMEZONE_UNSUPPORTED",
]);

/** Item identity across orders: request category, description, unit, precision. */
export const itemKey = (line: {
  readonly categoryKey: string | readonly string[];
  readonly description: string;
  readonly unit: string;
  readonly quantityScale: number;
}) =>
  JSON.stringify([
    typeof line.categoryKey === "string"
      ? [line.categoryKey]
      : line.categoryKey,
    routingKey(line.description),
    routingKey(line.unit),
    line.quantityScale,
  ]);

export interface PricedLine {
  readonly lineKey: string;
  readonly itemKey: string;
  readonly unitPriceMinor: number;
  readonly discountBasisPoints: number;
}

export interface BasisOrder {
  readonly orderId: string;
  readonly number: string;
  readonly revision: number;
  readonly currency: string;
  readonly issuedAt: number;
  readonly lines: readonly PricedLine[];
}

export interface BasisMatch {
  readonly lineKey: string;
  readonly orderId: string;
  readonly orderNumber: string;
  readonly revision: number;
}

/** Net unit price × 10 000, exact. */
const net = (line: PricedLine) =>
  BigInt(line.unitPriceMinor) * BigInt(10_000 - line.discountBasisPoints);

/** |price − basis| ≤ variance × basis, both net of discount. */
export function withinVariance(
  price: PricedLine,
  basis: PricedLine,
  varianceBasisPoints: number,
): boolean {
  const candidate = net(price);
  const reference = net(basis);
  const difference =
    candidate > reference ? candidate - reference : reference - candidate;
  return difference * 10_000n <= BigInt(varianceBasisPoints) * reference;
}

/**
 * Match every line to the most recently issued earlier order that carries
 * the same item. `orders` must already be fully received and from the same
 * supplier; this filters currency and the window.
 */
export function repeatBasis(
  lines: readonly PricedLine[],
  orders: readonly BasisOrder[],
  input: {
    readonly currency: string;
    readonly now: number;
    readonly windowDays: number;
    readonly varianceBasisPoints: number;
    /** An unscanned order might have been issued at or before this instant. */
    readonly unscannedIssuedThrough?: number;
  },
): { readonly reasons: readonly HoldReason[]; readonly basis: BasisMatch[] } {
  const earliest = input.now - input.windowDays * 86_400_000;
  const recent = orders
    .filter(
      (order) =>
        order.currency === input.currency &&
        order.issuedAt >= earliest &&
        order.issuedAt <= input.now,
    )
    .sort((a, b) => b.issuedAt - a.issuedAt);
  const reasons = new Set<HoldReason>();
  const basis: BasisMatch[] = [];
  if (lines.length === 0) reasons.add("NO_REPEAT_BASIS");
  for (const line of lines) {
    const match = recent.find((order) =>
      order.lines.some((row) => row.itemKey === line.itemKey),
    );
    if (
      input.unscannedIssuedThrough !== undefined &&
      (match === undefined || match.issuedAt <= input.unscannedIssuedThrough)
    ) {
      reasons.add("BASIS_SEARCH_LIMIT");
      continue;
    }
    if (match === undefined) {
      reasons.add("NO_REPEAT_BASIS");
      continue;
    }
    // A single order can quote the same item at several different net prices.
    const references = match.lines.filter(
      (row) => row.itemKey === line.itemKey,
    );
    if (
      references.some(
        (row) => !withinVariance(line, row, input.varianceBasisPoints),
      )
    )
      reasons.add("PRICE_VARIANCE");
    basis.push({
      lineKey: line.lineKey,
      orderId: match.orderId,
      orderNumber: match.number,
      revision: match.revision,
    });
  }
  return { reasons: HOLD_REASONS.filter((code) => reasons.has(code)), basis };
}

/* Limits ----------------------------------------------------------------- */

export interface DailyLedger {
  /** Held and kept reservations of queued automatic sends. */
  readonly reservedMinor: number;
  /** Orders a dry run would have released that day. */
  readonly simulatedMinor: number;
}
export const EMPTY_LEDGER: DailyLedger = Object.freeze({
  reservedMinor: 0,
  simulatedMinor: 0,
});

const safeAmount = (value: number) => Number.isSafeInteger(value) && value >= 0;

/** Whether one more order fits the day; dry runs also count their simulations. */
export function fitsDailyLimit(
  ledger: DailyLedger,
  amountMinor: number,
  limitMinor: number,
  mode: "DRY_RUN" | "ENABLED",
): boolean {
  if (!safeAmount(amountMinor) || !safeAmount(limitMinor)) return false;
  const used =
    ledger.reservedMinor + (mode === "DRY_RUN" ? ledger.simulatedMinor : 0);
  return amountMinor <= limitMinor - used;
}

/**
 * Reserve an automatic send against the day, or refuse. Called in the
 * mutation that queues the send, so concurrent orders serialize on the
 * ledger and can never exceed the limit together.
 */
export function reserve(
  ledger: DailyLedger,
  amountMinor: number,
  limitMinor: number,
): DailyLedger | Refused {
  if (!fitsDailyLimit(ledger, amountMinor, limitMinor, "ENABLED"))
    return { refused: "DAILY_LIMIT" };
  return { ...ledger, reservedMinor: ledger.reservedMinor + amountMinor };
}

/** Return a released reservation to the day; never below zero. */
export const unreserve = (
  ledger: DailyLedger,
  amountMinor: number,
): DailyLedger => ({
  ...ledger,
  reservedMinor: Math.max(0, ledger.reservedMinor - amountMinor),
});

export type ReservationState = "HELD" | "RELEASED" | "KEPT";

/**
 * Where a held reservation stands after a send transition. Final once
 * released or kept: a retry after a known failure is a buyer release and is
 * not counted against the automatic limit again.
 */
export function reservationAfter(
  current: ReservationState,
  delivery: {
    readonly state: string;
    readonly uncertain: boolean;
    readonly conflict?: string;
  },
): ReservationState {
  if (current !== "HELD") return current;
  if (delivery.state === "ACCEPTED" || delivery.conflict !== undefined)
    return "KEPT";
  if (delivery.state === "FAILED") return "RELEASED";
  if (delivery.state === "CANCELED")
    return delivery.uncertain ? "HELD" : "RELEASED";
  // QUEUED, SENDING and UNKNOWN: the provider may still accept it.
  return "HELD";
}

/* Decision --------------------------------------------------------------- */

export type DecisionOutcome = "QUEUED" | "WOULD_RELEASE" | "HELD";

export const decisionOutcome = (
  mode: "DRY_RUN" | "ENABLED",
  reasons: readonly HoldReason[],
): DecisionOutcome =>
  reasons.length > 0 ? "HELD" : mode === "ENABLED" ? "QUEUED" : "WOULD_RELEASE";

/** Validate a rule's numbers before publishing it. */
export function ruleNumbers(input: {
  readonly perOrderLimitMinor: number;
  readonly dailyLimitMinor?: number;
  readonly windowDays?: number;
  readonly varianceBasisPoints?: number;
}): Result<null, { readonly field: string }> {
  if (!safeAmount(input.perOrderLimitMinor) || input.perOrderLimitMinor === 0)
    return fail({ field: "perOrderLimitMinor" });
  if (
    input.dailyLimitMinor !== undefined &&
    (!safeAmount(input.dailyLimitMinor) ||
      input.dailyLimitMinor < input.perOrderLimitMinor)
  )
    return fail({ field: "dailyLimitMinor" });
  if (
    input.windowDays !== undefined &&
    (!Number.isSafeInteger(input.windowDays) ||
      input.windowDays < 1 ||
      input.windowDays > RELEASE_LIMITS.windowDays)
  )
    return fail({ field: "windowDays" });
  if (
    input.varianceBasisPoints !== undefined &&
    (!Number.isSafeInteger(input.varianceBasisPoints) ||
      input.varianceBasisPoints < 0 ||
      input.varianceBasisPoints > RELEASE_LIMITS.varianceBasisPoints)
  )
    return fail({ field: "priceVarianceBasisPoints" });
  return ok(null);
}
