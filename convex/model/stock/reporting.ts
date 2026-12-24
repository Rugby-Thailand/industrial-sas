/**
 * What the reports say, worked out from the numbers per day and from the
 * pallets that are here now. Amounts are pieces and baht; days are ISO days.
 */
import { addDays, dayNumber, type IsoDate } from "../hr/calendar";
import type { BoardPlace, PlaceSettings } from "./board";
import { roomIn } from "./fit";

/** One product, day, kind and reason of `stockDailyFlow`. */
export interface DayRow {
  readonly day: IsoDate;
  readonly productId: string;
  readonly kind: string;
  readonly reason: string;
  readonly pieces: number;
  readonly value: number;
}
export interface Sum {
  readonly pieces: number;
  readonly value: number;
}

const round = (value: number, digits: number) =>
  Math.round(value * 10 ** digits) / 10 ** digits + 0;
export const roundPieces = (pieces: number) => round(pieces, 3);
export const roundMoney = (value: number) => round(value, 2);

/** Sums by key, the largest first. */
function sumsBy<T extends Sum>(rows: readonly T[], keyOf: (row: T) => string) {
  const sums = new Map<string, Sum>();
  for (const row of rows) {
    const { pieces, value } = sums.get(keyOf(row)) ?? { pieces: 0, value: 0 };
    sums.set(keyOf(row), {
      pieces: roundPieces(pieces + Math.abs(row.pieces)),
      value: roundMoney(value + Math.abs(row.value)),
    });
  }
  return [...sums]
    .map(([key, sum]) => ({ key, ...sum }))
    .sort((a, b) => b.pieces - a.pieces);
}
const total = (rows: readonly Sum[]): Sum => ({
  pieces: roundPieces(rows.reduce((sum, r) => sum + Math.abs(r.pieces), 0)),
  value: roundMoney(rows.reduce((sum, r) => sum + Math.abs(r.value), 0)),
});

/* Losses */

