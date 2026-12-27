/**
 * Daily warehouse history, maintained inside finished-goods mutations by
 * `trackFinishedGoodsWrites` (`convex/lib/finishedGoodsSummary.ts`):
 *
 * - `finishedGoodsDailyStats`: jobs in and shipped (on time, late, days
 *   late, days in stock) per warehouse, business date and customer, plus an
 *   all-customers row without `customerId` that also counts pallets in/out.
 *   A job is on sheets or on pallets, never on both, so the two add up.
 * - `storageZoneDailyOccupancy`: each zone's peak and last floor use per
 *   business date. Zones that did not change are carried forward at midnight
 *   (`convex/finishedGoods/dailyHistorySweep.ts`).
 *
 * History starts at the organisation's first history write after this was
 * deployed (`finishedGoodsHistoryStarts`). Every write since then passes
 * through here, so an event counts exactly when it happened at or after that
 * start: a scan by its scan time, a shipment by its ship time. A later write
 * reverses only events that were counted, wherever they are dated. A job on
 * pallets keeps what it counted (`counted`), because jobs were finished before
 * they were counted here (`convex/finishedGoods/palletJobHistory.ts` adds
 * those). It is written together with what changes the job: one truck can take
 * pallets of 200 jobs, and a row of its own for each is too much for it.
 *
 * Only rows a write changes are touched: one indexed read and at most one
 * write per stats row or zone, one read per job on pallets, plus the start
 * row once per mutation. Every zone row also goes into the zone's month row
 * (`storageZoneMonthlyOccupancy`, `./zoneMonthlyHistory.ts`): one more read
 * and write per zone and month.
 */
import type { Doc } from "../_generated/dataModel";
import {
  businessDate,
  countsChange,
  DAILY_STAT_FIELDS,
  jobCountFacts,
  jobFacts,
  palletFacts,
  palletJobCount,
  steadyZoneDay,
  zeroCounts,
  zoneDayAfterChange,
  zoneLevel,
  type DailyCounts,
  type DayFact,
  type JobCount,
  type StatFact,
  type ZoneDay,
  type ZoneLevel,
} from "../model/finishedGoods/dailyHistory";
import { addDays } from "../model/hr/calendar";
import type {
  TenantDocumentAccess,
  TenantOwnedDocument,
  TenantTableName,
} from "./tenantDb";
import type {
  ZoneOccupancyChange,
  ZoneOccupancySummary,
} from "./zoneOccupancy";
import { recordZoneMonthDays } from "./zoneMonthlyHistory";

type Scan = Doc<"finishedGoodsJobScans">;
type Pallet = Doc<"finishedGoodsPallets">;
type PalletJob = Doc<"stockPackJobs">;
type Stats = Doc<"finishedGoodsDailyStats">;
type ZoneDayRow = Doc<"storageZoneDailyOccupancy">;
type Zone = Doc<"storageZones">;
const STARTS = "finishedGoodsHistoryStarts";
const STATS = "finishedGoodsDailyStats";
const JOBS = "stockPackJobs";
const ZONE_DAYS = "storageZoneDailyOccupancy";
/** A fact and how many times it counts (negative: taken away). */
interface Weighted<Fact extends DayFact = DayFact> {
  readonly fact: Fact;
  readonly weight: number;
}

/** Source fields whose change can change a day's counts. */
const WATCHED: Partial<Record<TenantTableName, readonly string[]>> = {
  finishedGoodsJobScans: [
    "warehouseId",
    "customerId",
    "createdAt",
    "voided",
    "shippedAt",
    "deliveryOn",
  ],
  finishedGoodsPallets: [
    "warehouseId",
    "status",
    "storedAt",
    "packedAt",
    "retiredAt",
    "retirementKind",
    "cameBackAt",
  ],
  stockPackJobs: [
    "customerId",
    "closedBecause",
    "firstPackedAt",
    "lastLeftAt",
    // These two only for whoever asks `flush` what was written.
    "status",
    "number",
  ],
};

