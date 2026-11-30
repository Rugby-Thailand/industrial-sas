import { fail, ok, type Result } from "../result";
import { MAX_QUANTITY_SCALE } from "./money";
import type { ReceivingStatus } from "./receiving";
import { routingKey } from "./requests";

/**
 * Purchase order accounting: allocation balances, frozen line pricing, the
 * approval-envelope comparison and the next action of an order. Pure, so
 * quantity conservation can be tested without a database.
 */

export const ORDER_LIMITS = Object.freeze({
  /** Allocations (PR-line sources) on one order. */
  sources: 50,
  destination: 120,
  paymentTerms: 200,
  supplierNote: 1000,
  recipient: 200,
  evidenceNote: 1000,
});
export const BASIS_POINTS = 10_000;
/** A manual send may be dated this far ahead of the server clock. */
export const SEND_CLOCK_SKEW_MS = 5 * 60_000;

export type RevisionStatus = "DRAFT" | "REAPPROVAL_REQUIRED" | "AUTHORIZED";
export type DispatchStatus = "NOT_SENT" | "ISSUED";
export type OrderStatus = "ACTIVE" | "CANCELED";

export interface AllocationQuantities {
  readonly status: "ACTIVE" | "RELEASED";
  readonly draftUnits: number;
  readonly orderedUnits: number;
  /** Outstanding issued units canceled after issue. */
  readonly canceledUnits?: number;
}

/** Issued quantity that still counts against PR demand and spend. */
export const committedUnits = (allocation: AllocationQuantities): number =>
  allocation.orderedUnits - (allocation.canceledUnits ?? 0);

/**
 * What an allocation withholds from new orders. A pending reduction keeps
 * the issued quantity until it is sent; a pending increase is reserved now.
 * Canceled outstanding units are no longer withheld.
 */
export const holdingUnits = (allocation: AllocationQuantities): number =>
  allocation.status === "ACTIVE"
    ? Math.max(allocation.draftUnits, committedUnits(allocation))
    : 0;

export interface DemandBalance {
  readonly approvedUnits: number;
  readonly canceledUnits: number;
  readonly heldUnits: number;
}

/** Approved, less canceled demand, draft reservations and ordered units. */
export const openUnits = (demand: DemandBalance): number =>
  demand.approvedUnits - demand.canceledUnits - demand.heldUnits;

export interface HoldingChange {
  readonly demandId: string;
  readonly before: number;
  readonly after: number;
}

/**
 * New held units per demand line after `changes`, or the first line whose
 * balance they would overdraw. Every change is checked before any is
 * applied, so a refusal leaves all balances as they were.
 */
export function applyHoldings(
  demand: ReadonlyMap<string, DemandBalance>,
  changes: readonly HoldingChange[],
): Result<ReadonlyMap<string, number>, { readonly demandId: string }> {
  const held = new Map<string, number>();
  for (const change of changes) {
    const balance = demand.get(change.demandId);
    if (
      balance === undefined ||
      !Number.isSafeInteger(change.after) ||
      change.after < 0
    )
      return fail({ demandId: change.demandId });
    const next =
      (held.get(change.demandId) ?? balance.heldUnits) +
      change.after -
      change.before;
    if (next < 0 || next > balance.approvedUnits - balance.canceledUnits)
      return fail({ demandId: change.demandId });
    held.set(change.demandId, next);
  }
  return ok(held);
}

export interface LinePriceInput {
  readonly quantityUnits: number;
  readonly quantityScale: number;
  readonly unitPriceMinor: number;
  readonly discountBasisPoints: number;
  readonly taxRateBasisPoints: number;
}

const halfUp = (numerator: bigint, denominator: bigint) =>
  (numerator * 2n + denominator) / (denominator * 2n);

/**
 * Net (after discount), tax and gross amounts of one line, each rounded
 * half up once per line. Null for an invalid or unsafe input.
 */
