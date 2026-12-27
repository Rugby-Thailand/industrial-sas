/**
 * Daily warehouse history: the rules behind `finishedGoodsDailyStats` and
 * `storageZoneDailyOccupancy` (maintained by `convex/lib/dailyHistory.ts`).
 * Every date here is a business date in the organisation's timezone, never a
 * UTC date.
 */
import {
  addDays,
  businessDateOf,
  dayNumber,
  formatLocalTime,
  fromLocal,
  isoWeekday,
  timezoneOffsetMinutes,
  toLocal,
  type IsoDate,
} from "../hr/calendar";

/** Asia/Bangkok, the default organisation timezone. */
const DEFAULT_OFFSET_MINUTES = 420;

/**
 * The organisation-local date of an instant. A timezone the calendar does not
 * support (daylight saving) falls back to the Bangkok default.
 */
export function businessDate(timezone: string | undefined, ms: number) {
  return businessDateOf(ms, offsetOf(timezone));
}

/** The organisation-local date, ISO weekday (Monday 1) and `HH:MM` of an instant. */
export function businessClock(timezone: string | undefined, ms: number) {
  const { date, minute } = toLocal(ms, offsetOf(timezone));
  return {
    today: date,
    weekday: isoWeekday(date),
    time: formatLocalTime(minute),
  };
}

/** The first instant of an organisation-local date. */
export function businessDayStart(timezone: string | undefined, date: IsoDate) {
  return fromLocal(date, 0, offsetOf(timezone));
}

function offsetOf(timezone: string | undefined) {
  const offset = timezoneOffsetMinutes(timezone ?? "");
  return offset.ok ? offset.value : DEFAULT_OFFSET_MINUTES;
}

export const DAILY_STAT_FIELDS = [
  "jobsIn",
  "jobsShipped",
  "shippedOnTime",
  "shippedLate",
  "daysLateSum",
  "daysInStockSum",
  "palletsIn",
  "palletsOut",
] as const;
export type DailyStatField = (typeof DAILY_STAT_FIELDS)[number];
export type DailyCounts = Record<DailyStatField, number>;

export const zeroCounts = (): DailyCounts => ({
  jobsIn: 0,
  jobsShipped: 0,
  shippedOnTime: 0,
  shippedLate: 0,
  daysLateSum: 0,
  daysInStockSum: 0,
  palletsIn: 0,
  palletsOut: 0,
});

/**
 * End-of-day stock on a stats row, written by the midnight sweep: jobs in
 * stock, and those in stock at least the warehouse's old-stock limit as set
 * that night. Summed over a period they are job-days, so their ratio is the
 * period's old-stock share. Absent on days the sweep did not record.
 */
export const STOCK_FIELDS = ["stockJobs", "oldStockJobs"] as const;
export type StockField = (typeof STOCK_FIELDS)[number];
export type StockCounts = Record<StockField, number>;

/** Jobs here since before this instant are old stock on `date` (`days` or more). */
export const oldStockBefore = (
  timezone: string | undefined,
  date: IsoDate,
  days: number,
) => businessDayStart(timezone, addDays(date, 1 - days));

/**
 * Add jobs in stock to a running tally per customer; the key `""` is the
 * all-customers total, which every job joins. A job on pallets counts from
 * when its first pallet was packed (`createdAt`).
 */
export function tallyStock(
  tally: Map<string, StockCounts>,
  jobs: readonly { customerId?: string | undefined; createdAt: number }[],
  oldBefore: number,
) {
  for (const job of jobs)
    for (const key of new Set(["", job.customerId ?? ""])) {
      const counts = tally.get(key) ?? { stockJobs: 0, oldStockJobs: 0 };
      counts.stockJobs += 1;
      if (job.createdAt < oldBefore) counts.oldStockJobs += 1;
      tally.set(key, counts);
    }
  return tally;
}

/** What one event adds to its day (and customer, when known). */
export interface DayFact {
  readonly warehouseId: string;
  readonly businessDate: IsoDate;
  readonly customerId?: string;
  readonly counts: Partial<DailyCounts>;
}

/**
 * `at` is when it happened; history counts it only from the organisation's
 * history start.
 */
export interface StatFact extends DayFact {
  readonly at: number;
}