/** When the organisation's history began, or null before its first history write. */
export async function historyStartedAt(db: TenantDocumentAccess) {
  const row = await db
    .byIndex<Doc<"finishedGoodsHistoryStarts">>(STARTS, "by_orgId")
    .unique();
  return row?.startedAt ?? null;
}

async function statsRow(
  db: TenantDocumentAccess,
  warehouseId: string,
  date: string,
  customerId: string | undefined,
) {
  return db
    .byIndex<Stats>(STATS, "by_orgId_warehouseId_customerId_businessDate", [
      { field: "warehouseId", value: warehouseId },
      customerId === undefined
        ? { field: "customerId", value: undefined, missing: true }
        : { field: "customerId", value: customerId },
      { field: "businessDate", value: date },
    ])
    .unique();
}

/** Add `delta` to a row; a row left with nothing counted is removed. */
async function applyCounts(
  db: TenantDocumentAccess,
  row: Stats | null,
  key: { warehouseId: string; businessDate: string; customerId?: string },
  delta: DailyCounts,
) {
  const next = zeroCounts();
  // Only counted events are reversed, so this stays at or above zero; the
  // floor guards against rows written by raw seed scripts.
  for (const field of DAILY_STAT_FIELDS)
    next[field] = Math.max(0, (row?.[field] ?? 0) + delta[field]);
  const empty = DAILY_STAT_FIELDS.every((field) => next[field] === 0);
  if (empty) {
    if (row) await db.delete(STATS, row._id);
  } else if (!row) await db.insert(STATS, { ...key, ...next });
  else if (DAILY_STAT_FIELDS.some((field) => next[field] !== row[field]))
    await db.patch(STATS, row._id, next);
}

/**
 * Cancel each fact against its identical opposite (a write that leaves a
 * scan's counted facts as they were), so unchanged facts cost nothing.
 */
function netFacts(facts: readonly Weighted<StatFact>[]) {
  const net = new Map<string, Weighted<StatFact>>();
  for (const { fact, weight } of facts) {
    const key = JSON.stringify([
      fact.warehouseId,
      fact.businessDate,
      fact.customerId ?? null,
      fact.at,
      DAILY_STAT_FIELDS.map((field) => fact.counts[field] ?? 0),
    ]);
    net.set(key, { fact, weight: (net.get(key)?.weight ?? 0) + weight });
  }
  return [...net.values()].filter(({ weight }) => weight !== 0);
}

/** Net counts per day and customer; `customerId` absent is the all-customers row. */
function netCounts(facts: readonly Weighted[]) {
  const days = new Map<
    string,
    {
      warehouseId: string;
      businessDate: string;
      rows: Map<string | undefined, DailyCounts>;
    }
  >();
  for (const { fact, weight } of facts) {
    const dayKey = `${fact.warehouseId}|${fact.businessDate}`;
    let day = days.get(dayKey);
    if (!day)
      days.set(
        dayKey,
        (day = {
          warehouseId: fact.warehouseId,
          businessDate: fact.businessDate,
          rows: new Map(),
        }),
      );
    for (const customerId of new Set([undefined, fact.customerId])) {
      const counts = day.rows.get(customerId) ?? zeroCounts();
      for (const field of DAILY_STAT_FIELDS)
        counts[field] += weight * (fact.counts[field] ?? 0);
      day.rows.set(customerId, counts);
    }
  }
  return days.values();
}

async function writeStats(
  db: TenantDocumentAccess,
  facts: readonly Weighted[],
) {
  for (const day of netCounts(facts))
    for (const [customerId, counts] of day.rows) {
      if (DAILY_STAT_FIELDS.every((field) => counts[field] === 0)) continue;
      const row = await statsRow(
        db,
        day.warehouseId,
        day.businessDate,
        customerId,
      );
      await applyCounts(
        db,
        row,
        {
          warehouseId: day.warehouseId,
          businessDate: day.businessDate,
          ...(customerId === undefined ? {} : { customerId }),
        },
        counts,
      );
    }
}

