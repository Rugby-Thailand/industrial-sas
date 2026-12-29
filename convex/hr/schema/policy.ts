import { defineTable } from "convex/server";
import { v, type Infer } from "convex/values";
import { byOrg, tenantFields } from "../../lib/tenantTable";
import type {
  LeaveType,
  PolicyCapability,
  PolicyConfig,
} from "../../model/hr/policy";
import type { WorkRules } from "../../model/hr/workRules";
import { requestStepValidator } from "./requests";
import { rosterProvenance, shiftOptions } from "./roster";

/*
 * Stored and argument validators for HR policy and leave records. The pure
 * rules over these values (`validatePolicy`, `validateWorkRules`, leave
 * periods and grants) live in `convex/model/hr`, which the UI also imports.
 */

export const capabilityValidator = v.union(
  v.literal("LEAVE"),
  v.literal("ANNOUNCEMENTS"),
  v.literal("PAYSLIPS"),
);
const attendanceRulesValidator = v.object({
  lateAfterMinutes: v.optional(v.number()),
  veryLateAfterMinutes: v.optional(v.number()),
  absentAfterMinutes: v.optional(v.number()),
  excludeGraceMinutesFromLate: v.optional(v.boolean()),
});
const overtimeRulesValidator = v.object({
  automaticCalculation: v.optional(v.boolean()),
  beforeShiftStartMinutes: v.optional(v.number()),
  afterShiftEndMinutes: v.optional(v.number()),
  minimumMinutes: v.optional(v.number()),
  maximumOutsideShiftMinutes: v.optional(v.number()),
  rounding: v.optional(
    v.object({ direction: v.literal("DOWN"), intervalMinutes: v.number() }),
  ),
  eligibility: v.optional(
    v.object({
      requirePassedProbation: v.optional(v.boolean()),
      minimumTenureDays: v.optional(v.number()),
      excludedGroupKeys: v.optional(v.array(v.string())),
    }),
  ),
});
/** Inert slice-02 settings; see `convex/model/hr/workRules.ts`. */
const workRulesValidator = v.object({
  attendance: v.optional(attendanceRulesValidator),
  overtime: v.optional(overtimeRulesValidator),
});
export const policyConfigValidator = v.object({
  annualDays: v.number(),
  firstYearAnnualDays: v.number(),
  sickPaidDays: v.number(),
  personalDays: v.number(),
  maternityDays: v.number(),
  maternityPaidDays: v.number(),
  spouseDays: v.number(),
  newbornCareDays: v.number(),
  newbornCarePayPercent: v.number(),
  militaryPaidDays: v.number(),
  announcementAudience: v.union(v.literal("ORGANIZATION"), v.literal("SITE")),
  announcementAcknowledgment: v.boolean(),
  verificationMinutes: v.number(),
  downloadSeconds: v.number(),
  requireFileHash: v.boolean(),
  hashAlgorithm: v.literal("SHA256"),
  /** LEAVE capability only; `validatePolicyCapability` enforces that. */
  workRules: v.optional(workRulesValidator),
});
export const leaveTypeValidator = v.union(
  v.literal("ANNUAL"),
  v.literal("SICK"),
  v.literal("PERSONAL"),
  v.literal("MATERNITY"),
  v.literal("SPOUSE"),
  v.literal("NEWBORN_CARE"),
  v.literal("STERILIZATION"),
  v.literal("MILITARY"),
  v.literal("TRAINING"),
  v.literal("UNPAID_PERSONAL"),
  v.literal("UNPAID_SICK"),
  v.literal("UNPAID_MATERNITY"),
  v.literal("ORDINATION"),
);

// The validators and the pure rules' types live in different layers, so a
// field added to one must fail compilation until it is added to the other.
type Assert<Condition extends true> = Condition;
type SameKeys<A, B> = [keyof A] extends [keyof B]
  ? [keyof B] extends [keyof A]
    ? true
    : false
  : false;