export function priceLine(input: LinePriceInput): {
  readonly netMinor: number;
  readonly taxMinor: number;
  readonly amountMinor: number;
} | null {
  const {
    quantityUnits,
    quantityScale,
    unitPriceMinor,
    discountBasisPoints,
    taxRateBasisPoints,
  } = input;
  if (
    !Number.isSafeInteger(quantityUnits) ||
    quantityUnits <= 0 ||
    !Number.isInteger(quantityScale) ||
    quantityScale < 0 ||
    quantityScale > MAX_QUANTITY_SCALE ||
    !Number.isSafeInteger(unitPriceMinor) ||
    unitPriceMinor < 0 ||
    !Number.isInteger(discountBasisPoints) ||
    discountBasisPoints < 0 ||
    discountBasisPoints > BASIS_POINTS ||
    !Number.isInteger(taxRateBasisPoints) ||
    taxRateBasisPoints < 0 ||
    taxRateBasisPoints > BASIS_POINTS
  )
    return null;
  const bp = BigInt(BASIS_POINTS);
  const net = halfUp(
    BigInt(quantityUnits) *
      BigInt(unitPriceMinor) *
      (bp - BigInt(discountBasisPoints)),
    10n ** BigInt(quantityScale) * bp,
  );
  const tax = halfUp(net * BigInt(taxRateBasisPoints), bp);
  const amount = net + tax;
  if (amount > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return {
    netMinor: Number(net),
    taxMinor: Number(tax),
    amountMinor: Number(amount),
  };
}

export interface SourceCandidate {
  readonly demandId: string;
  readonly description: string;
  readonly unit: string;
  readonly quantityScale: number;
  readonly unitPriceMinor: number;
  readonly quantityUnits: number;
}

export interface GroupedLine<Source extends SourceCandidate> {
  readonly description: string;
  readonly unit: string;
  readonly quantityScale: number;
  readonly unitPriceMinor: number;
  readonly sources: readonly Source[];
}

/**
 * Merge compatible request lines into order lines: the same item, unit and
 * quantity precision. Lines in another unit stay separate; nothing is
 * converted. A merged line starts at the lowest approved estimate.
 */
export function groupSources<Source extends SourceCandidate>(
  sources: readonly Source[],
): readonly GroupedLine<Source>[] {
  const groups = new Map<string, Source[]>();
  for (const source of sources) {
    const key = [
      routingKey(source.description),
      routingKey(source.unit),
      source.quantityScale,
    ].join("\u0000");
    groups.set(key, [...(groups.get(key) ?? []), source]);
  }
  return [...groups.values()].map((members) => ({
    description: members[0]!.description,
    unit: members[0]!.unit,
    quantityScale: members[0]!.quantityScale,
    unitPriceMinor: Math.min(...members.map((member) => member.unitPriceMinor)),
    sources: members,
  }));
}

export interface EnvelopeLine {
  readonly quantityUnits: number;
  readonly quantityScale: number;
  readonly unitPriceMinor: number;
  readonly discountBasisPoints?: number;
  readonly taxRateBasisPoints?: number;
}

/** Quantity × unit price after discount and tax, before rounding. */
function exactCommitment(line: EnvelopeLine): bigint {
  return (
    BigInt(line.quantityUnits) *
    BigInt(line.unitPriceMinor) *
    BigInt(BASIS_POINTS - (line.discountBasisPoints ?? 0)) *
    BigInt(BASIS_POINTS + (line.taxRateBasisPoints ?? 0)) *
    10n ** BigInt(MAX_QUANTITY_SCALE - line.quantityScale)
  );
}
const EXACT_DENOMINATOR =
  10n ** BigInt(MAX_QUANTITY_SCALE) * BigInt(BASIS_POINTS) ** 2n;

/** Each split order contributes at most one revision's commitment. */
export interface OrderCommitment {
  readonly proposed: readonly EnvelopeLine[];
  readonly issued?: readonly EnvelopeLine[];
}

export function compareEnvelope(
  approved: readonly EnvelopeLine[],
  orders: readonly OrderCommitment[],
): {
  readonly approvedMinor: number;
  readonly committedMinor: number;
  readonly exceeded: boolean;
} {
  const sum = (lines: readonly EnvelopeLine[]) =>
    lines.reduce((total, line) => total + exactCommitment(line), 0n);
  const approvedExact = sum(approved);
  const committedExact = orders.reduce((total, order) => {
    const proposed = sum(order.proposed);
    const issued = sum(order.issued ?? []);
    return total + (issued > proposed ? issued : proposed);
  }, 0n);
  return {
    approvedMinor: Number(halfUp(approvedExact, EXACT_DENOMINATOR)),
    committedMinor: Number(halfUp(committedExact, EXACT_DENOMINATOR)),
    exceeded: committedExact > approvedExact,
  };
}

export type OrderAction =
  "AUTHORIZE" | "REAPPROVE" | "SEND" | "AWAIT_RECEIPT" | "NONE";

/** What the order waits for. Sign-off, dispatch and receipt stay distinct. */
export function nextOrderAction(order: {
  readonly status: OrderStatus;
  readonly revisionStatus: RevisionStatus;
  readonly dispatchStatus: DispatchStatus;
  readonly receivingStatus?: ReceivingStatus;
}): OrderAction {
  if (order.status === "CANCELED") return "NONE";
  if (order.dispatchStatus === "ISSUED")
    return order.receivingStatus === "CLOSED" ? "NONE" : "AWAIT_RECEIPT";
  if (order.revisionStatus === "REAPPROVAL_REQUIRED") return "REAPPROVE";
  return order.revisionStatus === "AUTHORIZED" ? "SEND" : "AUTHORIZE";
}

/** Display number of the n-th order of an organization. */
export const orderNumber = (sequence: number): string =>
  `PO-${String(sequence).padStart(6, "0")}`;
