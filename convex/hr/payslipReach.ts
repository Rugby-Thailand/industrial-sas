/** Whether the payslip pages have anything for this member, for the menus. */
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { Employee } from "./shared";

/** Payslip files can be brought in and opened on this deployment. */
export const payslipFilesOn = () =>
  process.env.HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED === "true" &&
  process.env.HR_PAYSLIP_PRIVATE_STORAGE_ENABLED === "true";

/** The member has a payslip of their own, of either kind. */
export async function hasOwnPayslip(
  ctx: TenantFunctionContext,
  employee: Employee | null,
): Promise<boolean> {
  if (employee === null) return false;
  const own = [{ field: "employeeId", value: employee._id }];
  const ever = { lower: { value: 0, inclusive: true } };
  const [calculated, imported] = await Promise.all([
    ctx.tenantDb
      .byIndex<Doc<"hrPayrollRows">>(
        "hrPayrollRows",
        "by_orgId_employeeId_releasedAt",
        own,
        { field: "releasedAt", ...ever },
      )
      .first(),
    ctx.tenantDb
      .byIndex<Doc<"hrPayslipRows">>(
        "hrPayslipRows",
        "by_orgId_employeeId_publishedAt",
        own,
        { field: "publishedAt", ...ever },
      )
      .first(),
  ]);
  return calculated !== null || imported !== null;
}

/**
 * Whoever brings in payslip files finds some, or can bring them in: the
 * company has payslip rules and this deployment can keep the files. They are
 * the whole company's, so somebody of some workplaces only never does.
 */
export async function hasPayslipFiles(
  ctx: TenantFunctionContext,
): Promise<boolean> {
  if (ctx.tenant.membership.scopeMode !== "ORG_WIDE") return false;
  const file = await ctx.tenantDb
    .byIndex<Doc<"hrPayslipImports">>("hrPayslipImports", "by_orgId_to", [])
    .first();
  if (file !== null) return true;
  if (!payslipFilesOn()) return false;
  const rules = await ctx.tenantDb
    .byIndex<Doc<"hrPolicyVersions">>(
      "hrPolicyVersions",
      "by_orgId_capability_effectiveDate",
      [{ field: "capability", value: "PAYSLIPS" }],
    )
    .first();
  return rules !== null;
}
