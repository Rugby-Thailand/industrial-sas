/**
 * What somebody does with the days of an item on the page of the deliveries.
 * It changes the same typed order as the Check tab. Nothing here fills in a day
 * that nobody asked for. Amounts are in thousandths, as `amountOf` gives them.
 */
import { addDays, isoWeekday } from "../../../../convex/model/hr/calendar";
import type { Decimal } from "../../../../convex/model/procurement/money";
import { monthlyDays } from "../../../../convex/model/sales/deliveries";
import {
  amountOf,
  ORDER_LIMITS as LIMITS,
  quantityOf,
} from "../../../../convex/model/sales/orders";
import {
  newDay,
  restOf,
  type DayDraft,
  type LineDraft,
  type OrderDraft,
} from "./orderDraft";

export const hasDay = (line: LineDraft) =>
  line.days.some(({ wantedOn }) => wantedOn !== "");

/** What one delivery has, or 0 while nobody typed it. */
export function amountOnDay(line: LineDraft, { quantity }: DayDraft): number {
  if (quantity === null) return 0;
  return quantity === "REST" ? Math.max(0, restOf(line)) : amountOf(quantity);
}
const total = (line: LineDraft) =>
  line.quantity ? amountOf(line.quantity) : 0;
const dated = (line: LineDraft) =>
  line.days
    .filter(({ wantedOn }) => wantedOn !== "")
    .reduce((sum, day) => sum + amountOnDay(line, day), 0);

/** What has no day: the customer says later. Below 0 is too many. */
export const waitsOf = (line: LineDraft) =>
  restOf(line) < 0 ? restOf(line) : total(line) - dated(line);

const stockOnDay = (line: LineDraft, day: DayDraft) =>
  day.fromStock ? Math.min(amountOf(day.fromStock), amountOnDay(line, day)) : 0;

/** What is made, and what comes from stock, when it is confirmed as typed. */
export function madeOf(line: LineDraft) {
  const stock = line.days.reduce((sum, day) => sum + stockOnDay(line, day), 0);
  const stockWaiting = line.days
    .filter(({ wantedOn }) => wantedOn === "")
    .reduce((sum, day) => sum + stockOnDay(line, day), 0);
  const waits = Math.max(0, waitsOf(line));
  const later = line.whenNeeded ? Math.max(0, waits - stockWaiting) : 0;
  return { make: Math.max(0, total(line) - stock - later), stock, later };
}

/** So much of a product is taken from stock by the other deliveries. */
export const stockElsewhere = (
  draft: OrderDraft,
  productOf: (line: LineDraft) => string | undefined,
  product: string,
  exceptDay: string,
) =>
  draft.lines
    .filter((line) => productOf(line) === product)
    .flatMap((line) =>
      line.days
        .filter(({ id }) => id !== exceptDay)
        .map((day) => stockOnDay(line, day)),
    )
    .reduce((sum, one) => sum + one, 0);

export const deliveriesIn = (draft: OrderDraft) =>
  draft.lines.reduce((sum, { days }) => sum + days.length, 0);

/** No day at all: one entry that has all of it. */
export function toLater(line: LineDraft): LineDraft {
  const stock = line.days.reduce((sum, day) => sum + stockOnDay(line, day), 0);
  return {
    ...line,
    days: [
      {
        ...newDay("REST"),
        ...(stock > 0 ? { fromStock: quantityOf(stock) } : {}),
      },
    ],
  };
}

/**
 * One more delivery, without a day. It takes what waits; when nothing waits,
 * how many it has is typed, and the delivery with the rest gets smaller.
 */
export const addDelivery = (line: LineDraft): LineDraft => ({
  ...line,
  days: [
    ...line.days,
    newDay(
      line.days.some(({ quantity }) => quantity === "REST") ? null : "REST",
    ),
  ],
});

export function removeDelivery(line: LineDraft, id: string): LineDraft {
  const days = line.days.filter((day) => day.id !== id);
  return days.length > 0 ? { ...line, days } : toLater(line);
}

/** The delivery that repeats: the first with a day and a number. */
export function monthlyStart(line: LineDraft) {
  const first = line.days
    .filter((day) => day.wantedOn !== "" && amountOnDay(line, day) > 0)
    .sort((a, b) => a.wantedOn.localeCompare(b.wantedOn))[0];
  return first && waitsOf(line) > 0
    ? { day: first, amount: amountOnDay(line, first) }
    : null;
}

/**
 * The same number on the same day of each next month, until nothing waits or
 * the order has as many deliveries as it can have.
 */
export function everyMonth(line: LineDraft, room: number): LineDraft {
  const start = monthlyStart(line);
  if (!start) return line;
  // Rows that say nothing yet are filled in by this.
  const kept = line.days.filter(
    (day) => day.wantedOn !== "" || day.fromStock !== undefined,
  );
  const had = kept.filter(({ wantedOn }) => wantedOn !== "").length;
  let waits = waitsOf(line);
  const times = Math.min(
    Math.ceil(waits / start.amount),
    Math.max(0, room),
    LIMITS.deliveries,
  );
  const more = monthlyDays(start.day.wantedOn, had + times)
    .slice(had)
    .map((wantedOn) => {
      const amount = Math.min(start.amount, waits);
      waits -= amount;
      return {
        ...newDay(quantityOf(amount)),
        wantedOn,
        place: start.day.place,
        ...(start.day.siteId ? { siteId: start.day.siteId } : {}),
      };
    });
  return { ...line, days: [...kept, ...more] };
}

export const withStock = (
  line: LineDraft,
  id: string,
  fromStock: Decimal | null,
): LineDraft => ({
  ...line,
  days: line.days.map((day) => {
    if (day.id !== id) return day;
    const { fromStock: _, ...rest } = day;
    return fromStock ? { ...rest, fromStock } : rest;
  }),
});

/** So many days until boxes can go: they are here, or still to be made. */
const LEAD_DAYS = { ready: 2, toMake: 14 } as const;
/** The first day offered for what is sent. Nothing goes on a Sunday. */
export function firstDayToSend(today: string, ready: boolean): string {
  const day = addDays(today, ready ? LEAD_DAYS.ready : LEAD_DAYS.toMake);
  return isoWeekday(day) === 7 ? addDays(day, 1) : day;
}
