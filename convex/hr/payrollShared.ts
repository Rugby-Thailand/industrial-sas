/** Rules every payroll module shares: scope, settings, stamps, salaries. */
import type { Doc } from "../_generated/dataModel";
import { entitlementEnabled } from "../authorization";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { PAYROLL_PAYMENTS_ENTITLEMENT } from "../model/authorization/navigationPermissions";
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

/** Whether the organization pays from here at all; off unless switched on. */
export const paymentsOn = async (ctx: TenantFunctionContext) =>
  await entitlementEnabled(ctx.tenantDb, PAYROLL_PAYMENTS_ENTITLEMENT);
export const paymentsBlocker = async (ctx: TenantFunctionContext) =>
  (await paymentsOn(ctx)) ? null : fail("PAYROLL_PAYMENTS_OFF");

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

export type Settings = Doc<"hrPayrollSettings">;
/**
 * Not the company's to answer: two people decide pay, and staff see a payslip
 * once it is paid. The fields stay for what was stored before that was fixed.
 */
export const FIXED_SETTINGS = {
  requireSeparateApprover: true,
  payslipRelease: "PAID",
} as const;
/**
 * How the company pays, or null until somebody says so. There is no default:
 * a guessed cut-off date or divisor would become somebody's pay.
 */
export const settingsOf = async (
  ctx: TenantFunctionContext,
): Promise<Settings | null> => {
  const settings = await ctx.tenantDb
    .byIndex<Settings>("hrPayrollSettings", "by_orgId", [])
    .unique();
  return settings && { ...settings, ...FIXED_SETTINGS };
};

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
 * Nobody decides their own pay: the actor is, or was, the account of this
 * employee.
 */
export const ownRecord = (ctx: TenantFunctionContext, employee: Employee) =>
  employee.userId === ctx.tenant.actor._id ||
  (employee.reviewExcludedUserIds ?? []).includes(ctx.tenant.actor._id);

export const pageArgs = (cursor: string | undefined, limit = 50) => ({
  limit,
  ...(cursor === undefined ? {} : { cursor }),
});
