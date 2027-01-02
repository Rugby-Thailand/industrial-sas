/**
 * Trucks on the road: what is late, and what the customer has to answer. Only
 * the screen knows the time, so it sorts what the server gives it.
 */
import { businessClock, businessDayStart } from "../finishedGoods/dailyHistory";
import { isIsoDate } from "../hr/calendar";

/** In the order of the page. */
export const ROAD_PARTS = [
  "late",
  "today",
  "later",
  "open",
  "delivered",
] as const;
/** `open`: nobody said when it should be there. */
export type RoadPart = (typeof ROAD_PARTS)[number];

export interface OnTheRoad {
  readonly expectedAt: number | null;
  readonly deliveredAt: number | null;
}

/** What the clock of the business says now, to the minute. */
type Clock = Pick<ReturnType<typeof businessClock>, "today" | "time">;

/** The minute has come, as the business's own clock reads it. */
export function isPast(at: number, now: Clock, timezone: string): boolean {
  const { today, time } = businessClock(timezone, at);
  return `${today} ${time}` <= `${now.today} ${now.time}`;
}

/** Late: its time has come, and nobody said that it was delivered. */
export function roadPart(
  { expectedAt, deliveredAt }: OnTheRoad,
  now: Clock,
  timezone: string,
): RoadPart {
  if (deliveredAt !== null) return "delivered";
  if (expectedAt === null) return "open";
  if (isPast(expectedAt, now, timezone)) return "late";
  return businessClock(timezone, expectedAt).today === now.today
    ? "today"
    : "later";
}

/** What waits longest comes first, and of those ahead the next one. */
const waitsSince = (row: OnTheRoad & { readonly leftAt: number }) =>
  row.deliveredAt ?? row.expectedAt ?? row.leftAt;

/** The rows of each part that has any, in the order of the page. */
export function byPart<Row extends OnTheRoad & { readonly leftAt: number }>(
  rows: readonly Row[],
  now: Clock,
  timezone: string,
) {
  const parts = new Map<RoadPart, Row[]>();
  for (const row of [...rows].sort((a, b) => waitsSince(a) - waitsSince(b))) {
    const part = roadPart(row, now, timezone);
    parts.set(part, [...(parts.get(part) ?? []), row]);
  }
  return ROAD_PARTS.flatMap((part) => {
    const own = parts.get(part);
    return own ? [{ part, rows: own }] : [];
  });
}

/** The instant of a day and a time of the business. Null: it is not one. */
export function instantOf(
  timezone: string | undefined,
  day: string,
  time: string,
): number | null {
  const [, hours, minutes] = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time) ?? [];
  if (!isIsoDate(day) || hours === undefined) return null;
  return (
    businessDayStart(timezone, day) +
    (Number(hours) * 60 + Number(minutes)) * 60 * 1000
  );
}

/** The latest time somebody may give: a year after the truck left. */
export const EXPECTED_WITHIN_MS = 366 * 24 * 60 * 60 * 1000;

/**
 * A sending that can be confirmed, but need not be, is only in the list for
 * these days: after its time, or after it was delivered.
 */
export const FOLLOWED_DAYS = 14;
/** And this long after it left, when nobody gave it a time. */
export const OFFERED_DAYS = 3;
