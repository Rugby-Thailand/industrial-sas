/** Rules every payroll module shares: scope, settings, stamps, salaries. */
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { PayrollCalendar } from "../model/hr/payrollSchedule";
import { fail, type Employee } from "./shared";

export type Run = Doc<"hrPayrollRuns">;
export type Row = Doc<"hrPayrollRows">;
export type Salary = Doc<"hrSalaries">;
/** Employees, results or lines one command accepts or one page answers. */
export const MAX_BATCH = 100;
const MAX_SALARY_CHANGES = 200;

/** Payroll spans every site, so a site-scoped member never sees any of it. */
export const scopeBlocker = (ctx: TenantFunctionContext) =>
  ctx.tenant.membership.scopeMode === "ORG_WIDE"
    ? null
    : fail("PAYROLL_SCOPE_REQUIRED");
export const readBlocked = (ctx: TenantFunctionContext) =>
  scopeBlocker(ctx) === null
    ? null
    : { ok: false as const, code: "PAYROLL_SCOPE_REQUIRED" };

export const stamp = (
  ctx: TenantFunctionContext,
  before: { readonly version: number } | null,
) => {
  const now = Date.now();
  return {
    version: (before?.version ?? 0) + 1,
    updatedAt: now,
    updatedByUserId: ctx.tenant.actor._id,
  };
};
export const created = (ctx: TenantFunctionContext) => ({
  createdAt: Date.now(),
  createdByUserId: ctx.tenant.actor._id,
});

const DEFAULT_SETTINGS = {
  frequency: "ONCE" as const,
  cutOffDay: 25,
  payDate: { rule: "LAST_WORKING_DAY" as const },
  monthDays: 30,
  hoursPerDay: 8,
  requireSeparateApprover: true,
  payslipRelease: "PAID" as const,
  pvdEmployeeBasisPoints: 0,
  pvdEmployerBasisPoints: 0,
};
export const settingsRow = async (ctx: TenantFunctionContext) =>
  await ctx.tenantDb
    .byIndex<Doc<"hrPayrollSettings">>("hrPayrollSettings", "by_orgId", [])
    .unique();
export type Settings = PayrollCalendar &
  Omit<
    typeof DEFAULT_SETTINGS,
    "frequency" | "payDate" | "payslipRelease" | "cutOffDay"
  > & { readonly payslipRelease: "CONFIRMED" | "PAID" };
/** The saved settings, or the defaults while nothing is saved. */
export const settingsOf = async (
  ctx: TenantFunctionContext,
): Promise<Settings> => (await settingsRow(ctx)) ?? DEFAULT_SETTINGS;

export const employeeOf = async (ctx: TenantFunctionContext, id: string) =>
  await ctx.tenantDb.get<Employee>("hrEmployees", id);

/** Every salary change of the employee, oldest first. */
export const salariesOf = async (
  ctx: TenantFunctionContext,
  employeeId: string,
) =>
  await ctx.tenantDb
    .byIndex<Salary>("hrSalaries", "by_orgId_employeeId_effectiveDate", [
      { field: "employeeId", value: employeeId },
    ])
    .all(MAX_SALARY_CHANGES);

/**
 * Nobody decides their own pay while a separate approver is required: the
 * actor is, or was, the account of this employee.
 */
export const ownRecord = (ctx: TenantFunctionContext, employee: Employee) =>
  employee.userId === ctx.tenant.actor._id ||
  (employee.reviewExcludedUserIds ?? []).includes(ctx.tenant.actor._id);

export const pageArgs = (cursor: string | undefined, limit = 50) => ({
  limit,
  ...(cursor === undefined ? {} : { cursor }),
});