interface JobFactsInput {
  readonly warehouseId: string;
  readonly customerId?: string;
  readonly createdAt: number;
  readonly voided?: boolean;
  readonly shippedAt?: number;
  readonly deliveryOn?: string;
}

const daysBetween = (from: IsoDate, to: IsoDate) =>
  dayNumber(to)! - dayNumber(from)!;

/**
 * One shipment: on time means shipped on or before the delivery date. Without
 * a readable date it is shipped but neither on time nor late.
 */
function shipmentCounts(
  shippedOn: IsoDate,
  daysInStock: number,
  deliveryOn: string | undefined,
): Partial<DailyCounts> {
  const counts = {
    jobsShipped: 1,
    daysInStockSum: Math.max(0, daysInStock),
  };
  if (deliveryOn === undefined || dayNumber(deliveryOn) === null) return counts;
  const late = daysBetween(deliveryOn, shippedOn);
  return late > 0
    ? { ...counts, shippedLate: 1, daysLateSum: late }
    : { ...counts, shippedOnTime: 1 };
}

/**
 * What one job scan adds to the daily stats: a job in on its scan date and,
 * once shipped, a shipment on its ship date. A voided or deleted scan adds
 * nothing, so the difference between a scan before and after a write is
 * that write's effect (delete, return to stock, a corrected date…).
 */
export function jobFacts(
  scan: JobFactsInput | null,
  timezone: string | undefined,
): StatFact[] {
  if (!scan || scan.voided) return [];
  const key = {
    warehouseId: scan.warehouseId,
    ...(scan.customerId ? { customerId: scan.customerId } : {}),
  };
  const scannedOn = businessDate(timezone, scan.createdAt);
  const facts: StatFact[] = [
    {
      ...key,
      businessDate: scannedOn,
      at: scan.createdAt,
      counts: { jobsIn: 1 },
    },
  ];
  if (scan.shippedAt === undefined) return facts;
  const shippedOn = businessDate(timezone, scan.shippedAt);
  facts.push({
    ...key,
    businessDate: shippedOn,
    at: scan.shippedAt,
    counts: shipmentCounts(
      shippedOn,
      daysBetween(scannedOn, shippedOn),
      scan.deliveryOn,
    ),
  });
  return facts;
}

/** What the daily stats need to know of a job on pallets. */
export interface PalletJobInput {
  readonly warehouseId: string;
  readonly customerId: string;
  readonly deliveryOn: string;
  readonly closedBecause?: "ALL_LEFT" | "CANCELLED" | undefined;
  readonly firstPackedAt?: number | undefined;
  readonly lastLeftAt?: number | undefined;
}

/** Trucks that were judged by one delivery date. */
export interface JudgedTrucks {
  /** The date the job had when they left. */
  readonly dueOn: string;
  /** When the last of them left. */
  readonly leftAt: number;
}

/**
 * What one job on pallets counts in the daily stats, kept as it was counted
 * (`finishedGoodsCountedJobs`). A job on pallets changes with every pallet,
 * and some were finished before anything counted them, so what a change takes
 * away is what is written here and never what the job looked like before.
 */
export interface JobCount {
  readonly warehouseId: string;
  readonly customerId: string;
  /** In on this day: its first pallet was packed. */
  readonly inOn?: IsoDate | undefined;
  /** Shipped on this day: its last pallet left and nothing more is to come. */
  readonly shippedOn?: IsoDate | undefined;
  /** How long it was here then. */
  readonly daysInStock?: number | undefined;
  /**
   * The dates its trucks were judged by, the oldest first; the last one is of
   * the last truck. Also while the job is open: it may be closed afterwards
   * without another truck.
   */
  readonly judged?: readonly JudgedTrucks[] | undefined;
}

const allLeft = (job: Pick<PalletJobInput, "closedBecause"> | null) =>
  job?.closedBecause === "ALL_LEFT";

/** Whether a change of a job can change what is written of it. */
export const countsChange = (
  before: PalletJobInput | null,
  after: PalletJobInput | null,
) =>
  before?.firstPackedAt !== after?.firstPackedAt ||
  before?.lastLeftAt !== after?.lastLeftAt ||
  allLeft(before) !== allLeft(after) ||
  (before !== null && after !== null && before.customerId !== after.customerId);

