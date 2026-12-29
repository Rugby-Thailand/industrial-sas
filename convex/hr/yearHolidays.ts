import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";

/** One holiday per site date, so a year holds at most 366. */
const MAX_YEAR_HOLIDAYS = 366;

/**
 * One site's complete holidays of a calendar year, in date order: a single
 * checked date-range read on the site's calendar index (tenant prefix
 * first), so other years are never read. ISO date strings order
 * chronologically, so no time-zone arithmetic is involved.
 */
export async function yearHolidays(
  ctx: TenantFunctionContext,
  warehouseId: string,
  year: number,
): Promise<readonly Doc<"hrHolidays">[]> {
  return await ctx.tenantDb
    .byIndex<Doc<"hrHolidays">>(
      "hrHolidays",
      "by_orgId_warehouseId_date",
      [{ field: "warehouseId", value: warehouseId }],
      {
        field: "date",
        lower: { value: `${year}-01-01`, inclusive: true },
        upper: { value: `${year}-12-31`, inclusive: true },
      },
    )
    // Fails rather than truncates if the one-per-date rule were broken.
    .all(MAX_YEAR_HOLIDAYS);
}

/** A holiday as an employee's page shows it. */
export const holidayItem = (row: Doc<"hrHolidays">) => ({
  id: row._id,
  date: row.date,
  name: row.name,
  ...(row.nameEn === undefined ? {} : { nameEn: row.nameEn }),
});
