import { defineTable } from "convex/server";
import { v } from "convex/values";
import { byOrg, tenantFields } from "../../lib/tenantTable";

/*
 * Calculated payroll. Amounts are integer satang and rates integer basis
 * points. Salary figures live only here: never copy one into an audit
 * change, a log or a list that opens without a payroll permission.
 */

export const payrollRunStatus = v.union(
  v.literal("DRAFT"),
  v.literal("CALCULATED"),
  v.literal("CONFIRMED"),
  v.literal("PAID"),
  v.literal("CANCELLED"),
);
export const payTypeValidator = v.union(
  v.literal("MONTHLY"),
  v.literal("DAILY"),
);
export const directionValidator = v.union(
  v.literal("EARNING"),
  v.literal("DEDUCTION"),
);
const runTotals = v.object({
  employees: v.number(),
  blocked: v.number(),
  warned: v.number(),
  paid: v.number(),
  earnings: v.number(),
  deductions: v.number(),
  net: v.number(),
  tax: v.number(),
  ssoEmployee: v.number(),
  ssoEmployer: v.number(),
  pvdEmployee: v.number(),
  pvdEmployer: v.number(),
});
const lineCategory = v.union(
  v.literal("SALARY"),
  v.literal("OVERTIME"),
  v.literal("ITEM"),
  v.literal("ADJUSTMENT"),
  v.literal("UNPAID"),
  v.literal("SSO"),
  v.literal("TAX"),
  v.literal("PVD"),
);
/** Dates a monthly amount is worked out over; see `PayDays` in the model. */
const payDays = {
  from: v.string(),
  to: v.string(),
  /** Where a pay of the usual length would begin; absent: on `from`. */
  usualFrom: v.optional(v.string()),
};
const versioned = {
  version: v.number(),
  createdAt: v.number(),
  createdByUserId: v.id("users"),
  updatedAt: v.number(),
  updatedByUserId: v.id("users"),
};

export const payrollSettingsFields = {
  frequency: v.union(v.literal("ONCE"), v.literal("TWICE")),
  /** Last day of the pay range; 31 is the calendar month end. */
  cutOffDay: v.number(),
  midCutOffDay: v.optional(v.number()),
  payDate: v.union(
    v.object({
      rule: v.union(v.literal("LAST_DAY"), v.literal("LAST_WORKING_DAY")),
    }),
    v.object({
      rule: v.union(v.literal("DAY_THIS_MONTH"), v.literal("DAY_NEXT_MONTH")),
      day: v.number(),
    }),
  ),
  /** Divisors that turn a monthly salary into a day and an hour. */
  monthDays: v.number(),
  hoursPerDay: v.number(),
  /** The person who confirms may not be the one who calculated. */
  requireSeparateApprover: v.boolean(),
  /** When an employee may open the payslip. */
  payslipRelease: v.union(v.literal("CONFIRMED"), v.literal("PAID")),
  pvdEmployeeBasisPoints: v.number(),
  pvdEmployerBasisPoints: v.number(),
};