type Equal<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
export type PolicyValidatorsMatchRules = [
  Assert<Equal<Infer<typeof capabilityValidator>, PolicyCapability>>,
  Assert<Equal<Infer<typeof leaveTypeValidator>, LeaveType>>,
  Assert<
    Infer<typeof policyConfigValidator> extends PolicyConfig ? true : false
  >,
  Assert<SameKeys<Infer<typeof policyConfigValidator>, PolicyConfig>>,
  Assert<SameKeys<Infer<typeof workRulesValidator>, WorkRules>>,
  Assert<
    SameKeys<
      NonNullable<Infer<typeof workRulesValidator>["overtime"]>,
      NonNullable<WorkRules["overtime"]>
    >
  >,
  Assert<
    SameKeys<
      NonNullable<Infer<typeof workRulesValidator>["attendance"]>,
      NonNullable<WorkRules["attendance"]>
    >
  >,
];
const history = v.object({
  action: v.string(),
  at: v.number(),
  actorUserId: v.id("users"),
  reason: v.optional(v.string()),
});
const requestFields = {
  employeeId: v.id("hrEmployees"),
  warehouseId: v.id("warehouses"),
  type: leaveTypeValidator,
  from: v.string(),
  to: v.string(),
  dates: v.array(v.string()),
  days: v.number(),
  paidDays: v.number(),
  payPercent: v.number(),
  reason: v.string(),
  evidence: v.optional(v.string()),
  eventDate: v.optional(v.string()),
  /** Hourly leave on one date; absent means whole days. */
  partial: v.optional(
    v.object({
      startTime: v.string(),
      endTime: v.string(),
      endsNextDay: v.boolean(),
      minutes: v.number(),
    }),
  ),
  attachmentIds: v.optional(v.array(v.id("hrAttachments"))),
  /** A medical certificate promised later, until it is uploaded. */
  certificate: v.optional(
    v.union(v.literal("DEFERRED"), v.literal("PROVIDED")),
  ),
  /** Set when the organization configured a leave approval flow. */
  steps: v.optional(v.array(requestStepValidator)),
  currentStep: v.optional(v.number()),
  policyVersionId: v.id("hrPolicyVersions"),
  policyConfig: policyConfigValidator,
  accountId: v.optional(v.id("hrLeaveAccounts")),
  daySnapshots: v.array(
    v.object({
      date: v.string(),
      dayId: v.optional(v.id("hrAttendanceDays")),
      revision: v.number(),
      scheduled: v.boolean(),
      plan: v.object({
        kind: v.union(v.literal("SCHEDULED"), v.literal("NONWORKING")),
        breakMinutes: v.number(),
        startAt: v.optional(v.number()),
        endAt: v.optional(v.number()),
        startTime: v.optional(v.string()),
        endTime: v.optional(v.string()),
        endsNextDay: v.optional(v.boolean()),
        reason: v.optional(v.string()),
        holidayName: v.optional(v.string()),
        options: v.optional(shiftOptions),
        roster: v.optional(rosterProvenance),
      }),
      holidayName: v.optional(v.string()),
    }),
  ),
  status: v.union(
    v.literal("PENDING"),
    v.literal("APPROVED"),
    v.literal("RETURNED"),
    v.literal("REJECTED"),
    v.literal("WITHDRAWN"),
    v.literal("CANCELLATION_REQUESTED"),
    v.literal("CANCELLED"),
  ),
  version: v.number(),
  history: v.array(history),
  submittedAt: v.number(),
  updatedAt: v.number(),
  attendanceRevisions: v.optional(
    v.array(v.object({ date: v.string(), revision: v.number() })),
  ),
};
export const hrPolicyTables = {
  hrLeaveRequestRevisions: defineTable(
    tenantFields({
      leaveRequestId: v.id("hrLeaveRequests"),
      version: v.number(),
      snapshot: v.object(requestFields),
      archivedAt: v.number(),
      archivedByUserId: v.id("users"),
    }),
  ).index(
    "by_orgId_leaveRequestId_version",
    byOrg("leaveRequestId", "version"),
  ),
  hrLeaveDayClaims: defineTable(
    tenantFields({
      employeeId: v.id("hrEmployees"),
      businessDate: v.string(),
      leaveRequestId: v.id("hrLeaveRequests"),
    }),
  ).index(
    "by_orgId_employeeId_businessDate",
    byOrg("employeeId", "businessDate"),
  ),
  hrPolicyDrafts: defineTable(
    tenantFields({
      capability: capabilityValidator,
      config: policyConfigValidator,
      effectiveDate: v.string(),
      version: v.number(),
      preset: v.string(),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  ).index("by_orgId_capability", byOrg("capability")),
  hrPolicyVersions: defineTable(
    tenantFields({
      capability: capabilityValidator,
      config: policyConfigValidator,
      effectiveDate: v.string(),
      version: v.number(),
      draftVersion: v.number(),
      preset: v.string(),
      coverageConfirmed: v.boolean(),
      existingBenefitsReviewed: v.boolean(),
      /** When it was last saved; the next save names it. */
      activatedAt: v.number(),
      activatedByUserId: v.id("users"),
      /** News only: from this date it is switched off. */
      off: v.optional(v.literal(true)),
    }),
  ).index(
    "by_orgId_capability_effectiveDate",
    byOrg("capability", "effectiveDate"),
  ),
  /**
   * What somebody had used before the app counted leave, once HR has looked. A
   * type without a number has not been looked at, which is not the same as 0.
   */
  hrLeaveStarts: defineTable(
    tenantFields({
      employeeId: v.id("hrEmployees"),
      /** The first day the app counts, as it was when HR looked. */
      before: v.string(),
      used: v.object({
        ANNUAL: v.optional(v.number()),
        SICK: v.optional(v.number()),
        PERSONAL: v.optional(v.number()),
      }),
      /** Sick days of those that were paid. */
      sickPaid: v.optional(v.number()),
      /** Annual days still there from earlier years. */
      brought: v.optional(v.number()),
      version: v.number(),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  ).index("by_orgId_employeeId", byOrg("employeeId")),
  hrLeaveAccounts: defineTable(
    tenantFields({
      employeeId: v.id("hrEmployees"),
      warehouseId: v.id("warehouses"),
      type: leaveTypeValidator,
      periodStart: v.string(),
      periodEnd: v.string(),
      granted: v.number(),
      baseGrant: v.optional(v.number()),
      // Scheduled benefit levels preserve what an earlier leave date may use.
      benefitSchedule: v.optional(
        v.array(v.object({ from: v.string(), base: v.number() })),
      ),
      rolloverPending: v.optional(v.boolean()),
      /** Opened by the leave rules, not from a balance HR typed. */
      fromRule: v.optional(v.literal(true)),
      used: v.number(),
      reserved: v.number(),
      paidUsed: v.number(),
      paidReserved: v.number(),
      asOf: v.string(),
      sourceReference: v.string(),
      version: v.number(),
      reconciledByUserId: v.id("users"),
      reconciledAt: v.number(),
    }),
  ).index(
    "by_orgId_employeeId_type_periodStart",
    byOrg("employeeId", "type", "periodStart"),
  ),
  hrLeaveLedger: defineTable(
    tenantFields({
      accountId: v.id("hrLeaveAccounts"),
      employeeId: v.id("hrEmployees"),
      leaveRequestId: v.optional(v.id("hrLeaveRequests")),
      leaveRequestVersion: v.optional(v.number()),
      kind: v.union(
        v.literal("OPENING"),
        v.literal("RESERVE"),
        v.literal("RELEASE"),
        v.literal("CONSUME"),
        v.literal("RESTORE"),
        v.literal("CARRYOVER"),
        v.literal("POLICY_GRANT"),
      ),
      grantedDelta: v.number(),
      usedDelta: v.number(),
      reservedDelta: v.number(),
      paidUsedDelta: v.number(),
      paidReservedDelta: v.number(),
      at: v.number(),
      actorUserId: v.id("users"),
      reason: v.string(),
    }),
  ).index("by_orgId_accountId_kind", byOrg("accountId", "kind")),
  hrLeaveRequests: defineTable(tenantFields(requestFields))
    .index(
      "by_orgId_warehouseId_status_from",
      byOrg("warehouseId", "status", "from"),
    )
    .index(
      "by_orgId_employeeId_submittedAt",
      byOrg("employeeId", "submittedAt"),
    )
    .index("by_orgId_status_submittedAt", byOrg("status", "submittedAt"))
    .index(
      "by_orgId_employeeId_type_eventDate",
      byOrg("employeeId", "type", "eventDate"),
    ),
};
