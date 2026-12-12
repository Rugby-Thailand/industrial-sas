/**
 * Keeps `storageZoneMonthlyOccupancy` in step with `storageZoneDailyOccupancy`
 * (`convex/lib/dailyHistory.ts`): whenever a zone's daily row is written, the
 * same values go into that day's slot of the zone's month row, in the same
 * transaction. One indexed read and at most one write per zone and month;
 * setting a slot (rather than adding to a counter) keeps the month exact
 * however often a day's row changes. Days are only ever those the daily
 * history writes, so the month respects the history start too.
 */
import type { Doc } from "../_generated/dataModel";
import type { ZoneDay } from "../model/finishedGoods/dailyHistory";
import {
  monthOf,
  sameSlots,
  withDays,
  type MonthKey,
} from "../model/finishedGoods/zoneMonths";
import type { TenantDocumentAccess } from "./tenantDb";

const MONTHS = "storageZoneMonthlyOccupancy";
type ZoneMonthRow = Doc<typeof MONTHS>;

export interface ZoneKeys {
  readonly warehouseId: string;
  readonly buildingId: string;
  readonly zoneId: string;
}

/** Write these days (each a daily row as it now stands) into the zone's months. */
export async function recordZoneMonthDays(
  db: TenantDocumentAccess,
  zone: ZoneKeys,
  days: readonly { readonly date: string; readonly day: ZoneDay }[],
) {
  const months = new Map<MonthKey, typeof days>();
  for (const entry of days) {
    const month = monthOf(entry.date);
    months.set(month, [...(months.get(month) ?? []), entry]);
  }
  for (const [month, monthDays] of months) {
    const row = await db
      .byIndex<ZoneMonthRow>(MONTHS, "by_orgId_zoneId_month", [
        { field: "zoneId", value: zone.zoneId },
        { field: "month", value: month },
      ])
      .unique();
    const next = withDays(month, row, monthDays);
    if (!row)
      await db.insert(MONTHS, {
        warehouseId: zone.warehouseId,
        buildingId: zone.buildingId,
        zoneId: zone.zoneId,
        month,
        peakPcts: [...next.peakPcts],
        lastPcts: [...next.lastPcts],
      });
    else if (!sameSlots(row, next))
      await db.patch(MONTHS, row._id, {
        peakPcts: [...next.peakPcts],
        lastPcts: [...next.lastPcts],
      });
  }
}