export const payrollProfileFields = {
  tax: v.union(
    v.object({
      mode: v.literal("AUTOMATIC"),
      /** Personal and other allowances for the year, in total. */
      allowancesSatang: v.optional(v.number()),
    }),
    v.object({ mode: v.literal("FIXED"), amountSatang: v.number() }),
    v.object({ mode: v.literal("NONE") }),
  ),
  ssoMember: v.boolean(),
  ssoNumber: v.optional(v.string()),
  /** Pay before this system in one tax year: an earlier employer or payroll. */
  opening: v.optional(
    v.object({
      taxYear: v.string(),
      incomeSatang: v.number(),
      taxSatang: v.number(),
      ssoSatang: v.number(),
      pvdSatang: v.number(),
    }),
  ),
};
export const providentFields = {
  memberNumber: v.optional(v.string()),
  joinDate: v.string(),
  leaveDate: v.optional(v.string()),
  /** Absent: the company rate. */
  employeeBasisPoints: v.optional(v.number()),
  employerBasisPoints: v.optional(v.number()),
  openingEmployeeSatang: v.number(),
  openingEmployerSatang: v.number(),
};
export const payItemFields = {
  code: v.string(),
  name: v.string(),
  direction: directionValidator,
  amountSatang: v.number(),
  /** Absent: every pay month. Present: that month only. */
  payMonth: v.optional(v.string()),
  taxable: v.boolean(),
  ssoWage: v.boolean(),
  /** Diligence allowance: dropped when a frozen day is late or absent. */
  perfectAttendance: v.boolean(),
  eligibility: v.union(v.literal("ALL"), v.literal("CHOSEN")),
  active: v.boolean(),
  /** Paid whole in a part month; absent prorates by employed days. */
  fullMonth: v.optional(v.boolean()),
};
export const payBatchFields = {
  kind: v.union(
    v.literal("BONUS"),
    v.literal("COMMISSION"),
    v.literal("ONE_OFF"),
  ),
  direction: directionValidator,
  payMonth: v.string(),
  label: v.string(),
  taxable: v.boolean(),
  ssoWage: v.boolean(),
};