const LOSS_MONTHS = 6;
/** The six months a loss report covers, this one last. */
export function lossMonths(today: IsoDate): readonly string[] {
  const month = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1;
  return Array.from({ length: LOSS_MONTHS }, (_, i) => {
    const at = month - LOSS_MONTHS + 1 + i;
    return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}`;
  });
}

/** Written off, lost on the way, or not found at a count. */
const isLoss = ({ kind, pieces }: DayRow) =>
  pieces < 0 && (kind === "WRITTEN_OFF" || kind === "COUNTED");
/** Why goods were lost when nobody gave a reason. */
const lossReason = ({ kind, reason }: DayRow) =>
  reason || (kind === "COUNTED" ? "MISSING_AT_COUNT" : "NOT_KNOWN");

/**
 * What was lost since the first of the months. Goods that turned up again are
 * told apart: they were lost all the same.
 */
export function lossesOf(rows: readonly DayRow[], today: IsoDate) {
  const months = lossMonths(today);
  const since = `${months[0]}-01`;
  const recent = rows.filter(({ day }) => day >= since && day <= today);
  const lost = recent.filter(isLoss);
  const byMonth = new Map(
    sumsBy(lost, ({ day }) => day.slice(0, 7)).map((sum) => [sum.key, sum]),
  );
  return {
    since,
    lost: total(lost),
    foundAgain: total(
      recent.filter(({ kind, pieces }) => kind === "FOUND" && pieces > 0),
    ),
    months: months.map((month) => ({
      month,
      pieces: byMonth.get(month)?.pieces ?? 0,
      value: byMonth.get(month)?.value ?? 0,
    })),
    reasons: sumsBy(lost, lossReason),
    products: sumsBy(lost, ({ productId }) => productId),
  };
}

/* In and out */

export const FLOW_WEEKS = 12;
const CAME_IN = new Set(["RECEIVED", "CUSTOMER_RETURN", "CAME_FROM_BUILDING"]);
const WENT_OUT = new Set(["SHIPPED", "USED", "SENT_TO_BUILDING"]);
/** Use is worked out from what left in the last eight weeks. */
const USE_DAYS = 56;

/** The first day the flow report reads. */
export const flowSince = (today: IsoDate) => addDays(today, 1 - FLOW_WEEKS * 7);

/** Pieces that came in and went out per week; the last week ends today. */
export function weeksOf(rows: readonly DayRow[], today: IsoDate) {
  const now = dayNumber(today)!;
  const weeks = Array.from({ length: FLOW_WEEKS }, (_, i) => ({
    from: addDays(today, 1 - (FLOW_WEEKS - i) * 7),
    in: 0,
    out: 0,
  }));
  for (const { day, kind, pieces } of rows) {
    const ago = Math.floor((now - dayNumber(day)!) / 7);
    const week = weeks[FLOW_WEEKS - 1 - ago];
    if (!week || ago < 0) continue;
    if (pieces > 0 && CAME_IN.has(kind))
      week.in = roundPieces(week.in + pieces);
    if (pieces < 0 && WENT_OUT.has(kind))
      week.out = roundPieces(week.out - pieces);
  }
  return weeks;
}

/** Pieces a day that leave, by product. */
export function dailyUse(rows: readonly DayRow[], today: IsoDate) {
  const since = addDays(today, 1 - USE_DAYS);
  const used = rows.filter(
    ({ day, kind, pieces }) =>
      day >= since && day <= today && pieces < 0 && WENT_OUT.has(kind),
  );
  return new Map(
    sumsBy(used, ({ productId }) => productId).map(({ key, pieces }) => [
      key,
      pieces / USE_DAYS,
    ]),
  );
}

/** Whole days the stock lasts. Null: hardly anything left in eight weeks. */
export const lastsDays = (pieces: number, perDay: number) =>
  perDay < 0.5 ? null : Math.floor(pieces / perDay);

/** How long every product here lasts, what runs out first on top. */
export function lastingOf(
  here: ReadonlyMap<string, number>,
  use: ReadonlyMap<string, number>,
) {
  return [...here]
    .map(([productId, pieces]) => {
      const perDay = use.get(productId) ?? 0;
      return {
        productId,
        pieces: roundPieces(pieces),
        perDay: roundPieces(perDay),
        days: lastsDays(pieces, perDay),
      };
    })
    .sort((a, b) =>
      a.days === b.days
        ? b.pieces - a.pieces
        : (a.days ?? Infinity) - (b.days ?? Infinity),
    );
}

/* What is here */

interface Here {
  readonly productId: string;
  readonly lot: string;
  readonly pieces: number;
  /** Day it came into stock. */
  readonly since: IsoDate;
  readonly expires?: string | undefined;
}

/** Pieces here by product. */
export function piecesHere(
  pallets: readonly Pick<Here, "productId" | "pieces">[],
) {
  const here = new Map<string, number>();
  for (const { productId, pieces } of pallets)
    here.set(productId, roundPieces((here.get(productId) ?? 0) + pieces));
  return here;
}

/** Stock at the cost of its lots. A lot without a cost adds nothing. */
export function valueOf(
  pallets: readonly Here[],
  costOf: (lot: string) => number | undefined,
  today: IsoDate,
  oldDays: number,
) {
  const now = dayNumber(today)!;
  const products = new Map<string, Sum>();
  const lots = new Map<
    string,
    Sum & { productId: string; lot: string; pallets: number; unitCost?: number }
  >();
  let old = 0;
  let expired = 0;
  for (const { productId, lot, pieces, since, expires } of pallets) {
    const unitCost = costOf(lot);
    const value = pieces * (unitCost ?? 0);
    const product = products.get(productId) ?? { pieces: 0, value: 0 };
    products.set(productId, {
      pieces: product.pieces + pieces,
      value: product.value + value,
    });
    const key = `${productId}|${lot}`;
    const known = lots.get(key) ?? { pieces: 0, value: 0, pallets: 0 };
    lots.set(key, {
      productId,
      lot,
      ...(unitCost === undefined ? {} : { unitCost }),
      pallets: known.pallets + 1,
      pieces: known.pieces + pieces,
      value: known.value + value,
    });
    if (now - dayNumber(since)! >= oldDays) old += value;
    if (expires !== undefined && expires < today) expired += value;
  }
  const rounded = <T extends Sum>(sum: T): T => ({
    ...sum,
    pieces: roundPieces(sum.pieces),
    value: roundMoney(sum.value),
  });
  const worth = [...products.values()].reduce((sum, p) => sum + p.value, 0);
  return {
    value: roundMoney(worth),
    old: roundMoney(old),
    expired: roundMoney(expired),
    products: [...products]
      .map(([productId, sum]) => ({
        productId,
        ...rounded(sum),
        /** Part of the value, 0 to 1. */
        share: worth ? sum.value / worth : 0,
      }))
      .sort((a, b) => b.value - a.value || b.pieces - a.pieces),
    lots: [...lots.values()].map(rounded).sort((a, b) => b.value - a.value),
  };
}

/** Pallets by days in stock; `edges` are the last days of all but one group. */
export function agesOf(
  pallets: readonly Pick<Here, "productId" | "pieces" | "since">[],
  today: IsoDate,
  oldDays: number,
  edges: readonly number[],
) {
  const now = dayNumber(today)!;
  const aged = pallets.map((pallet) => ({
    ...pallet,
    days: Math.max(0, now - dayNumber(pallet.since)!),
  }));
  const old = aged.filter(({ days }) => days >= oldDays);
  const products = new Map<
    string,
    { pallets: number; pieces: number; oldest: number }
  >();
  for (const { productId, pieces, days } of old) {
    const sum = products.get(productId) ?? { pallets: 0, pieces: 0, oldest: 0 };
    products.set(productId, {
      pallets: sum.pallets + 1,
      pieces: roundPieces(sum.pieces + pieces),
      oldest: Math.max(sum.oldest, days),
    });
  }
  return {
    groups: [...edges, null].map((maxDays, i) => {
      const minDays = i ? edges[i - 1]! + 1 : 0;
      const group = aged.filter(
        ({ days }) => days >= minDays && (maxDays === null || days <= maxDays),
      );
      return {
        minDays,
        maxDays,
        pallets: group.length,
        pieces: roundPieces(group.reduce((sum, p) => sum + p.pieces, 0)),
      };
    }),
    /** Pallets that are "old" by the warehouse's settings. */
    old: old.length,
    products: [...products]
      .map(([productId, sum]) => ({ productId, ...sum }))
      .sort((a, b) => b.oldest - a.oldest),
  };
}

/* Set-up check */

/** Products whose usual pallet fits on no place, whatever it stands on now. */
export function withoutPlace<
  P extends { readonly size?: readonly [number, number, number] | undefined },
>(
  products: readonly P[],
  places: readonly { place: BoardPlace; settings: PlaceSettings }[],
): P[] {
  // Most places are alike, and only their size matters here.
  const kinds = new Map(
    places.map(({ place, settings }) => {
      const { w, d, h, rack, use, load } = place;
      const { pw, pd, ph, high } = settings;
      return [
        JSON.stringify([w, d, h, rack, use, load, pw, pd, ph, high]),
        { place, settings: { pw, pd, ph, high } },
      ];
    }),
  );
  return products.filter(({ size }) => {
    if (!size) return false;
    const [w, d, h] = size;
    const pallet = { id: "", code: "", productId: "", w, d, h };
    return ![...kinds.values()].some(
      (kind) => !roomIn({ ...kind, seats: [] }, [pallet], () => "").refusal,
    );
  });
}

/* Morning summary */

interface AskedLine {
  readonly productId: string;
  readonly unit: "PALLETS" | "PIECES";
  readonly quantity: number;
}
/** Is something of this shipment still not booked? */
export const isShort = (
  lines: readonly AskedLine[],
  booked: readonly {
    readonly productId: string;
    readonly pieces: number;
    /** Picked by a person, so it does not count for a line. */
    readonly byHand: boolean;
  }[],
) =>
  lines.some(({ productId, unit, quantity }) => {
    const own = booked.filter((b) => b.productId === productId && !b.byHand);
    return unit === "PALLETS"
      ? own.length < quantity
      : own.reduce((sum, b) => sum + b.pieces, 0) < quantity;
  });

export interface MorningFacts {
  readonly today: IsoDate;
  readonly expirySoonDays: number;
  readonly shipments: readonly {
    readonly leavesOn: IsoDate;
    readonly short: boolean;
  }[];
  readonly deliveries: readonly {
    readonly expectedOn: IsoDate;
    readonly from: string;
  }[];
  readonly transfers: number;
  readonly waiting: number;
  /** Lots that are here and have a best-before day. */
  readonly lots: readonly {
    readonly code: string;
    readonly expires: IsoDate;
  }[];
  /** Names of the products below their minimum. */
  readonly low: readonly string[];
  readonly toApprove: number;
}
export interface MorningLine {
  /** `summary.<key>` of the message file. */
  readonly key: string;
  readonly values: Readonly<Record<string, string | number>>;
}

const LOTS_NAMED = 2;
const NAMES = ", ";

/** What the morning summary says. Without a line nothing is sent. */
export function morningOf(facts: MorningFacts): MorningLine[] {
  const { today, expirySoonDays } = facts;
  const toLoad = facts.shipments.filter(({ leavesOn }) => leavesOn <= today);
  const due = facts.deliveries.filter(({ expectedOn }) => expectedOn <= today);
  const lots = [...facts.lots].sort((a, b) => (a.expires < b.expires ? -1 : 1));
  const expired = lots.filter(({ expires }) => expires < today);
  const until = addDays(today, expirySoonDays);
  const expiring = lots.filter(
    ({ expires }) => expires >= today && expires <= until,
  );
  const line = (
    key: string,
    count: number,
    values: MorningLine["values"] = {},
  ): MorningLine[] => (count ? [{ key, values: { count, ...values } }] : []);
  return [
    ...line("toLoad", toLoad.length, {
      late: toLoad.filter(({ leavesOn }) => leavesOn < today).length,
    }),
    ...line("short", facts.shipments.filter(({ short }) => short).length),
    ...line("deliveries", due.length, {
      from: [...new Set(due.map(({ from }) => from))].join(NAMES),
    }),
    ...line("transfers", facts.transfers),
    ...line("waiting", facts.waiting),
    ...line("expired", expired.length, {
      lots: expired
        .slice(0, LOTS_NAMED)
        .map(({ code }) => code)
        .join(NAMES),
    }),
    ...line("expiring", expiring.length, { days: expirySoonDays }),
    ...line("low", facts.low.length, { products: facts.low.join(NAMES) }),
    ...line("toApprove", facts.toApprove),
  ];
}
