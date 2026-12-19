import { defineTable } from "convex/server";
import { v } from "convex/values";
import { byOrg, tenantFields } from "../../lib/tenantTable";

const audit = {
  version: v.number(),
  updatedAt: v.number(),
  updatedByUserId: v.id("users"),
};
export const expenseCategoryFields = {
  name: v.string(),
  nameEn: v.optional(v.string()),
  /** Reimbursing a business cost is not income; a benefit may be. */
  taxable: v.boolean(),
  maxPerLineSatang: v.optional(v.number()),
  receiptRequired: v.boolean(),
  active: v.boolean(),
};
export const advanceSettingFields = {
  enabled: v.boolean(),
  /** Most an employee may owe at once, including the new request. */
  maxAmountSatang: v.optional(v.number()),
  /** The same cap as a share of a monthly salary; 5000 = 50%. */
  maxSalaryBasisPoints: v.optional(v.number()),
  /** The same cap for daily-paid staff, in days of wages. */
  maxDailyWageDays: v.optional(v.number()),
  maxInstallments: v.number(),
  /** How many months ahead the first deduction may be. */
  maxMonthsAhead: v.number(),
  minWorkedDays: v.number(),
  approvalDocumentRequired: v.boolean(),
};

export const hrExpenseTables = {
  hrExpenseCategories: defineTable(
    tenantFields({ ...expenseCategoryFields, nameKey: v.string(), ...audit }),
  ).index("by_orgId_nameKey", byOrg("nameKey")),
  hrAdvanceSettings: defineTable(
    tenantFields({ ...advanceSettingFields, ...audit }),
  ).index("by_orgId", byOrg()),
  /** Money handed over outside payroll, one row per approved request. */
  hrClaimPayments: defineTable(
    tenantFields({
      requestId: v.id("hrRequests"),
      employeeId: v.id("hrEmployees"),
      kind: v.union(v.literal("EXPENSE"), v.literal("ADVANCE")),
      amountSatang: v.number(),
      paidDate: v.string(),
      reference: v.string(),
      status: v.union(v.literal("PAID"), v.literal("VOID")),
      recordedByUserId: v.id("users"),
      recordedAt: v.number(),
      voidReason: v.optional(v.string()),
      /** Why the advance repayments payroll had not deducted were stopped. */
      repaymentsStoppedReason: v.optional(v.string()),
    }),
  )
    .index("by_orgId_requestId", byOrg("requestId"))
    .index("by_orgId_kind_paidDate", byOrg("kind", "paidDate")),
  /** A sum an employee repays from salary in monthly parts. */
  hrInstallmentPlans: defineTable(
    tenantFields({
      employeeId: v.id("hrEmployees"),
      warehouseId: v.id("warehouses"),
      title: v.string(),
      totalSatang: v.number(),
      installments: v.number(),
      firstPayMonth: v.string(),
      /** How the employee agreed in writing to the deduction. */
      consentReference: v.string(),
      status: v.union(v.literal("ACTIVE"), v.literal("CANCELLED")),
      cancelReason: v.optional(v.string()),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      ...audit,
    }),
  )
    .index("by_orgId_employeeId_createdAt", byOrg("employeeId", "createdAt"))
    .index("by_orgId_status_createdAt", byOrg("status", "createdAt")),
};