export const hrPayrollTables = {
  hrPayrollSettings: defineTable(
    tenantFields({ ...payrollSettingsFields, ...versioned }),
  ).index("by_orgId", byOrg()),
  /** Effective-dated salary history; the latest date on or before applies. */
  hrSalaries: defineTable(
    tenantFields({
      employeeId: v.id("hrEmployees"),
      effectiveDate: v.string(),
      payType: payTypeValidator,
      amountSatang: v.number(),
      reason: v.string(),
      ...versioned,
    }),
  ).index(
    "by_orgId_employeeId_effectiveDate",
    byOrg("employeeId", "effectiveDate"),
  ),
  hrPayrollProfiles: defineTable(
    tenantFields({
      employeeId: v.id("hrEmployees"),
      ...payrollProfileFields,
      ...versioned,
    }),
  ).index("by_orgId_employeeId", byOrg("employeeId")),
  hrProvidentMembers: defineTable(
    tenantFields({
      employeeId: v.id("hrEmployees"),
      ...providentFields,
      ...versioned,
    }),
  ).index("by_orgId_employeeId", byOrg("employeeId")),
  hrPayItems: defineTable(
    tenantFields({ ...payItemFields, ...versioned }),
  ).index("by_orgId_code", byOrg("code")),
  /** Who a CHOSEN item applies to, with an optional amount of their own. */
  hrPayItemEmployees: defineTable(
    tenantFields({
      itemId: v.id("hrPayItems"),
      employeeId: v.id("hrEmployees"),
      amountSatang: v.optional(v.number()),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_itemId_employeeId", byOrg("itemId", "employeeId"))
    .index("by_orgId_employeeId", byOrg("employeeId")),
  hrPayrollRuns: defineTable(
    tenantFields({
      number: v.string(),
      /** SUPPLEMENTARY pays waiting one-offs only: no salary or attendance. */
      kind: v.union(v.literal("REGULAR"), v.literal("SUPPLEMENTARY")),
      status: payrollRunStatus,
      payMonth: v.string(),
      payType: v.union(
        v.literal("MONTHLY"),
        v.literal("DAILY"),
        v.literal("ALL"),
      ),
      /** 1-based half of a twice-monthly pay month. */
      part: v.number(),
      parts: v.number(),
      ...payDays,
      /** The whole pay month, of which a half is a part. */
      month: v.optional(v.object(payDays)),
      /** Somebody gave these dates; no other run or setting moves them. */
      ownDates: v.optional(v.boolean()),
      payDate: v.string(),
      /** Somebody set the pay day; the settings no longer move it. */
      ownPayDate: v.optional(v.boolean()),
      /** Only these employees; absent means everyone the run covers. */
      employeeIds: v.optional(v.array(v.id("hrEmployees"))),
      excludedEmployeeIds: v.array(v.id("hrEmployees")),
      totals: runTotals,
      /** Present only while a staged calculation, confirm or release runs. */
      work: v.optional(
        v.object({
          kind: v.union(
            v.literal("CALCULATING"),
            v.literal("CONFIRMING"),
            v.literal("RELEASING"),
            v.literal("PUBLISHING"),
          ),
          /** Advances on every applied chunk; a stale step is refused. */
          step: v.number(),
          cursor: v.optional(v.string()),
          actorUserId: v.id("users"),
          /** What a confirm has counted from the rows so far. */
          totals: v.optional(runTotals),
        }),
      ),
      /** Calculations begun so far; each row carries the one that wrote it. */
      calculations: v.optional(v.number()),
      /** People the run does not pay who still owe one-off deductions. */
      notices: v.optional(
        v.array(
          v.object({
            employeeId: v.id("hrEmployees"),
            employeeCode: v.string(),
            code: v.literal("UNRECOVERED_BALANCE"),
            amountSatang: v.number(),
          }),
        ),
      ),
      /** People beyond those kept in `notices`. */
      noticesMore: v.optional(v.number()),
      /** Against last month's pay; absent when there is no such month here. */
      changes: v.optional(
        v.object({
          /** The pay month compared with. */
          since: v.string(),
          changed: v.number(),
          /** Paid then and not in this run. */
          gone: v.array(
            v.object({
              employeeId: v.id("hrEmployees"),
              code: v.string(),
              name: v.string(),
            }),
          ),
          /** People beyond those kept in `gone`. */
          goneMore: v.optional(v.number()),
        }),
      ),
      /** Paid for days after their last one, entered too late; no amount. */
      paidPastEnd: v.optional(
        v.object({
          people: v.array(
            v.object({
              employeeId: v.id("hrEmployees"),
              code: v.string(),
              name: v.string(),
              days: v.number(),
            }),
          ),
          /** People beyond those kept in `people`. */
          more: v.number(),
        }),
      ),
      /** How many rows carry each warning; no name and no amount. */
      cautions: v.optional(
        v.array(v.object({ code: v.string(), people: v.number() })),
      ),
      /** Why the last confirm was discarded. */
      failure: v.optional(
        v.object({
          code: v.string(),
          employeeId: v.optional(v.id("hrEmployees")),
          at: v.number(),
        }),
      ),
      reopenReason: v.optional(v.string()),
      /** Why an approver gave the run back; gone once it is calculated again. */
      sentBack: v.optional(
        v.object({
          reason: v.string(),
          at: v.number(),
          byUserId: v.id("users"),
        }),
      ),
      calculatedAt: v.optional(v.number()),
      calculatedByUserId: v.optional(v.id("users")),
      confirmedAt: v.optional(v.number()),
      confirmedByUserId: v.optional(v.id("users")),
      paidAt: v.optional(v.number()),
      ...versioned,
    }),
  )
    .index("by_orgId_payMonth", byOrg("payMonth"))
    .index("by_orgId_status_payMonth", byOrg("status", "payMonth")),
  /** One employee's frozen pay in one run. */
  hrPayrollRows: defineTable(
    tenantFields({
      runId: v.id("hrPayrollRuns"),
      kind: v.union(v.literal("REGULAR"), v.literal("SUPPLEMENTARY")),
      /** The final pay of a leaver, before the last half of the month. */
      final: v.optional(v.boolean()),
      employeeId: v.id("hrEmployees"),
      employeeCode: v.string(),
      employeeName: v.string(),
      warehouseId: v.id("warehouses"),
      departmentId: v.optional(v.id("hrDepartments")),
      payMonth: v.string(),
      payDate: v.string(),
      /** Month and year of the pay date: tax follows payment, not work. */
      payDateMonth: v.string(),
      taxYear: v.string(),
      from: v.string(),
      to: v.string(),
      /**
       * The last day it pays for: `to`, or the last day of employment as it
       * was known then. Absent on a supplementary row and on older ones.
       */
      paidTo: v.optional(v.string()),
      salaries: v.array(
        v.object({
          effectiveDate: v.string(),
          payType: payTypeValidator,
          amountSatang: v.number(),
        }),
      ),
      periodVersionIds: v.array(v.id("hrPeriodVersions")),
      overtimeIds: v.array(v.id("hrOvertimeEntries")),
      adjustmentIds: v.array(v.id("hrPayAdjustments")),
      lines: v.array(
        v.object({
          category: lineCategory,
          code: v.string(),
          label: v.string(),
          direction: directionValidator,
          amountSatang: v.number(),
          note: v.string(),
          /** How much of it: overtime minutes, or the days that count. */
          minutes: v.optional(v.number()),
          days: v.optional(v.number()),
          sourceId: v.optional(v.string()),
        }),
      ),
      issues: v.array(v.string()),
      warnings: v.array(v.string()),
      /** Who the check looks at. In this order, the index lists them first. */
      attention: v.optional(
        v.union(v.literal("BLOCKED"), v.literal("CHANGED"), v.literal("SAME")),
      ),
      /** What is different from last month's pay. */
      change: v.optional(
        v.object({
          /** Absent for a first pay. */
          netBefore: v.optional(v.number()),
          /** The line that moved most. */
          cause: v.optional(
            v.object({ category: lineCategory, label: v.string() }),
          ),
          startedOn: v.optional(v.string()),
          leftOn: v.optional(v.string()),
        }),
      ),
      earnings: v.number(),
      deductions: v.number(),
      net: v.number(),
      taxableIncome: v.number(),
      tax: v.number(),
      ssoWage: v.number(),
      ssoEmployee: v.number(),
      ssoEmployer: v.number(),
      pvdEmployee: v.number(),
      pvdEmployer: v.number(),
      /** Deductions due that this pay could not cover; they wait. */
      unrecoveredSatang: v.optional(v.number()),
      /** Hash of every input and result, re-checked by the confirm. */
      fingerprint: v.string(),
      /** The calculation that wrote the row: its run's `calculations`. */
      calculation: v.optional(v.number()),
      /** Confirmed: inputs consumed and counted in year-to-date totals. */
      posted: v.boolean(),
      payment: v.object({
        status: v.union(
          v.literal("UNPAID"),
          v.literal("PAID"),
          v.literal("FAILED"),
        ),
        attempts: v.number(),
        at: v.optional(v.number()),
        byUserId: v.optional(v.id("users")),
        method: v.optional(v.union(v.literal("BANK"), v.literal("CASH"))),
        reference: v.optional(v.string()),
        reason: v.optional(v.string()),
      }),
      releasedAt: v.optional(v.number()),
      /**
       * Every bank file this person stands in, the last one at the end; absent
       * for cash and the like.
       */
      bankFileIds: v.optional(v.array(v.id("hrBankFiles"))),
      /** Only the last of them, on rows from before all were kept. */
      bankFileId: v.optional(v.id("hrBankFiles")),
      /** An account changed after the approval was approved again then. */
      accountApprovedAt: v.optional(v.number()),
      accountApprovedByUserId: v.optional(v.id("users")),
    }),
  )
    .index("by_orgId_runId_employeeCode", byOrg("runId", "employeeCode"))
    .index("by_orgId_runId_employeeId", byOrg("runId", "employeeId"))
    .index(
      "by_orgId_runId_attention_employeeCode",
      byOrg("runId", "attention", "employeeCode"),
    )
    .index("by_orgId_employeeId_posted_to", byOrg("employeeId", "posted", "to"))
    .index(
      "by_orgId_employeeId_posted_taxYear",
      byOrg("employeeId", "posted", "taxYear"),
    )
    .index(
      "by_orgId_employeeId_posted_payMonth",
      byOrg("employeeId", "posted", "payMonth"),
    )
    .index("by_orgId_employeeId_releasedAt", byOrg("employeeId", "releasedAt"))
    .index(
      "by_orgId_posted_payMonth_employeeId",
      byOrg("posted", "payMonth", "employeeId"),
    )
    .index(
      "by_orgId_posted_payDateMonth_employeeId",
      byOrg("posted", "payDateMonth", "employeeId"),
    )
    .index(
      "by_orgId_posted_taxYear_employeeId",
      byOrg("posted", "taxYear", "employeeId"),
    ),
  /**
   * Employed days no approved run paid, found by the run that names them.
   * That run waits until somebody has said what becomes of each.
   */
  hrUnpaidDays: defineTable(
    tenantFields({
      runId: v.id("hrPayrollRuns"),
      employeeId: v.id("hrEmployees"),
      employeeCode: v.string(),
      employeeName: v.string(),
      /** The first and the last of the days, and how many there are. */
      from: v.string(),
      to: v.string(),
      days: v.number(),
      /** HERE: this run pays them. NOTHING: no pay is owed for them. */
      status: v.union(
        v.literal("OPEN"),
        v.literal("HERE"),
        v.literal("NOTHING"),
      ),
      reason: v.optional(v.string()),
      decidedAt: v.optional(v.number()),
      decidedByUserId: v.optional(v.id("users")),
    }),
  )
    .index("by_orgId_runId_employeeCode", byOrg("runId", "employeeCode"))
    .index("by_orgId_runId_employeeId", byOrg("runId", "employeeId"))
    .index("by_orgId_runId_status", byOrg("runId", "status"))
    .index(
      "by_orgId_employeeId_status_to",
      byOrg("employeeId", "status", "to"),
    ),
  /**
   * Bank files made from an approved run. A file somebody has may still be
   * paid, so opening the run again needs their word that the bank did not pay
   * it, which stays here with the file.
   */
  hrBankFiles: defineTable(
    tenantFields({
      runId: v.id("hrPayrollRuns"),
      madeAt: v.number(),
      madeByUserId: v.id("users"),
      people: v.number(),
      /** The requests that asked for its parts, to answer one again. */
      requestIds: v.optional(v.array(v.string())),
      /** The code its next part starts after, while it is not whole. */
      next: v.optional(v.string()),
      withdrawn: v.optional(
        v.object({
          at: v.number(),
          byUserId: v.id("users"),
          reason: v.string(),
        }),
      ),
    }),
  ).index("by_orgId_runId_madeAt", byOrg("runId", "madeAt")),
  /** Bonus, commission or other one-off pay for many people, approved once. */
  hrPayBatches: defineTable(
    tenantFields({
      ...payBatchFields,
      status: v.union(
        v.literal("PENDING"),
        v.literal("APPROVED"),
        v.literal("REJECTED"),
        v.literal("CANCELLED"),
      ),
      employees: v.number(),
      totalSatang: v.number(),
      decidedAt: v.optional(v.number()),
      decidedByUserId: v.optional(v.id("users")),
      decisionReason: v.optional(v.string()),
      ...versioned,
    }),
  )
    .index("by_orgId_status_payMonth", byOrg("status", "payMonth"))
    .index("by_orgId_payMonth", byOrg("payMonth")),
  hrPayBatchLines: defineTable(
    tenantFields({
      batchId: v.id("hrPayBatches"),
      employeeId: v.id("hrEmployees"),
      amountSatang: v.number(),
      /** Months of salary in basis points, when entered that way. */
      salaryBasisPoints: v.optional(v.number()),
      note: v.optional(v.string()),
    }),
  ).index("by_orgId_batchId_employeeId", byOrg("batchId", "employeeId")),
};
