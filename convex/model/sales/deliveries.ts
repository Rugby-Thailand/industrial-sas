/**
 * The deliveries of a customer's order: days that repeat, what waits until the
 * customer needs it, and how far each delivery is. Pure. Amounts are in
 * thousandths, as `amountOf` in `orders.ts` gives them.
 */
import type { IsoDate } from "../hr/calendar";
import { ORDER_LIMITS } from "./orders";

export const DELIVERY_LIMITS = {
  /** Deliveries that were asked for later, in one order, also taken back. */
  sends: 120,
  /** Days before the order comes back to Customer contact. */
  remindDays: 365,
  /** So far ahead a day may be; the pallet jobs take no later one. */
  daysAhead: 731,
} as const;
/** Until the organization says otherwise. */
export const REMIND_DAYS = 30;

/* ---------- days ---------- */

const DAY_MS = 86_400_000;
/**
 * The same day of each month, `times` times from `from` on. A month without
 * that day gives its last one, and the next month has the day again. Weekends
 * stay as they are, and nothing is known of holidays.
 */
export function monthlyDays(from: IsoDate, times: number): IsoDate[] {
  const [year, month, day] = from.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const most = Math.min(Math.trunc(times), ORDER_LIMITS.deliveries);
  return Array.from({ length: Math.max(0, most) }, (_, index) => {
    const lastDay = new Date(Date.UTC(year, month + index, 0));
    return new Date(
      Date.UTC(
        lastDay.getUTCFullYear(),
        lastDay.getUTCMonth(),
        Math.min(day, lastDay.getUTCDate()),
      ),
    )
      .toISOString()
      .slice(0, 10);
  });
}
/** So many days after an instant. */
export const daysAfter = (at: number, days: number) => at + days * DAY_MS;

/* ---------- when they pay ---------- */

export const PAYS = [
  /** At each delivery. */
  "EACH",
  /** All of it when they order. */
  "ORDER",
] as const;
export type Pays = (typeof PAYS)[number];

/**
 * In how many parts an order goes: each day is one, and what waits until they
 * need it is one more. Only then there is a choice when they pay.
 */
export function partsOf(
  lines: readonly {
    readonly kind: "PRODUCT" | "TEXT";
    readonly amount: number;
    readonly deliveries: readonly {
      readonly amount: number;
      readonly on?: string | undefined;
    }[];
  }[],
): number {
  const days = new Set<string>();
  let waits = false;
  // A text line, such as the transport, is not a part that goes by itself.
  for (const { amount, deliveries } of lines.filter(
    ({ kind }) => kind === "PRODUCT",
  )) {
    const dated = deliveries.filter(({ on }) => on !== undefined);
    for (const { on } of dated) days.add(on!);
    waits ||= dated.reduce((sum, one) => sum + one.amount, 0) < amount;
  }
  return days.size + Number(waits);
}

/* ---------- how far a delivery is ---------- */

export const DELIVERY_STATES = [
  /** The customer has not said when they need it. */
  "NO_DAY",
  /** The Planner was asked if the day is possible. */
  "ASKED",
  /** Nothing of it is packed. */
  "WAITING",
  /** Some of it is packed; `packed` says how many. */
  "PACKED",
  /** All of it is packed and still here, or some of it left. */
  "HERE",
  "LEFT",
  /** Somebody said that the customer got all of it. */
  "ARRIVED",
] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];

/** Pieces on their way to the customer, each counted once. */
export interface Progress {
  /** Packed or in stock for it, and here. */
  readonly here: number;
  /** Went on a truck, and arrived as far as anybody said. */
  readonly left: number;
  /** Of those that left: somebody said that they arrived. */
  readonly arrived: number;
  /** Of those that left: the customer sent them back. They still count as sent. */
  readonly returned: number;
}
export const NOTHING: Progress = { here: 0, left: 0, arrived: 0, returned: 0 };
export const together = (all: readonly Progress[]): Progress =>
  all.reduce(
    (sum, one) => ({
      here: sum.here + one.here,
      left: sum.left + one.left,
      arrived: sum.arrived + one.arrived,
      returned: sum.returned + one.returned,
    }),
    NOTHING,
  );

export function stateOf(
  amount: number,
  { here, left, arrived }: Omit<Progress, "returned">,
): DeliveryState {
  if (arrived >= amount) return "ARRIVED";
  if (left >= amount) return "LEFT";
  if (here + left >= amount) return "HERE";
  return here + left > 0 ? "PACKED" : "WAITING";
}

/**
 * Deliveries of an item on one day share a job. What left is of the first of
 * them, then of the next, so no piece counts twice.
 */
export function shareOut(
  pool: Progress,
  amounts: readonly number[],
): Progress[] {
  let { here, left, arrived, returned } = pool;
  return amounts.map((amount) => {
    const went = Math.min(amount, left);
    const got = Math.min(went, arrived);
    const back = Math.min(went, returned);
    const stands = Math.min(amount - went, here);
    left -= went;
    arrived -= got;
    returned -= back;
    here -= stands;
    return { here: stands, left: went, arrived: got, returned: back };
  });
}

/* ---------- taking some of what waits ---------- */

/** A job that keeps what waits for the customer. */
export interface KeptJob<J extends string = string> {
  readonly jobId: J;
  /** What it still has to deliver, packed or not. */
  readonly rest: number;
  /** Packed, here, and nothing holds it back. */
  readonly ready: number;
}
export interface Taking<J extends string = string> {
  /** These go as a whole. */
  readonly whole: readonly J[];
  /** One gives a part and keeps the rest. */
  readonly split?: { readonly jobId: J; readonly amount: number };
  /** No job has these: they are not made, and nobody was to make them. */
  readonly make: number;
}
/** Which jobs give `amount`: what is ready first, and as few as it takes. */
export function takeFrom<J extends string>(
  jobs: readonly KeptJob<J>[],
  amount: number,
): Taking<J> {
  const whole: J[] = [];
  let need = amount;
  const order = jobs
    .filter(({ rest }) => rest > 0)
    .sort((a, b) => b.ready - a.ready || a.rest - b.rest);
  for (const { jobId, rest } of order) {
    if (need <= 0) break;
    if (rest > need) return { whole, split: { jobId, amount: need }, make: 0 };
    whole.push(jobId);
    need -= rest;
  }
  return { whole, make: need };
}
