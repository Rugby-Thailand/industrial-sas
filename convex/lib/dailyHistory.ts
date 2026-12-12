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
 * Only rows a write changes are touched: one indexed read and at most one
 * write per stats row or zone. Counting starts on the day this shipped. A
 * past day without an all-customers row was never counted, so a later write
 * (deleting or returning an older job) never adds to it.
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
import type { TenantDocumentAccess, TenantTableName } from "./tenantDb";
import type {
  ZoneOccupancyChange,
  ZoneOccupancySummary,
} from "./zoneOccupancy";

type Scan = Doc<"finishedGoodsJobScans">;
type Pallet = Doc<"finishedGoodsPallets">;
type Stats = Doc<"finishedGoodsDailyStats">;
type ZoneDayRow = Doc<"storageZoneDailyOccupancy">;
const STATS = "finishedGoodsDailyStats";
const ZONE_DAYS = "storageZoneDailyOccupancy";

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

/** Add `delta` to a row (never below zero); a customer row left empty is removed. */
async function applyCounts(
  db: TenantDocumentAccess,
  row: Stats | null,
  key: { warehouseId: string; businessDate: string; customerId?: string },
  delta: DailyCounts,
) {
  const next = zeroCounts();
  for (const field of DAILY_STAT_FIELDS)
    next[field] = Math.max(0, (row?.[field] ?? 0) + delta[field]);
  const empty = DAILY_STAT_FIELDS.every((field) => next[field] === 0);
  if (!row) {
    if (!(empty && key.customerId)) await db.insert(STATS, { ...key, ...next });
  } else if (empty && key.customerId) await db.delete(STATS, row._id);
  else if (DAILY_STAT_FIELDS.some((field) => next[field] !== row[field]))
    await db.patch(STATS, row._id, next);
}

/** Net counts per day and customer; `customerId` absent is the all-customers row. */
function netCounts(facts: readonly { fact: StatFact; sign: 1 | -1 }[]) {
  const days = new Map<
    string,
    {
      warehouseId: string;
      businessDate: string;
      rows: Map<string | undefined, DailyCounts>;
    }
  >();
  for (const { fact, sign } of facts) {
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
        counts[field] += sign * (fact.counts[field] ?? 0);
      day.rows.set(customerId, counts);
    }
  }
  return days.values();
}

async function writeStats(
  db: TenantDocumentAccess,
  facts: readonly { fact: StatFact; sign: 1 | -1 }[],
  today: string,
) {
  for (const day of netCounts(facts)) {
    const changed = [...day.rows].filter(([, counts]) =>
      DAILY_STAT_FIELDS.some((field) => counts[field] !== 0),
    );
    if (!changed.length) continue;
    const key = {
      warehouseId: day.warehouseId,
      businessDate: day.businessDate,
    };
    const all = await statsRow(
      db,
      day.warehouseId,
      day.businessDate,
      undefined,
    );
    // A past day with no row was never counted (before history began).
    if (!all && day.businessDate < today) continue;
    await applyCounts(db, all, key, day.rows.get(undefined)!);
    for (const [customerId, counts] of changed) {
      if (customerId === undefined) continue;
      const row = await statsRow(
        db,
        day.warehouseId,
        day.businessDate,
        customerId,
      );
      await applyCounts(db, row, { ...key, customerId }, counts);
    }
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

const sameDay = (row: ZoneDay, next: ZoneDay) =>
  row.peakPct === next.peakPct &&
  row.lastPct === next.lastPct &&
  row.peakHeldCount === next.peakHeldCount &&
  row.lastHeldCount === next.lastHeldCount;

/** Today's row for a zone whose occupancy summary just changed. */
async function recordZoneChange(
  db: TenantDocumentAccess,
  { zone, before, after }: ZoneOccupancyChange,
  today: string,
) {
  // Overflowed zones keep marker summaries without floor numbers.
  if (!after.complete) return;
  const now = zoneLevel(after, zone);
  const start: ZoneLevel = !before
    ? { pct: 0, held: 0 }
    : before.complete
      ? zoneLevel(before, zone)
      : now;
  const row = await zoneDay(db, zone._id, today);
  const next = zoneDayAfterChange(row, start, now);
  if (!row)
    await db.insert(ZONE_DAYS, {
      warehouseId: zone.warehouseId,
      buildingId: zone.buildingId,
      zoneId: zone._id,
      businessDate: today,
      ...next,
    });
  else if (!sameDay(row, next)) await db.patch(ZONE_DAYS, row._id, { ...next });
}

/**
 * Write a row for `date` for a zone that has none: the level it held all
 * day. Idempotent (a zone with a row for that day is left alone). Returns
 * whether it wrote one.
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
  if (latest?.businessDate === date) return false;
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
      : await db.get<Doc<"storageZones">>("storageZones", summary.zoneId);
    if (!zone) return false;
    level = zoneLevel(summary, zone);
  }
  await db.insert(ZONE_DAYS, {
    warehouseId: summary.warehouseId,
    buildingId: summary.buildingId,
    zoneId: summary.zoneId,
    businessDate: date,
    ...steadyZoneDay(level),
  });
  return true;
}

/**
 * Track the job-scan and pallet writes of one mutation. Call `changing`
 * before each write to such a row (the row is read once, only when the write
 * touches a watched field) and `inserted` after each insert; `flush` writes
 * the day's counts and the changed zones' rows.
 */
export function trackDailyHistory(
  db: TenantDocumentAccess,
  timezone: string | undefined,
) {
  const before = new Map<
    string,
    { table: TenantTableName; row: Scan | Pallet | null }
  >();
  return {
    changing: async (table: TenantTableName, id: string, fields?: object) => {
      const watched = WATCHED[table];
      if (!watched || before.has(id)) return;
      if (fields && !watched.some((field) => field in fields)) return;
      before.set(id, { table, row: await db.get<Scan | Pallet>(table, id) });
    },
    inserted: (table: TenantTableName, id: string) => {
      if (WATCHED[table] && !before.has(id))
        before.set(id, { table, row: null });
    },
    flush: async (zones: readonly ZoneOccupancyChange[]) => {
      const today = businessDate(timezone, Date.now());
      const facts: { fact: StatFact; sign: 1 | -1 }[] = [];
      for (const [id, { table, row }] of before) {
        if (table === "finishedGoodsJobScans") {
          const after = await db.get<Scan>(table, id);
          for (const fact of jobFacts(row as Scan | null, timezone))
            facts.push({ fact, sign: -1 });
          for (const fact of jobFacts(after, timezone))
            facts.push({ fact, sign: 1 });
        } else {
          // Pallets count for the warehouse only: jobs carry the customer,
          // and reading each pallet's product would add a read per unit.
          const after = await db.get<Pallet>(table, id);
          for (const fact of palletFacts(row as Pallet | null, after, timezone))
            facts.push({ fact, sign: 1 });
        }
      }
      await writeStats(db, facts, today);
      for (const change of zones) await recordZoneChange(db, change, today);
    },
  };
}
