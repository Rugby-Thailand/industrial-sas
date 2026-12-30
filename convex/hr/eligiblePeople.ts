/** Who takes part in something on a date: at work, at a place in use. */
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { IsoDate } from "../model/hr/calendar";
import { isEmployedOn } from "../model/hr/schedule";
import { employmentOf, type Employee } from "./shared";

/** Atomic policy/audience limit applies to active employees on active sites on the effective date.
 * Page through equal hire dates by employee code, which is unique per tenant. */
export async function eligibleEmployees(
  ctx: TenantFunctionContext,
  date: string,
  limit: number,
  warehouseId?: string,
) {
  const found = await someEligibleEmployees(ctx, date, limit, warehouseId);
  return found.complete ? found.people : null;
}

/** The same people up to `limit`, and whether that is all of them. */
export async function someEligibleEmployees(
  ctx: TenantFunctionContext,
  date: IsoDate,
  limit: number,
  warehouseId?: string,
): Promise<{ people: Employee[]; complete: boolean }> {
  const activeSites = new Map<string, boolean>();
  const siteActive = async (id: string) => {
    const cached = activeSites.get(id);
    if (cached !== undefined) return cached;
    const site = await ctx.tenantDb.get<Doc<"warehouses">>("warehouses", id);
    const active = site?.status === "ACTIVE";
    activeSites.set(id, active);
    return active;
  };
  if (warehouseId !== undefined && !(await siteActive(warehouseId)))
    return { people: [], complete: true };
  const scope = warehouseId
    ? [{ field: "warehouseId", value: warehouseId }]
    : [];
  const prefix = [...scope, { field: "status", value: "ACTIVE" }];
  const index = warehouseId
    ? "by_orgId_warehouseId_status_employmentStartDate_code"
    : "by_orgId_status_employmentStartDate_code";
  const result: Employee[] = [];
  const include = async (rows: readonly Employee[]) => {
    for (const employee of rows) {
      if (
        isEmployedOn(employmentOf(employee), date) &&
        (warehouseId !== undefined || (await siteActive(employee.warehouseId)))
      ) {
        if (result.length === limit) return false;
        result.push(employee);
      }
    }
    return true;
  };
  const byCode = (complete: boolean) => ({
    people: result.sort((a, b) =>
      a.code < b.code ? -1 : a.code > b.code ? 1 : 0,
    ),
    complete,
  });
  let upper = { value: date, inclusive: true };
  for (;;) {
    const rows = await ctx.tenantDb
      .byIndex<Employee>("hrEmployees", index, prefix, {
        field: "employmentStartDate",
        upper,
      })
      .take(100, "desc");
    if (!(await include(rows))) return byCode(false);
    if (rows.length < 100) break;
    const last = rows[rows.length - 1]!;
    let code = last.code;
    for (;;) {
      const sameDate = await ctx.tenantDb
        .byIndex<Employee>(
          "hrEmployees",
          index,
          [
            ...prefix,
            { field: "employmentStartDate", value: last.employmentStartDate },
          ],
          { field: "code", upper: { value: code, inclusive: false } },
        )
        .take(100, "desc");
      if (!(await include(sameDate))) return byCode(false);
      if (sameDate.length < 100) break;
      code = sameDate[sameDate.length - 1]!.code;
    }
    upper = { value: last.employmentStartDate, inclusive: false };
  }
  return byCode(true);
}