/**
 * The dates its trucks are judged by now that the last one left at `leftAt`. A
 * truck is judged once, by the date of the moment it is the last one. When a
 * later one is taken back, the one before it has its own date again.
 */
function judgedTrucks(
  was: readonly JudgedTrucks[],
  leftAt: number,
  deliveryOn: string,
): readonly JudgedTrucks[] {
  const known = was.findIndex((trucks) => trucks.leftAt >= leftAt);
  if (known >= 0)
    return [...was.slice(0, known), { dueOn: was[known]!.dueOn, leftAt }];
  const before = was.at(-1)?.dueOn === deliveryOn ? was.slice(0, -1) : was;
  return [...before, { dueOn: deliveryOn, leftAt }];
}

/**
 * What a job on pallets has to count now, or null when there is nothing to
 * write of it: a job in on the day its first pallet was packed, and one
 * shipped on the day its last pallet left. It is on time or late by the
 * delivery date it had when that truck left: a date that somebody changes
 * afterwards does not rewrite what happened, also not while the job is open
 * again. Closing a job with fewer pieces does not make it later, a cancelled
 * job never left, and one that is open again is not shipped any more.
 *
 * Only pallets that count are asked for `firstPackedAt`. So a job whose only
 * pallet is lost or written off is not in on any day: it has to be made again,
 * and comes in when it is packed again. That pallet itself stays in and out on
 * its days (`palletFacts`), because it was here.
 *
 * Several jobs on one pallet, or several pallets, are no matter here: every
 * job counts once. Like every event, only from `startedAt` on.
 */
export function palletJobCount(
  job: PalletJobInput | null,
  was: JobCount | null,
  timezone: string | undefined,
  startedAt: number,
): JobCount | null {
  if (!job) return null;
  const { warehouseId, customerId, firstPackedAt, lastLeftAt } = job;
  const packed = firstPackedAt !== undefined && firstPackedAt >= startedAt;
  const left = lastLeftAt !== undefined && lastLeftAt >= startedAt;
  if (!packed && !left) return null;
  const packedOn = businessDate(timezone, firstPackedAt ?? lastLeftAt!);
  const leftOn = left ? businessDate(timezone, lastLeftAt) : undefined;
  return {
    warehouseId,
    customerId,
    ...(packed ? { inOn: packedOn } : {}),
    ...(left
      ? { judged: judgedTrucks(was?.judged ?? [], lastLeftAt, job.deliveryOn) }
      : {}),
    ...(leftOn !== undefined && allLeft(job)
      ? {
          shippedOn: leftOn,
          daysInStock: Math.max(0, daysBetween(packedOn, leftOn)),
        }
      : {}),
  };
}

/** The days a job on pallets counts on, from what is written of it. */
export function jobCountFacts(count: JobCount | null): DayFact[] {
  if (!count) return [];
  const { warehouseId, customerId, inOn, shippedOn } = count;
  const key = { warehouseId, customerId };
  return [
    ...(inOn === undefined
      ? []
      : [{ ...key, businessDate: inOn, counts: { jobsIn: 1 } }]),
    ...(shippedOn === undefined
      ? []
      : [
          {
            ...key,
            businessDate: shippedOn,
            counts: shipmentCounts(
              shippedOn,
              count.daysInStock ?? 0,
              count.judged?.at(-1)?.dueOn,
            ),
          },
        ]),
  ];
}

interface PalletFactsInput {
  readonly warehouseId: string;
  readonly status: string;
  readonly storedAt?: number;
  readonly packedAt?: number;
  readonly retiredAt?: number;
  readonly retirementKind?: string;
}

/**
 * Pallets in and out in one write. In: the pallet is stored for the first
 * time (`storedAt` appears). Out: it is retired after being stored, or
 * shipped. Retiring a pallet that never reached storage (a repacked or
 * cancelled label) moves nothing, except when it is shipped: then it was here
 * after all, so it counts in at the same moment as it counts out.
 *
 * A pallet that was packed here (`packedAt`) is in the warehouse from then
 * on: it counts in on that day and not again when it is stored, and out
 * however it ends. `packedAt` is never cleared, so only undoing the packing
 * takes it off its day.
 *
 * Undoing a change on the storage map, or finding a missing pallet, takes the
 * event off the day it was counted on instead of adding the opposite one.
 */
