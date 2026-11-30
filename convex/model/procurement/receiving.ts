import { fail, ok, type Result } from "../result";

/**
 * Receipt accounting for issued purchase orders: how received, corrected and
 * canceled quantities split across the PR-to-PO allocations of a line, how a
 * received line counts, and the order's receiving progress. Pure, so
 * conservation (accepted + canceled + outstanding = issued) can be tested
 * without a database. Receipt evidence never moves stock.
 */

export type ReceivingStatus = "AWAITING" | "PARTIAL" | "CLOSED";
export type ExceptionReason =
  "DAMAGED" | "EXCESS" | "WRONG_ITEM" | "AMENDMENT_PENDING";
/** Reasons a receiver may give; a pending amendment is routed by the server. */
export const RECEIVER_EXCEPTION_REASONS = [
  "DAMAGED",
  "EXCESS",
  "WRONG_ITEM",
] as const;

export const RECEIVING_LIMITS = Object.freeze({
  note: 1000,
  /** A supplier's delivery note or service reference. */
  reference: 120,
  /** Receipt, correction and cancellation events of one order. */
  events: 200,
  exceptions: 100,
});

export interface AllocationReceipt {
  readonly id: string;
  /** Units in the issued revision. */
  readonly orderedUnits: number;
  readonly receivedUnits: number;
  readonly canceledUnits: number;
}

export const outstandingUnits = (allocation: AllocationReceipt): number =>
  allocation.orderedUnits - allocation.receivedUnits - allocation.canceledUnits;

/** Units of one event booked to one allocation; negative for a reversal. */
export interface Share {
  readonly allocationId: string;
  readonly units: number;
}

function take(
  pool: readonly { readonly id: string; readonly available: number }[],
  units: number,
): readonly Share[] | null {
  if (!Number.isSafeInteger(units) || units <= 0) return null;
  const shares: Share[] = [];
  let left = units;
  for (const { id, available } of pool) {
    const units = Math.min(left, available);
    if (units > 0) {
      shares.push({ allocationId: id, units });
      left -= units;
    }
  }
  return left === 0 ? shares : null;
}

/**
 * Distribute units over a line's outstanding allocation balances, in the
 * order the issued revision lists its sources. Receipts fill the first
 * source first and cancellations take from the last, so the first-listed
 * request is filled first and canceled last. Null when the line's
 * outstanding balance is too small.
 */
export function splitOutstanding(
  allocations: readonly AllocationReceipt[],
  units: number,
  from: "FIRST" | "LAST",
): readonly Share[] | null {
  const pool = allocations.map((allocation) => ({
    id: allocation.id,
    available: outstandingUnits(allocation),
  }));
  return take(from === "FIRST" ? pool : pool.reverse(), units);
}

/** Remaining booking lots in chronological order, after linked reversals. */
export function netShares(events: readonly (readonly Share[])[]): Share[] {
  const lots: { allocationId: string; units: number }[] = [];
  for (const shares of events) {
    for (const share of shares) {
      if (share.units > 0) {
        lots.push({ ...share });
        continue;
      }
      let left = -share.units;
      for (let i = lots.length - 1; i >= 0 && left > 0; i--) {
        const lot = lots[i]!;
        if (lot.allocationId !== share.allocationId) continue;
        const units = Math.min(left, lot.units);
        lot.units -= units;
        left -= units;
      }
    }
  }
  return lots.filter((lot) => lot.units > 0);
}

/**
 * Reverse units of an earlier receipt from the allocations it was booked to,
 * latest share first, as negative shares. Null when the receipt's remaining
 * net quantity is too small.
 */
export function splitReversal(
  net: readonly Share[],
  units: number,
): readonly Share[] | null {
  const shares = take(
    net
      .map((share) => ({ id: share.allocationId, available: share.units }))
      .reverse(),
    units,
  );
  if (shares === null) return null;
  const reversal = new Map<string, number>();
  for (const { allocationId, units } of shares)
    reversal.set(allocationId, (reversal.get(allocationId) ?? 0) - units);
  return [...reversal].map(([allocationId, units]) => ({
    allocationId,
    units,
  }));
}

export interface LineReceipt {
  readonly issuedUnits: number;
  readonly acceptedUnits: number;
  readonly canceledUnits: number;
}

export const lineOutstanding = (line: LineReceipt): number =>
  line.issuedUnits - line.acceptedUnits - line.canceledUnits;

/**
 * Closed once nothing is outstanding and no exception or amendment remains
 * unresolved; a restoring correction reopens it. Separate from sign-off and
 * dispatch.
 */
export function receivingStatus(input: {
  readonly lines: readonly LineReceipt[];
  readonly openExceptions: number;
  readonly amendmentPending: boolean;
}): ReceivingStatus {
  const outstanding = input.lines.reduce(
    (sum, line) => sum + lineOutstanding(line),
    0,
  );
  if (
    outstanding === 0 &&
    input.openExceptions === 0 &&
    !input.amendmentPending
  )
    return "CLOSED";
  return input.lines.some(
    (line) => line.acceptedUnits > 0 || line.canceledUnits > 0,
  )
    ? "PARTIAL"
    : "AWAITING";
}

export interface ReceiptLineInput {
  readonly acceptedUnits: number;
  readonly exceptionUnits?: number;
  readonly exceptionReason?: ExceptionReason;
  /** The whole outstanding service was performed and accepted. */
  readonly service?: boolean;
}

export interface RoutedLine {
  readonly accepted: number;
  readonly exceptions: readonly {
    readonly reason: ExceptionReason;
    readonly units: number;
  }[];
}

const count = (value: number) => Number.isSafeInteger(value) && value >= 0;

/**
 * How one received line counts. Accepted units must fit the outstanding
 * balance; damaged, excess and wrong items are recorded for review and never
 * counted. While a pending amendment reduces the line, its receipt is held
 * for review instead of being accepted.
 */
export function routeReceiptLine(
  line: ReceiptLineInput,
  state: {
    readonly outstandingUnits: number;
    readonly reductionPending: boolean;
  },
): Result<RoutedLine, "FIELD_INVALID" | "OVER_RECEIPT"> {
  const exceptionUnits = line.exceptionUnits ?? 0;
  if (
    !count(line.acceptedUnits) ||
    !count(exceptionUnits) ||
    line.acceptedUnits + exceptionUnits === 0 ||
    exceptionUnits > 0 !== (line.exceptionReason !== undefined) ||
    line.exceptionReason === "AMENDMENT_PENDING" ||
    (line.service === true &&
      (exceptionUnits > 0 ||
        line.acceptedUnits === 0 ||
        line.acceptedUnits !== state.outstandingUnits))
  )
    return fail("FIELD_INVALID");
  const reported =
    exceptionUnits > 0
      ? [{ reason: line.exceptionReason!, units: exceptionUnits }]
      : [];
  if (state.reductionPending)
    return ok({
      accepted: 0,
      exceptions: [
        ...(line.acceptedUnits > 0
          ? [
              {
                reason: "AMENDMENT_PENDING" as const,
                units: line.acceptedUnits,
              },
            ]
          : []),
        ...reported,
      ],
    });
  if (line.acceptedUnits > state.outstandingUnits) return fail("OVER_RECEIPT");
  return ok({ accepted: line.acceptedUnits, exceptions: reported });
}
