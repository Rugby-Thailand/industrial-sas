import { defineTable } from "convex/server";
import { v } from "convex/values";
import { byOrg, tenantFields } from "../../lib/tenantTable";

export const hrExpenseTables = {
  hrExpenseCategories: defineTable(
    tenantFields({
      name: v.string(),
      nameEn: v.optional(v.string()),
      nameKey: v.string(),
      /** Reimbursing a business cost is not income; a benefit may be. */
      taxable: v.boolean(),
      maxPerLineSatang: v.optional(v.number()),
      receiptRequired: v.boolean(),
      active: v.boolean(),
      version: v.number(),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  ).index("by_orgId_nameKey", byOrg("nameKey")),
};
