/**
 * Daily warehouse history, maintained inside finished-goods mutations by
 * `trackFinishedGoodsWrites` (`convex/lib/finishedGoodsSummary.ts`):
 *
 * - `finishedGoodsDailyStats`: jobs in and shipped (on time, late, days
 *   late, days in stock) per warehouse, business date and customer, plus an
 *   all-customers row without `customerId` that also counts pallets in/out.
 * - `storageZoneDailyOccupancy`: each zone's peak and last floor use per
 *   business date. Zones that did not change are carried forward at midnight
 *   (`convex/finishedGoods/dailyHistorySweep.ts`).
 *
 * History starts at the organisation's first history write after this was
 * deployed (`finishedGoodsHistoryStarts`). Every write since then passes
 * through here, so an event counts exactly when it happened at or after that
 * start: a scan by its scan time, a shipment by its ship time. A later write
 * reverses only events that were counted, wherever they are dated.
 *
 * Only rows a write changes are touched: one indexed read and at most one
 * write per stats row or zone, plus the start row once per mutation. Every
 * zone row also goes into the zone's month row
 * (`storageZoneMonthlyOccupancy`, `./zoneMonthlyHistory.ts`): one more read
 * and write per zone and month.
 */
import type { Doc } from "../_generated/dataModel";
import {
  businessDate,
  DAILY_STAT_FIELDS,
  jobFacts,
  palletFacts,
  steadyZoneDay,
  zeroCounts,
  zoneDayAfterChange,
  zoneLevel,
  type DailyCounts,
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
type Stats = Doc<"finishedGoodsDailyStats">;
type ZoneDayRow = Doc<"storageZoneDailyOccupancy">;
type Zone = Doc<"storageZones">;
const STARTS = "finishedGoodsHistoryStarts";
const STATS = "finishedGoodsDailyStats";
const ZONE_DAYS = "storageZoneDailyOccupancy";
/** A fact and how many times it counts (negative: taken away). */
type Weighted = { readonly fact: StatFact; readonly weight: number };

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
    "retiredAt",
    "retirementKind",
  ],
};

/** When the organisation's history began, or null before its first history write. */
export async function historyStartedAt(db: TenantDocumentAccess) {
  const row = await db
    .byIndex<Doc<"finishedGoodsHistoryStarts">>(STARTS, "by_orgId")
    .unique();
  return row?.startedAt ?? null;
}

/**
 * The start, written now on the first history write. `Date.now()` is fixed
 * for a whole mutation, so this write's own events (stamped with it) count.
 */
async function ensureHistoryStart(db: TenantDocumentAccess, now: number) {
  const startedAt = await historyStartedAt(db);
  if (startedAt !== null) return startedAt;
  await db.insert(STARTS, { startedAt: now });
  return now;
}

/** One stats row: the all-customers row when `customerId` is undefined. */
export async function statsRow(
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

/**
 * Add `delta` to a row; a row left with nothing counted is removed, unless
 * it holds the day's stock (`./dailyStock.ts`).
 */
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
  const empty =
    DAILY_STAT_FIELDS.every((field) => next[field] === 0) &&
    row?.stockJobs === undefined;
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
function netFacts(facts: readonly Weighted[]): Weighted[] {
  const net = new Map<string, Weighted>();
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
 * Track the job-scan and pallet writes of one mutation. Call `changing`
 * before each write to such a row, `inserted` after each insert and
 * `written` after each write; `flush` writes the counted events and the
 * changed zones' rows. A row is remembered only when a write touches a
 * watched field. `current` and `written` take rows the caller already read
 * (absent: unknown, so history reads it itself).
 */
export function trackDailyHistory(
  db: TenantDocumentAccess,
  timezone: string | undefined,
) {
  type Row = Scan | Pallet | null;
  const before = new Map<string, { table: TenantTableName; row: Row }>();
  const after = new Map<string, Row>();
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
        current === undefined
          ? await db.get<Scan | Pallet>(table, id)
          : current;
      before.set(id, { table, row: row as Row });
    },
    inserted: (table: TenantTableName, id: string) => {
      if (WATCHED[table] && !before.has(id))
        before.set(id, { table, row: null });
    },
    /** The row as a write left it (null: deleted). */
    written: (id: string, row: TenantOwnedDocument | null | undefined) => {
      if (row !== undefined && before.has(id)) after.set(id, row as Row);
    },
    flush: async (zones: readonly ZoneOccupancyChange[]) => {
      const facts: Weighted[] = [];
      for (const [id, { table, row }] of before) {
        const current = after.has(id)
          ? (after.get(id) ?? null)
          : await db.get<Scan | Pallet>(table, id);
        if (table === "finishedGoodsJobScans") {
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
      if (!changed.length && !zoneChanges.length) return;
      const now = Date.now();
      const startedAt = await ensureHistoryStart(db, now);
      await writeStats(
        db,
        changed.filter(({ fact }) => fact.at >= startedAt),
      );
      const today = businessDate(timezone, now);
      const startDate = businessDate(timezone, startedAt);
      for (const change of zoneChanges)
        await recordZoneChange(db, change, today, startDate);
    },
  };
}