const countKey = (count: JobCount | undefined) =>
  count
    ? JSON.stringify([
        count.customerId,
        count.inOn,
        count.shippedOn,
        count.daysInStock,
        count.judged?.map(({ dueOn, leftAt }) => [dueOn, leftAt]),
      ])
    : null;

/** What a job on pallets has to count now; null, when it says that already. */
function recount(
  job: PalletJob,
  timezone: string | undefined,
  startedAt: number,
) {
  const counted = palletJobCount(job, timezone, startedAt) ?? undefined;
  return countKey(job.counted) === countKey(counted) ? null : { counted };
}

/** What a job counts now goes on its days, and what it counted before off. */
const recountFacts = (
  { warehouseId }: Pick<PalletJob, "warehouseId">,
  was: JobCount | undefined,
  now: JobCount | undefined,
): Weighted[] => [
  ...jobCountFacts(warehouseId, was).map((fact) => ({ fact, weight: -1 })),
  ...jobCountFacts(warehouseId, now).map((fact) => ({ fact, weight: 1 })),
];

/**
 * Counts jobs on pallets of one organisation as they stand now, for the
 * backfill. Gives how many counted something else before.
 */
export async function countPalletJobs(
  db: TenantDocumentAccess,
  timezone: string | undefined,
  jobs: readonly PalletJob[],
) {
  const startedAt = await historyStartedAt(db);
  // Nothing at all is counted yet; the first change starts it.
  if (startedAt === null) return 0;
  const facts: Weighted[] = [];
  let changed = 0;
  for (const job of jobs) {
    const now = recount(job, timezone, startedAt);
    if (!now) continue;
    // Only what is all its own has the mark (`takeBack`).
    const own = !job.counted || job.counted.backfilled;
    const counted = now.counted && {
      ...now.counted,
      ...(own ? { backfilled: true } : {}),
    };
    await db.patch(JOBS, job._id, { counted });
    facts.push(...recountFacts(job, job.counted, counted));
    changed += 1;
  }
  await writeStats(db, facts);
  return changed;
}

/** Takes what these jobs on pallets counted off their days again. */
export async function uncountPalletJobs(
  db: TenantDocumentAccess,
  jobs: readonly PalletJob[],
) {
  await writeStats(
    db,
    jobs.flatMap((job) => recountFacts(job, job.counted, undefined)),
  );
  for (const { _id } of jobs) await db.patch(JOBS, _id, { counted: undefined });
}

async function zoneDay(db: TenantDocumentAccess, zoneId: string, date: string) {
  return db
    .byIndex<ZoneDayRow>(ZONE_DAYS, "by_orgId_zoneId_businessDate", [
      { field: "zoneId", value: zoneId },
      { field: "businessDate", value: date },
    ])
    .unique();
}

const insertZoneDay = (
  db: TenantDocumentAccess,
  zone: Pick<Zone, "warehouseId" | "buildingId"> & { zoneId: string },
  date: string,
  day: ZoneDay,
) =>
  db.insert(ZONE_DAYS, {
    warehouseId: zone.warehouseId,
    buildingId: zone.buildingId,
    zoneId: zone.zoneId,
    businessDate: date,
    ...day,
  });

const sameDay = (row: ZoneDay, next: ZoneDay) =>
  row.peakPct === next.peakPct &&
  row.lastPct === next.lastPct &&
  row.peakHeldCount === next.peakHeldCount &&
  row.lastHeldCount === next.lastHeldCount;

