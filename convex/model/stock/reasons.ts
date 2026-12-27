/**
 * The reasons people choose from, as codes. The texts are `reasons.<CODE>` of
 * the namespace `StockPallets`, so a code means the same in every list. Where
 * "something else" is offered, the reason is what the person typed. Closing
 * the rest of a delivery or a place has no list: that reason is always typed.
 */

/**
 * The red sign on the wall. Nobody at a truck can pass it, no other hold takes
 * its place, and whoever ends it says why.
 */
export const CANCELLED_BLOCK = "CANCELLED_BLOCK";
export const HOLD_REASONS = [
  "QUALITY_CHECK",
  "DAMAGED",
  "WRONG_LABEL",
  "WAITING_FOR_DECISION",
  CANCELLED_BLOCK,
] as const;
/** The hold that goods get when they come back from a customer. */
export const CAME_BACK_HOLD = "CAME_BACK_CHECK";

export type OutKind = "WRITTEN_OFF" | "USED" | "SUPPLIER_RETURN";
/** Why goods leave the stock without a shipment, and what the book calls it. */
export const OUT_REASONS = {
  DAMAGED: "WRITTEN_OFF",
  LOST: "WRITTEN_OFF",
  EXPIRED: "WRITTEN_OFF",
  USED_INSIDE: "USED",
  SAMPLE: "USED",
  SENT_BACK: "SUPPLIER_RETURN",
} as const satisfies Readonly<Record<string, OutKind>>;
export type OutReason = keyof typeof OUT_REASONS;
export const isOutReason = (reason: string): reason is OutReason =>
  Object.hasOwn(OUT_REASONS, reason);

/** Who used it, for `USED_INSIDE`. */
export const TEAMS = [
  "TEAM_PRODUCTION",
  "TEAM_QUALITY",
  "TEAM_SALES",
  "TEAM_MAINTENANCE",
] as const;

export const PROBLEM_REASONS = [
  "DAMAGED",
  "WRONG_LABEL",
  "WRONG_PIECES",
  "WRONG_SPOT",
  "OUT_OF_REACH",
] as const;
export const isProblemReason = (reason: string) =>
  (PROBLEM_REASONS as readonly string[]).includes(reason);

/** Why a count differs from the system. */
export const COUNT_REASONS = [
  "NOT_KNOWN",
  "SHIPPED_NOT_BOOKED",
  "PUT_ELSEWHERE",
  "THROWN_AWAY",
  "USED_INSIDE",
  "NEVER_ARRIVED",
] as const;

/** Why pieces were refused when a delivery came. */
export const REFUSED_REASONS = [
  "DAMAGED",
  "WRONG_PRODUCT",
  "TOO_OLD",
  "WET",
] as const;

/** Why a customer sent goods back. */
export const RETURN_REASONS = [
  "WRONG_PRODUCT",
  "DAMAGED",
  "TOO_MANY",
  "REFUSED",
] as const;

/** Why the pieces or the size of a pallet are corrected. */
export const CORRECT_REASONS = [
  "TYPED_WRONG",
  "COUNTED_AGAIN",
  "OTHER",
] as const;
/** Why a lot is corrected. */
export const LOT_REASONS = [
  "TYPED_WRONG",
  "SUPPLIER_CHANGED",
  "PRICE_LATER",
  "OTHER",
] as const;

/** Reasons the system gives itself. */
export const OWN_REASONS = {
  /** Goods above what was ordered are kept apart. */
  extra: "MORE_THAN_ORDERED",
  lostOnTheWay: "LOST_ON_THE_WAY",
  missing: "MISSING_AT_COUNT",
  opening: "OPENING_STOCK",
  belowMinimum: "BELOW_MINIMUM",
} as const;
