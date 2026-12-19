import { defineTable } from "convex/server";
import { v } from "convex/values";
import { byOrg, tenantFields } from "../../lib/tenantTable";

export const payrollRunStatus = v.union(
  v.literal("DRAFT"),
  v.literal("CALCULATED"),
  v.literal("CONFIRMED"),
  v.literal("PAID"),
  v.literal("CANCELLED"),
);

export const hrPayrollTables = {
  hrPayrollRuns: defineTable(
    tenantFields({
      status: payrollRunStatus,
      payMonth: v.string(),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
    }),
  ).index("by_orgId_payMonth", byOrg("payMonth")),
};