/** Today's row for a zone whose (complete) occupancy summary just changed. */
async function recordZoneChange(
  db: TenantDocumentAccess,
  { zone, before, after }: ZoneOccupancyChange,
  today: string,
  startDate: string,
) {
  const now = zoneLevel(after, zone);
  // Overflowed summaries have no floor numbers: the opening level is unknown.
  const opening = before?.complete ? zoneLevel(before, zone) : undefined;
  const start: ZoneLevel = !before ? { pct: 0, held: 0 } : (opening ?? now);
  const row = await zoneDay(db, zone._id, today);
  const next = zoneDayAfterChange(row, start, now);
  const keys = { ...zone, zoneId: zone._id };
  // The month takes today's row even when the day itself did not change, so
  // a month row that is missing it (written before the rollup) catches up.
  const monthDays = [{ date: today, day: next }];
  if (row) {
    if (!sameDay(row, next)) await db.patch(ZONE_DAYS, row._id, { ...next });
  } else {
    await insertZoneDay(db, keys, today, next);
    // The first change of a day: without a row, yesterday passed unchanged
    // at the opening level. Write it now, in case this runs before the
    // midnight sweep (which skips a zone that already has a newer row).
    const yesterday = addDays(today, -1);
    if (
      opening &&
      yesterday >= startDate &&
      !(await zoneDay(db, zone._id, yesterday))
    ) {
      await insertZoneDay(db, keys, yesterday, steadyZoneDay(opening));
      monthDays.push({ date: yesterday, day: steadyZoneDay(opening) });
    }
  }
  await recordZoneMonthDays(db, keys, monthDays);
}

/**
 * Write a row for `date` for a zone that has none: the level it held all
 * day. Idempotent (a zone with a row for that day keeps it; only its month
 * slot is written when missing). Returns whether it wrote a day row. The
 * caller checks `date` is not before history began.
 */
export async function carryZoneDayForward(
  db: TenantDocumentAccess,
  summary: ZoneOccupancySummary,
  date: string,
) {
  if (!summary.complete) return false;
  const [latest] = await db
    .byIndex<ZoneDayRow>(
      ZONE_DAYS,
      "by_orgId_zoneId_businessDate",
      [{ field: "zoneId", value: summary.zoneId }],
      { field: "businessDate", upper: { value: date, inclusive: true } },
    )
    .take(1, "desc");
  if (latest?.businessDate === date) {
    // The zone changed that day: its row is there, and its month slot is
    // made sure of too (the day this rollup was deployed, or a gap).
    await recordZoneMonthDays(db, summary, [{ date, day: latest }]);
    return false;
  }
  let level: ZoneLevel;
  if (latest) level = { pct: latest.lastPct, held: latest.lastHeldCount };
  else {
    // No row yet: the current summary is that day's level, unless the zone
    // first changed after it (its level before that change is unknown).
    const later = await db
      .byIndex<ZoneDayRow>(
        ZONE_DAYS,
        "by_orgId_zoneId_businessDate",
        [{ field: "zoneId", value: summary.zoneId }],
        { field: "businessDate", lower: { value: date, inclusive: false } },
      )
      .first();
    const zone = later
      ? null
      : await db.get<Zone>("storageZones", summary.zoneId);
    if (!zone) return false;
    level = zoneLevel(summary, zone);
  }
  await insertZoneDay(db, summary, date, steadyZoneDay(level));
  await recordZoneMonthDays(db, summary, [{ date, day: steadyZoneDay(level) }]);
  return true;
}

/**
 * Track the job-scan, pallet and pallet-job writes of one mutation. Call `changing`
 * before each write to such a row, `inserted` after each insert and
 * `written` after each write; `flush` writes the counted events and the
 * changed zones' rows, and gives the jobs on pallets that were written, as
 * they were and as they are now (null: not there). A row is remembered only
 * when a write touches a watched field. `current` and `written` take rows the
 * caller already read (absent: unknown, so history reads it itself). What is
 * written of a job on pallets goes through `counting` first, which adds what
 * the job counts after it.
 */
