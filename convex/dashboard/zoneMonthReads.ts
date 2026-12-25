/**
 * Zone history for the inventory dashboard, from the monthly rollup
 * (`storageZoneMonthlyOccupancy`): one row per zone per month, so a warehouse
 * of 800 zones reads 800 rows a month rather than 24,000 zone-days. Full days
 * are counted here, at read time, against the current `zoneFullPct`.
 * Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantDocumentAccess } from "../lib/tenantDb";
import {
  monthsBetween,
  type MonthKey,
} from "../model/finishedGoods/zoneMonths";
import { rowsUpTo } from "./shared";

/**
 * Most month rows one read takes: 13 months (any 366-day period) of
 * `MAX_ZONES` (1,000) zones. At about 0.8 KB a row that is about 10.4 MB,
 * which with at most 3,000 zone rows and their occupancy (under 4 MB) stays under
 * Convex's 16 MiB and 32,000-document read limits; 1,000 index ranges stay
 * under its 4,096.
 */
export const MAX_ZONE_MONTH_ROWS = 13_000;
const MONTHS = "storageZoneMonthlyOccupancy";
export type ZoneMonthRow = Doc<typeof MONTHS>;

/** The first day of a range that history covers: never before it began. */
export const historyFrom = (from: string, historyStartedOn: string | null) =>
  historyStartedOn !== null && historyStartedOn > from
    ? historyStartedOn
    : from;

/**
 * The months a range needs: none before history began, so a long period
 * with a recent start reads (and is capped by) only the months since.
 */
export function historyMonths(
  from: string,
  to: string,
  historyStartedOn: string | null,
): MonthKey[] {
  if (historyStartedOn === null) return [];
  return monthsBetween(historyFrom(from, historyStartedOn), to);
}

/**
 * Month rows of these zones (the active zones a read covers), or null when
 * zones × months exceeds `limit`, refused before reading anything. One index
 * range per zone, so archived and deleted zones' rows are never read.
 */
export async function zoneMonthRows(
  db: TenantDocumentAccess,
  zoneIds: readonly Id<"storageZones">[],
  months: readonly MonthKey[],
  limit = MAX_ZONE_MONTH_ROWS,
): Promise<Map<string, ZoneMonthRow[]> | null> {
  const byZone = new Map<string, ZoneMonthRow[]>();
  if (!months.length || !zoneIds.length) return byZone;
  if (zoneIds.length * months.length > limit) return null;
  const range = {
    field: "month",
    lower: { value: months[0]!, inclusive: true },
    upper: { value: months.at(-1)!, inclusive: true },
  };
  const parts = await Promise.all(
    zoneIds.map((zoneId) =>
      rowsUpTo(
        db.byIndex<ZoneMonthRow>(
          MONTHS,
          "by_orgId_zoneId_month",
          [{ field: "zoneId", value: zoneId }],
          range,
        ),
        months.length,
      ),
    ),
  );
  for (const [index, rows] of parts.entries()) {
    // A unique (zone, month) key: more rows than months cannot happen.
    if (rows === null) return null;
    if (rows.length) byZone.set(zoneIds[index]!, [...rows]);
  }
  return byZone;
}
