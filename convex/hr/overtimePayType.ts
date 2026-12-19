import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { IsoDate } from "../model/hr/calendar";
import type { PayType } from "../model/hr/overtime";

/**
 * How the employee is paid on a date, from their salary record. Null when
 * no salary covers it yet: the entry then carries both day-off rates and the
 * payroll calculation chooses.
 */
export async function overtimePayType(
  ctx: TenantFunctionContext,
  employeeId: string,
  date: IsoDate,
): Promise<PayType | null> {
  const [salary] = await ctx.tenantDb
    .byIndex<Doc<"hrSalaries">>(
      "hrSalaries",
      "by_orgId_employeeId_effectiveDate",
      [{ field: "employeeId", value: employeeId }],
      { field: "effectiveDate", upper: { value: date, inclusive: true } },
    )
    .take(1, "desc");
  return salary?.payType ?? null;
}
