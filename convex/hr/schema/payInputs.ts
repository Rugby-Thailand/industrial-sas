import { defineTable } from "convex/server";
import { v } from "convex/values";
import { byOrg, tenantFields } from "../../lib/tenantTable";

/*
 * The contract between time, requests and payroll. Producers (overtime,
 * expenses, advances, bonuses) write rows here; a payroll run is the only
 * consumer. A row a confirmed run consumed is locked: its producer must
 * refuse to change or void it.
 */

/** Daily facts frozen with a closed period row, for pay and reports. */
export const hrDayResult = v.object({
  classification: v.union(
    v.literal("ON_TIME"),
    v.literal("LATE"),
    v.literal("VERY_LATE"),
    v.literal("ABSENT"),
    v.literal("LEAVE"),
    v.literal("NONWORKING"),
  ),
  lateMinutes: v.number(),
  earlyLeaveMinutes: v.number(),
  penaltyPoints: v.number(),
  /** Paid share of a leave day: 0 unpaid, 100 full pay. */
  leavePayPercent: v.optional(v.number()),
  /** Leave minutes on the day; absent means the whole planned day. */
  leaveMinutes: v.optional(v.number()),
});

const consumption = {
  status: v.union(v.literal("READY"), v.literal("CONSUMED"), v.literal("VOID")),
  runId: v.optional(v.id("hrPayrollRuns")),
};

export const hrPayInputTables = {
  /** Payable overtime of one employee date, at an already resolved rate. */
  hrOvertimeEntries: defineTable(
    tenantFields({
      employeeId: v.id("hrEmployees"),
      warehouseId: v.id("warehouses"),
      businessDate: v.string(),
      rateClass: v.union(
        v.literal("WORKDAY_OT"),
        v.literal("HOLIDAY_WORK"),
        v.literal("HOLIDAY_OT"),
      ),
      /** 15000 = 1.5×. */
      multiplierBasisPoints: v.number(),
      /**
       * Weekly day-off work: the rate when the day is unpaid (a daily wage)
       * and when it is already paid (a monthly salary). Payroll chooses by
       * the salary in force on the date, so a back-dated pay type change
       * still prices the day correctly.
       */
      unpaidDayMultiplierBasisPoints: v.optional(v.number()),
      paidDayMultiplierBasisPoints: v.optional(v.number()),
      requestedMinutes: v.number(),
      actualMinutes: v.number(),
      payableMinutes: v.number(),
      source: v.union(v.literal("REQUEST"), v.literal("AUTOMATIC")),
      requestId: v.optional(v.id("hrRequests")),
      ...consumption,
      createdAt: v.number(),
      updatedAt: v.number(),
    }),
  )
    .index(
      "by_orgId_employeeId_businessDate",
      byOrg("employeeId", "businessDate"),
    )
    .index(
      "by_orgId_warehouseId_businessDate",
      byOrg("warehouseId", "businessDate"),
    )
    // Waiting overtime of one employee, including entries approved late.
    .index(
      "by_orgId_employeeId_status_businessDate",
      byOrg("employeeId", "status", "businessDate"),
    )
    .index("by_orgId_requestId", byOrg("requestId"))
    .index("by_orgId_runId", byOrg("runId"))
    // What one run paid one employee: the overtime report by run.
    .index("by_orgId_runId_employeeId", byOrg("runId", "employeeId")),
  /** One-off earnings and deductions waiting for a payroll month. */
  hrPayAdjustments: defineTable(
    tenantFields({
      employeeId: v.id("hrEmployees"),
      /** Payroll month, YYYY-MM. */
      payMonth: v.string(),
      direction: v.union(v.literal("EARNING"), v.literal("DEDUCTION")),
      kind: v.union(
        v.literal("BONUS"),
        v.literal("COMMISSION"),
        v.literal("ONE_OFF"),
        v.literal("EXPENSE"),
        v.literal("ADVANCE_REPAYMENT"),
        v.literal("INSTALLMENT"),
        v.literal("LEAVE_PAYOUT"),
      ),
      label: v.string(),
      amountSatang: v.number(),
      taxable: v.boolean(),
      /** Counts toward the Social Security wage base. */
      ssoWage: v.boolean(),
      sourceTable: v.string(),
      sourceId: v.string(),
      /** 1-based part of a split source, such as an advance repayment. */
      part: v.number(),
      ...consumption,
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
    }),
  )
    .index(
      "by_orgId_employeeId_status_payMonth",
      byOrg("employeeId", "status", "payMonth"),
    )
    .index(
      "by_orgId_sourceTable_sourceId_part",
      byOrg("sourceTable", "sourceId", "part"),
    )
    .index("by_orgId_runId", byOrg("runId"))
    .index("by_orgId_payMonth_kind", byOrg("payMonth", "kind"))
    .index("by_orgId_kind_status", byOrg("kind", "status")),
};