export function palletFacts(
  before: PalletFactsInput | null,
  after: PalletFactsInput | null,
  timezone: string | undefined,
): StatFact[] {
  if (!after) return [];
  const facts: StatFact[] = [];
  const fact = (at: number, field: "palletsIn" | "palletsOut", count = 1) =>
    facts.push({
      warehouseId: after.warehouseId,
      businessDate: businessDate(timezone, at),
      at,
      counts: { [field]: count },
    });
  const { packedAt } = after;
  const packed = packedAt !== undefined;
  /** Nothing counted it in while it was here. */
  const neverIn = ({ storedAt, status }: PalletFactsInput) =>
    !packed && storedAt === undefined && status !== "STORED";
  if (before?.retiredAt !== undefined && after.retiredAt === undefined) {
    const shipped = before.retirementKind === "SHIPPED";
    if (shipped && neverIn(after)) fact(before.retiredAt, "palletsIn", -1);
    if (packed || shipped || after.storedAt !== undefined)
      fact(before.retiredAt, "palletsOut", -1);
    return facts;
  }
  if (packed) {
    if (!before) fact(packedAt, "palletsIn");
    else if (
      before.retiredAt === undefined &&
      after.retiredAt !== undefined &&
      after.retirementKind === "UNDONE"
    )
      fact(packedAt, "palletsIn", -1);
  }
  if (
    !packed &&
    before?.storedAt !== undefined &&
    after.storedAt === undefined &&
    (after.retiredAt === undefined || after.retirementKind === "UNDONE")
  )
    fact(before.storedAt, "palletsIn", -1);
  if (
    !packed &&
    before?.storedAt === undefined &&
    after.storedAt !== undefined &&
    after.retiredAt === undefined
  )
    fact(after.storedAt, "palletsIn");
  if (
    before &&
    before.retiredAt === undefined &&
    after.retiredAt !== undefined &&
    after.retirementKind !== "UNDONE" &&
    (packed ||
      after.retirementKind === "SHIPPED" ||
      before.storedAt !== undefined ||
      before.status === "STORED")
  ) {
    if (neverIn(before)) fact(after.retiredAt, "palletsIn");
    fact(after.retiredAt, "palletsOut");
  }
  return facts;
}

/** A zone's held floor space and placements (its occupancy summary). */
interface ZoneUsage {
  readonly storedFootprintAreaSqMm: number;
  readonly heldFootprintAreaSqMm: number;
  readonly held: number;
}
export interface ZoneLevel {
  readonly pct: number;
  readonly held: number;
}

/** Floor used by stored and reserved pallets, as a share of the zone (0–100, 0.1 steps). */
export function zoneLevel(
  usage: ZoneUsage,
  zone: { readonly widthMm: number; readonly depthMm: number },
): ZoneLevel {
  const area = zone.widthMm * zone.depthMm;
  const used =
    Math.max(0, usage.storedFootprintAreaSqMm) +
    Math.max(0, usage.heldFootprintAreaSqMm);
  return {
    pct: area > 0 ? Math.min(100, Math.round((used / area) * 1000) / 10) : 0,
    held: usage.held,
  };
}

export interface ZoneDay {
  readonly peakPct: number;
  readonly lastPct: number;
  readonly peakHeldCount: number;
  readonly lastHeldCount: number;
}

/** A whole day at one level (a zone that did not change). */
export const steadyZoneDay = (level: ZoneLevel): ZoneDay => ({
  peakPct: level.pct,
  lastPct: level.pct,
  peakHeldCount: level.held,
  lastHeldCount: level.held,
});

/**
 * Today's row after a change from `start` to `now`. Without a row yet, the
 * zone stayed at `start` since midnight, so that level counts toward the peak.
 */
export function zoneDayAfterChange(
  today: ZoneDay | null,
  start: ZoneLevel,
  now: ZoneLevel,
): ZoneDay {
  const base = today ?? steadyZoneDay(start);
  return {
    peakPct: Math.max(base.peakPct, now.pct),
    lastPct: now.pct,
    peakHeldCount: Math.max(base.peakHeldCount, now.held),
    lastHeldCount: now.held,
  };
}
