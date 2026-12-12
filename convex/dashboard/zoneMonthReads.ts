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

/** Most month rows one read takes: five months of 1,000 zones (about 4 MB). */
export const MAX_ZONE_MONTH_ROWS = 5_000;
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
 * Month rows by zone, or null when there would be more than `limit`. Without
 * `zoneIds`, the warehouse's rows (one range); with them (a building filter),
 * one range per zone, refused up front when zones × months exceeds the limit.
 */
export async function zoneMonthRows(
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  months: readonly MonthKey[],
  zoneIds: readonly string[] | null,
  limit = MAX_ZONE_MONTH_ROWS,
): Promise<Map<string, ZoneMonthRow[]> | null> {
  const byZone = new Map<string, ZoneMonthRow[]>();
  if (!months.length) return byZone;
  const range = {
    field: "month",
    lower: { value: months[0]!, inclusive: true },
    upper: { value: months.at(-1)!, inclusive: true },
  };
  let rows: readonly ZoneMonthRow[] | null;
  if (zoneIds === null)
    rows = await rowsUpTo(
      db.byIndex<ZoneMonthRow>(
        MONTHS,
        "by_orgId_warehouseId_month",
        [{ field: "warehouseId", value: warehouseId }],
        range,
      ),
      limit,
    );
  else if (zoneIds.length * months.length > limit) rows = null;
  else {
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
    rows = parts.some((part) => part === null)
      ? null
      : parts.flatMap((part) => part!);
  }
  if (rows === null) return null;
  for (const row of rows) {
    const list = byZone.get(row.zoneId);
    if (list) list.push(row);
    else byZone.set(row.zoneId, [row]);
  }
  return byZone;
}