export function trackDailyHistory(
  db: TenantDocumentAccess,
  timezone: string | undefined,
) {
  type Source = Scan | Pallet | PalletJob;
  type Row = Source | null;
  const before = new Map<string, { table: TenantTableName; row: Row }>();
  const after = new Map<string, Row>();
  let start: Promise<number | null> | undefined;
  const started = () => (start ??= historyStartedAt(db));
  // `Date.now()` is fixed for a whole mutation, so the events of the write
  // that starts history (stamped with it) count.
  const now = Date.now();
  /** Null: this write changes nothing that a job counts. */
  const recounted = async (was: PalletJob | null, job: PalletJob) =>
    countsChange(was, job)
      ? recount(job, timezone, (await started()) ?? now)
      : null;
  return {
    changing: async (
      table: TenantTableName,
      id: string,
      fields?: object,
      current?: TenantOwnedDocument | null,
    ) => {
      const watched = WATCHED[table];
      if (!watched || before.has(id)) return;
      if (fields && !watched.some((field) => field in fields)) return;
      const row =
        current === undefined ? await db.get<Source>(table, id) : current;
      before.set(id, { table, row: row as Row });
    },
    /** What to write of a row: `was` is null for a new one. */
    counting: async <Fields extends object>(
      table: TenantTableName,
      id: string | null,
      fields: Fields,
    ): Promise<Fields> => {
      if (table !== JOBS || (id !== null && !before.has(id))) return fields;
      const was =
        id === null
          ? null
          : ((after.get(id) ?? before.get(id)!.row) as PalletJob);
      const job = {
        ...was,
        ...fields,
        counted: was?.counted,
      } as PalletJob;
      const all = { ...fields, ...(await recounted(was, job)) };
      if (id !== null) after.set(id, { ...job, ...all });
      return all;
    },
    inserted: (table: TenantTableName, id: string, row: object) => {
      if (!WATCHED[table] || before.has(id)) return;
      before.set(id, { table, row: null });
      // The same change may pack the new job: then it has to be known whose
      // it is, and nobody reads it again.
      if (table === JOBS) after.set(id, row as PalletJob);
    },
    /** The row as a write left it (null: deleted). */
    written: (id: string, row: TenantOwnedDocument | null | undefined) => {
      if (row !== undefined && before.has(id)) after.set(id, row as Row);
    },
    flush: async (zones: readonly ZoneOccupancyChange[]) => {
      const facts: Weighted<StatFact>[] = [];
      const written: { before: PalletJob | null; after: PalletJob | null }[] =
        [];
      const counted: Weighted[] = [];
      for (const [id, { table, row }] of before) {
        const current = after.has(id)
          ? (after.get(id) ?? null)
          : await db.get<Source>(table, id);
        if (table === JOBS) {
          const was = row as PalletJob | null;
          const job = current as PalletJob | null;
          written.push({ before: was, after: job });
          const of = was ?? job;
          if (of && countKey(was?.counted) !== countKey(job?.counted))
            counted.push(...recountFacts(of, was?.counted, job?.counted));
        } else if (table === "finishedGoodsJobScans") {
          for (const fact of jobFacts(row as Scan | null, timezone))
            facts.push({ fact, weight: -1 });
          for (const fact of jobFacts(current as Scan | null, timezone))
            facts.push({ fact, weight: 1 });
        } else {
          // Pallets count for the warehouse only: jobs carry the customer,
          // and reading each pallet's product would add a read per unit.
          const moved = palletFacts(
            row as Pallet | null,
            current as Pallet | null,
            timezone,
          );
          for (const fact of moved) facts.push({ fact, weight: 1 });
        }
      }
      const changed = netFacts(facts);
      const zoneChanges = zones.filter(({ after }) => after.complete);
      // A job on pallets that counts nothing, such as a new one, starts nothing.
      if (!changed.length && !counted.length && !zoneChanges.length)
        return written;
      const startedAt = (await started()) ?? now;
      counted.push(...changed.filter(({ fact }) => fact.at >= startedAt));
      if ((await started()) === null) await db.insert(STARTS, { startedAt });
      await writeStats(db, counted);
      const today = businessDate(timezone, now);
      const startDate = businessDate(timezone, startedAt);
      for (const change of zoneChanges)
        await recordZoneChange(db, change, today, startDate);
      return written;
    },
  };
}
