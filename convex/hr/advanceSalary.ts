import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { PayBasis } from "../model/hr/claims";

/**
 * The pay in force on a date, only to check an advance limit. Never return
 * or log it: most people who submit or approve may not see salaries.
 */
export async function advanceSalary(
  ctx: TenantFunctionContext,
  employeeId: string,
  date: string,
): Promise<PayBasis | null> {
  const [row] = await ctx.tenantDb
    .byIndex<Doc<"hrSalaries">>(
      "hrSalaries",
      "by_orgId_employeeId_effectiveDate",
      [{ field: "employeeId", value: employeeId }],
      { field: "effectiveDate", upper: { value: date, inclusive: true } },
    )
    .take(1, "desc");
  return row === undefined
    ? null
    : { payType: row.payType, amountSatang: row.amountSatang };
}
