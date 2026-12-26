import { defineTable } from "convex/server";
import { v } from "convex/values";
import { byOrg, tenantFields } from "../../lib/tenantTable";

/** What kind of pay figure somebody opened. */
export const payViewKind = v.union(
  /** Salary, regular items, tax choices and the provident fund. */
  v.literal("SALARY"),
  /** Calculated pay of one month. */
  v.literal("PAYROLL"),
  /** Bonus, one-off pay and leave paid out on leaving. */
  v.literal("EXTRA"),
  /** Salary advances, instalments and claims paid outside payroll. */
  v.literal("ADVANCE"),
  /** A payroll or advance file. */
  v.literal("FILE"),
  /** An uploaded payslip. */
  v.literal("PAYSLIP"),
);

/**
 * Who opened whose pay, and when. Never an amount: this list is read by
 * people who may not see pay.
 */
export const hrPayViewTables = {
  hrPayViews: defineTable(
    tenantFields({
      viewerUserId: v.id("users"),
      employeeId: v.id("hrEmployees"),
      kind: payViewKind,
      viewedAt: v.number(),
    }),
  )
    .index(
      "by_orgId_viewerUserId_kind_viewedAt",
      byOrg("viewerUserId", "kind", "viewedAt"),
    )
    .index("by_orgId_employeeId_viewedAt", byOrg("employeeId", "viewedAt"))
    .index("by_orgId_viewedAt", byOrg("viewedAt")),
};
