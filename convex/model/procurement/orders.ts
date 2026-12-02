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
  readonly approvedUnits?: number;
  readonly openUnits?: number;
}

export interface GroupedLine<Source extends SourceCandidate> {
  readonly description: string;
  readonly unit: string;
  readonly quantityScale: number;
  readonly unitPriceMinor: number;
  readonly sources: readonly Source[];
}

/**
 * True when merging `members` into a single order line at the lowest approved
 * estimate never inflates any source's rounded commitment beyond its own
 * approved line headroom (preserving the strict split-order comparison without
 * triggering false over-budget reapproval from automatic merging).
 */
function mergePreservesRoundedComparison<Source extends SourceCandidate>(
  members: readonly Source[],
): boolean {
  if (members.length <= 1) return true;
  const unitPriceMinor = Math.min(
    ...members.map((member) => member.unitPriceMinor),
  );
  const totalUnits = members.reduce((sum, m) => sum + m.quantityUnits, 0);
  if (!Number.isSafeInteger(totalUnits) || totalUnits <= 0) return false;
  let offsetUnits = 0;
  for (const member of members) {
    const approvedSolo = roundedCommitment({
      quantityUnits: member.quantityUnits,
      quantityScale: member.quantityScale,
      unitPriceMinor: member.unitPriceMinor,
    });
    const mergedShare = roundedCommitment({
      quantityUnits: member.quantityUnits,
      quantityScale: member.quantityScale,
      unitPriceMinor,
      line: { quantityUnits: totalUnits, offsetUnits },
    });
    if (approvedSolo === null || mergedShare === null) return false;
    if (mergedShare > approvedSolo) {
      if (
        member.approvedUnits === undefined ||
        member.approvedUnits <= member.quantityUnits
      ) {
        return false;
      }
      const openUnits = member.openUnits ?? member.approvedUnits;
      const priorUnits = Math.max(0, member.approvedUnits - openUnits);
      const remainingUnits = Math.max(0, openUnits - member.quantityUnits);
      const approvedLine = roundedCommitment({
        quantityUnits: member.approvedUnits,
        quantityScale: member.quantityScale,
        unitPriceMinor: member.unitPriceMinor,
      });
      const priorRounded = roundedCommitment({
        quantityUnits: priorUnits,
        quantityScale: member.quantityScale,
        unitPriceMinor: member.unitPriceMinor,
      });
      const remainingRounded = roundedCommitment({
        quantityUnits: remainingUnits,
        quantityScale: member.quantityScale,
        unitPriceMinor: member.unitPriceMinor,
      });
      if (
        approvedLine === null ||
        priorRounded === null ||
        remainingRounded === null ||
        priorRounded + mergedShare + remainingRounded > approvedLine
      ) {
        return false;
      }
    }
    offsetUnits += member.quantityUnits;
  }
  return true;
}

/**
 * Merge compatible request lines into order lines: the same item, unit and
 * quantity precision. Lines in another unit stay separate; nothing is
 * converted. A merged line starts at the lowest approved estimate, and lines
 * stay separate whenever automatic merging would round any source above its
 * individual approved-price comparison.
 */
export function groupSources<Source extends SourceCandidate>(
  sources: readonly Source[],
): readonly GroupedLine<Source>[] {
  const bucketsByKey = new Map<string, Source[][]>();
  const orderedBuckets: Source[][] = [];
  for (const source of sources) {
    const key = [
      routingKey(source.description),
      routingKey(source.unit),
      source.quantityScale,
    ].join("\u0000");
    const candidates = bucketsByKey.get(key) ?? [];
    const target = candidates.find((bucket) =>
      mergePreservesRoundedComparison([...bucket, source]),
    );
    if (target) {
      target.push(source);
    } else {
      const fresh = [source];
      candidates.push(fresh);
      bucketsByKey.set(key, candidates);
      orderedBuckets.push(fresh);
    }
  }
  return orderedBuckets.map((members) => ({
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
  /**
   * The order line this source shares with others: the line's units and
   * where this source starts in it. Absent when the source is the line.
   */
  readonly line?: {
    readonly quantityUnits: number;
    readonly offsetUnits: number;
  };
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
/**
 * The minor units this source commits: its part of the line amount the
 * order actually states, rounded half up once per line. Sources sharing a
 * line split that amount by quantity, cumulatively, so their parts add up
 * to it exactly. Null when the line cannot be priced.
 */
function roundedCommitment(line: EnvelopeLine): bigint | null {
  const total = line.line?.quantityUnits ?? line.quantityUnits;
  const offset = line.line?.offsetUnits ?? 0;
  if (line.quantityUnits === 0) return 0n;
  const price = priceLine({
    quantityUnits: total,
    quantityScale: line.quantityScale,
    unitPriceMinor: line.unitPriceMinor,
    discountBasisPoints: line.discountBasisPoints ?? 0,
    taxRateBasisPoints: line.taxRateBasisPoints ?? 0,
  });
  if (
    price === null ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset + line.quantityUnits > total
  )
    return null;
  const amount = BigInt(price.amountMinor);
  const upTo = (units: number) => halfUp(amount * BigInt(units), BigInt(total));
  return upTo(offset + line.quantityUnits) - upTo(offset);
}

/** Each split order contributes at most one revision's commitment. */
export interface OrderCommitment {
  readonly proposed: readonly EnvelopeLine[];
  readonly issued?: readonly EnvelopeLine[];
}

/**
 * Compare what split orders commit against the approved lines, both as
 * money and exactly. The money is the rounded line amounts the orders
 * state, against the rounded amounts the approver saw, so rounding on each
 * of several orders can never add up past the approval. The exact
 * comparison still catches a change too small to survive rounding.
 */
export function compareEnvelope(
  approved: readonly EnvelopeLine[],
  orders: readonly OrderCommitment[],
): {
  readonly approvedMinor: number;
  readonly committedMinor: number;
  readonly exceeded: boolean;
} {
  const exact = (lines: readonly EnvelopeLine[]) =>
    lines.reduce((total, line) => total + exactCommitment(line), 0n);
  let unpriced = false;
  const money = (lines: readonly EnvelopeLine[]) =>
    lines.reduce((total, line) => {
      const amount = roundedCommitment(line);
      if (amount === null) unpriced = true;
      return total + (amount ?? 0n);
    }, 0n);
  const greater = (left: bigint, right: bigint) =>
    left > right ? left : right;
  const approvedExact = exact(approved);
  const approvedMoney = money(approved);
  let committedExact = 0n;
  let committedMoney = 0n;
  for (const order of orders) {
    committedExact += greater(exact(order.proposed), exact(order.issued ?? []));
    committedMoney += greater(money(order.proposed), money(order.issued ?? []));
  }
  const safe = (value: bigint) =>
    Number(
      value > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : value,
    );
  return {
    approvedMinor: safe(approvedMoney),
    committedMinor: safe(committedMoney),
    exceeded:
      unpriced ||
      committedMoney > approvedMoney ||
      committedExact > approvedExact,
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
