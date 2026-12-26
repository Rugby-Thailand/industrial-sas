/** What an employee's own page says about their job. */
import type { Doc, TableNames } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { definedFields, memberName, type Employee } from "./shared";

/** A position or department by name; null when it was never set. */
async function named(
  ctx: TenantFunctionContext,
  table: Extract<TableNames, "hrPositions" | "hrDepartments">,
  id: string | undefined,
) {
  const row =
    id === undefined
      ? null
      : await ctx.tenantDb.get<Doc<"hrPositions" | "hrDepartments">>(table, id);
  return row === null
    ? null
    : { name: row.name, ...definedFields({ nameEn: row.nameEn }) };
}

export async function ownJob(ctx: TenantFunctionContext, employee: Employee) {
  const [position, department, supervisorName] = await Promise.all([
    named(ctx, "hrPositions", employee.positionId),
    named(ctx, "hrDepartments", employee.departmentId),
    memberName(ctx, employee.supervisorUserId),
  ]);
  return {
    position,
    department,
    supervisorName,
    employmentStartDate: employee.employmentStartDate,
    ...definedFields({
      employmentEndDate: employee.employmentEndDate,
      schedule: employee.schedule,
    }),
  };
}
