/**
 * Pure formatting, profit, and closing calculations shared across order screens.
 */
import type { Decimal } from "../../../../convex/model/procurement/money";
import {
  costOfQuantity,
  pricedLine,
  quotationMoney,
  shareBps,
  type QuantityCost,
} from "../../../../convex/model/sales/money";
import {
  amountOf,
  quantityOf,
  sum,
} from "../../../../convex/model/sales/orders";
import { linesUnder } from "../../../../convex/model/sales/orderSums";
import { quantityText } from "../numbers";
import type { SendWay } from "../salesApi";
import type { OrderDetail, RestLine } from "./orderApi";

/** Whole or fractional pieces formatted for display, e.g. "4,000". */
export const piecesText = (pieces: number) => pieces.toLocaleString("en-US");

/** An amount in thousandths formatted as pieces, e.g. "4,000" or "2.5". */
export const amountText = (amount: number) => quantityText(quantityOf(amount));

/** Their PO number. Most of them write the letters themselves. */
export const poText = (number: string) =>
  /^p\.?\s?o/iu.test(number) ? number : `PO ${number}`;

/** Total amount (in thousandths) of undated deliveries plus any `later` rest. */
export const undatedAmount = (
  deliveries: readonly { readonly quantity: Decimal }[],
  later: Decimal | undefined,
) =>
  sum(deliveries.map(({ quantity }) => amountOf(quantity))) +
  (later ? amountOf(later) : 0);

/** The way an order came in when it can go back the same way, else paper. */
export const defaultSendWay = (cameBy: OrderDetail["cameBy"]): SendWay =>
  cameBy === "LINE" || cameBy === "EMAIL" ? cameBy : "PRINT";

export interface LineProfit {
  readonly profitSatang: number;
  readonly bps: number;
  readonly bad: boolean;
}

/** Profit and margin of one item at `eachSatang`; `null` without a cost or price. */
export function lineProfit(
  quantity: Decimal,
  eachSatang: number,
  cost: QuantityCost | undefined,
  limitBps: number,
): LineProfit | null {
  const sums = quotationMoney([pricedLine(quantity, { eachSatang }, cost)], {
    limitBps,
  });
  if (!sums || sums.profit.linesWithoutCost > 0) return null;
  const { profitSatang, marginBps, under } = sums.profit;
  return marginBps === null
    ? null
    : { profitSatang, bps: marginBps, bad: under };
}

export interface LowPriceRow {
  readonly index: number;
  readonly costSatang: number;
  readonly bps: number | null;
}

/** Which items pull the order under the low-price limit, and why. */
export function lowPriceBreakdown({
  lines,
  offer,
  profit,
  costs,
}: Pick<OrderDetail, "lines" | "offer" | "profit" | "costs">) {
  const ofLine = lines.map((line) => {
    const cost = costs?.find((one) => one.line === line.no);
    return cost ? costOfQuantity(line.quantity, cost) : null;
  });
  const priced = lines.map((line) =>
    offer?.lines.find((one) => one.line === line.no),
  );
  const money = offer?.money;
  // Only the question counts the discount for paying early, not the profit.
  const earlyBps = offer?.terms.earlyBps ?? 0;
  const under =
    money && profit
      ? linesUnder(
          {
            subtotalSatang: money.subtotalSatang,
            netSatang: money.netSatang,
            // Only what an item comes to is looked at.
            lines: priced.map((one) => ({
              goodsSatang: 0,
              offSatang: 0,
              netSatang: one?.netSatang ?? 0,
            })),
          },
          ofLine,
          profit.limitBps,
          earlyBps,
        )
      : [];
  // The discount on the whole is taken from every item alike.
  const part =
    money && money.subtotalSatang > 0
      ? money.netSatang / money.subtotalSatang
      : 1;
  const rows: LowPriceRow[] = under.map((index) => {
    const costSatang = ofLine[index] ?? 0;
    const pays = (priced[index]?.netSatang ?? 0) * part;
    return {
      index,
      costSatang,
      bps: shareBps(Math.round(pays - costSatang), Math.round(pays)),
    };
  });
  // A profit that reads as enough is low once the early discount is off.
  const looksEnough = (bps: number | null) =>
    bps !== null && profit !== undefined && bps >= profit.limitBps;
  const byEarly =
    earlyBps > 0 &&
    (looksEnough(profit?.marginBps ?? null) ||
      rows.some(({ bps }) => looksEnough(bps)));
  return { priced, rows, part, byEarly, looksEnough };
}

export type CloseMade = "KEEP" | "FREE";
/** What was chosen for the boxes of an item, and how many there were then. */
export type MadeChoices = Readonly<
  Record<number, { readonly what: CloseMade; readonly here: number }>
>;

/** Pieces of an item that will not come any more. */
export const restOff = ({ toMake, here }: RestLine, made: CloseMade) =>
  toMake + (made === "FREE" ? here : 0);

/** Something can be said about it: pieces to make, or boxes that are here. */
export const canCloseRest = ({ toMake, here, noJob }: RestLine) =>
  !noJob && toMake + here > 0;

/** What closing the chosen rows sends to the server, and whether the order ends. */
export function closeRestPlan(
  rows: readonly RestLine[] | null,
  left: ReadonlySet<number>,
  made: MadeChoices,
) {
  // An order with only items without a job is closed as a whole.
  const allNoJob = rows !== null && rows.every(({ noJob }) => noJob);
  const madeOf = (line: number): CloseMade => made[line]?.what ?? "KEEP";
  const chosen = (rows ?? []).filter((row) =>
    allNoJob ? true : canCloseRest(row) && !left.has(row.line),
  );
  const takesOff =
    allNoJob || chosen.some((row) => restOff(row, madeOf(row.line)) > 0);
  // With nothing left out it is about the whole order. Then the items with
  // nothing to close are named too, as they alone do not keep it open.
  const named = (rows ?? []).some(
    (row) => canCloseRest(row) && left.has(row.line),
  )
    ? chosen
    : (rows ?? []);
  // The server refuses a choice that was made for another number of boxes.
  const lines = named.map(({ line, here }) =>
    here === 0
      ? { line, here }
      : { line, here: made[line]?.here ?? here, made: madeOf(line) },
  );
  const closes = chosen.length > 0 && takesOff;
  // Nothing was sent and nothing stays: no order is left to have a total.
  const ends =
    chosen.length === (rows?.length ?? 0) &&
    chosen.every(
      ({ line, here, sent }) =>
        sent === 0 && (here === 0 || madeOf(line) === "FREE"),
    );
  return { allNoJob, madeOf, named, lines, closes, ends };
}
