/**
 * The payslip files at a glance, for whoever brings them in and may not read
 * payroll: which months were imported and how many people were sent theirs.
 * Counts only; the amounts in a file open through `payslips.importAmounts`.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import { queryWithOrg } from "../lib/tenantFunctions";
import { readBlocked } from "./payrollShared";

const IMPORTS = { table: "hrPayslipImports" } as const;
/** About a year of months, with a few that were imported again. */
const MAX_IMPORTS = 24;
const MAX_REPAYMENTS = 500;

export const overview = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: HR_PERMISSION.payslipsManage,
  target: IMPORTS,
  handler: async (ctx) => {
    const blocked = readBlocked(ctx);
    if (blocked) return blocked;
    const imports = await ctx.tenantDb
      .byIndex<Doc<"hrPayslipImports">>(IMPORTS.table, "by_orgId_createdAt")
      .take(MAX_IMPORTS, "desc");
    const owed = await ctx.tenantDb
      .byIndex<Doc<"hrPayAdjustments">>(
        "hrPayAdjustments",
        "by_orgId_kind_status",
        [
          { field: "kind", value: "ADVANCE_REPAYMENT" },
          { field: "status", value: "READY" },
        ],
      )
      .upTo(MAX_REPAYMENTS);
    return {
      ok: true as const,
      imports: imports
        .filter((batch) => batch.status !== "DISCARDED")
        .map((batch) => ({
          id: batch._id,
          from: batch.from,
          to: batch.to,
          sent: batch.status === "PUBLISHED",
          people: batch.rowCount,
        })),
      /** People who still have part of an advance to pay back. */
      advances: {
        people: new Set(owed.rows.map((row) => row.employeeId)).size,
        more: owed.rows.length === MAX_REPAYMENTS,
      },
    };
  },
});
