import { defineTable } from "convex/server";
import { v } from "convex/values";
import { byOrg, tenantFields } from "../../lib/tenantTable";
import { separationType } from "./employeeProfile";
import { employmentType } from "./org";

const audit = {
  version: v.number(),
  createdAt: v.number(),
  createdByUserId: v.id("users"),
  updatedAt: v.number(),
  updatedByUserId: v.id("users"),
};

export const peoplePolicyFields = {
  /** Days after the start date; used when an employee has no own date. */
  probationDays: v.number(),
  maleRetirementAge: v.number(),
  femaleRetirementAge: v.number(),
  /** Age at which HR reviews Social Security membership. */
  socialSecurityAge: v.number(),
  /** Days ahead that due lists and document reminders look. */
  noticeDays: v.number(),
  /** Days after the last working day a leaver may still open HR. */
  leaverAccessDays: v.number(),
  /**
   * The first last working day whose leaver loses HR roles automatically.
   * Absent means the daily job never ends anyone's HR access.
   */
  leaverAccessFrom: v.optional(v.string()),
};

export const documentTypeValidator = v.union(
  v.literal("ID_CARD"),
  v.literal("HOUSE_REGISTRATION"),
  v.literal("EMPLOYMENT_CONTRACT"),
  v.literal("PASSPORT"),
  v.literal("VISA"),
  v.literal("WORK_PERMIT"),
  v.literal("LICENCE"),
  v.literal("CERTIFICATE"),
  v.literal("MEDICAL"),
  v.literal("OTHER"),
);
export const documentFields = {
  type: documentTypeValidator,
  title: v.string(),
  issuedDate: v.optional(v.string()),
  expiresDate: v.optional(v.string()),
  note: v.optional(v.string()),
  attachmentIds: v.array(v.id("hrAttachments")),
  visibleToEmployee: v.boolean(),
};

/** Values a planned transfer or promotion sets; absent ones stay. */
export const assignmentChangeFields = {
  branchId: v.optional(v.id("hrBranches")),
  departmentId: v.optional(v.id("hrDepartments")),
  positionId: v.optional(v.id("hrPositions")),
  levelId: v.optional(v.id("hrPositionLevels")),
  supervisorUserId: v.optional(v.id("users")),
  employmentType: v.optional(employmentType),
  probationEndDate: v.optional(v.string()),
};
export const plannedChangeValidator = v.union(
  v.object({ kind: v.literal("CONFIRM_PROBATION") }),
  v.object({
    kind: v.literal("OFFBOARD"),
    separationType,
    reason: v.string(),
  }),
  v.object({ kind: v.literal("REINSTATE"), reason: v.string() }),
  v.object({ kind: v.literal("ASSIGNMENT"), ...assignmentChangeFields }),
);

export const warningLevelValidator = v.union(
  v.literal("VERBAL"),
  v.literal("WRITTEN"),
  v.literal("SUSPENSION"),
  v.literal("TERMINATION"),
  v.literal("OTHER"),
);
export const warningFields = {
  level: warningLevelValidator,
  incidentDate: v.string(),
  subject: v.string(),
  details: v.string(),
  witness: v.optional(v.string()),
  attachmentIds: v.array(v.id("hrAttachments")),
  /** The attendance range whose penalty points led to this letter. */
  penalty: v.optional(
    v.object({ from: v.string(), to: v.string(), points: v.number() }),
  ),
  suspension: v.optional(v.object({ from: v.string(), to: v.string() })),
};

export const hrPeopleTables = {
  /** One per organization; absent means the built-in defaults. */
  hrPeoplePolicies: defineTable(
    tenantFields({ ...peoplePolicyFields, ...audit }),
  ).index("by_orgId", byOrg()),
  hrEmployeeDocuments: defineTable(
    tenantFields({
      employeeId: v.id("hrEmployees"),
      warehouseId: v.id("warehouses"),
      ...documentFields,
      status: v.union(v.literal("ACTIVE"), v.literal("REMOVED")),
      ...audit,
    }),
  )
    .index("by_orgId_employeeId_status", byOrg("employeeId", "status"))
    .index("by_orgId_status_expiresDate", byOrg("status", "expiresDate")),
  /** Changes that take effect later; a daily job applies the due ones. */
  hrLifecycleSchedules: defineTable(
    tenantFields({
      employeeId: v.id("hrEmployees"),
      warehouseId: v.id("warehouses"),
      change: plannedChangeValidator,
      /** For OFFBOARD the last working day, applied the day after. */
      effectiveDate: v.string(),
      /** First date the job may apply it. */
      dueDate: v.string(),
      status: v.union(
        v.literal("SCHEDULED"),
        v.literal("APPLIED"),
        v.literal("FAILED"),
        v.literal("CANCELLED"),
      ),
      /** Why the last attempt was refused; kept for HR to resolve. */
      errorCode: v.optional(v.string()),
      appliedAt: v.optional(v.number()),
      /** Access ended although this leaving is not saved; done once. */
      accessEndedAt: v.optional(v.number()),
      /** The roles that went with it, to give back if they stay. */
      endedRoles: v.optional(
        v.array(v.union(v.literal("HR_EMPLOYEE"), v.literal("HR_SUPERVISOR"))),
      ),
      ...audit,
    }),
  )
    .index("by_orgId_employeeId_dueDate", byOrg("employeeId", "dueDate"))
    .index("by_orgId_status_dueDate", byOrg("status", "dueDate")),
  /** Unused annual leave paid out once per separation. */
  hrLeaveSettlements: defineTable(
    tenantFields({
      employeeId: v.id("hrEmployees"),
      warehouseId: v.id("warehouses"),
      lastWorkingDate: v.string(),
      accountId: v.id("hrLeaveAccounts"),
      days: v.number(),
      dailySatang: v.number(),
      amountSatang: v.number(),
      payMonth: v.string(),
      status: v.union(
        v.literal("PROPOSED"),
        v.literal("APPROVED"),
        v.literal("CANCELLED"),
      ),
      decidedAt: v.optional(v.number()),
      decidedByUserId: v.optional(v.id("users")),
      ...audit,
    }),
  )
    .index(
      "by_orgId_employeeId_lastWorkingDate",
      byOrg("employeeId", "lastWorkingDate"),
    )
    .index("by_orgId_status_createdAt", byOrg("status", "createdAt")),
  hrWarningLetters: defineTable(
    tenantFields({
      number: v.string(),
      employeeId: v.id("hrEmployees"),
      warehouseId: v.id("warehouses"),
      ...warningFields,
      issuedDate: v.string(),
      /** The last day the letter counts toward a repeat offence. */
      validUntil: v.string(),
      status: v.union(
        v.literal("ISSUED"),
        v.literal("ACKNOWLEDGED"),
        v.literal("CANCELLED"),
      ),
      acknowledgedAt: v.optional(v.number()),
      /** The employee's own statement; acknowledging is not agreeing. */
      employeeStatement: v.optional(v.string()),
      cancelledReason: v.optional(v.string()),
      ...audit,
    }),
  )
    .index("by_orgId_number", byOrg("number"))
    .index("by_orgId_employeeId_issuedDate", byOrg("employeeId", "issuedDate"))
    .index("by_orgId_issuedDate", byOrg("issuedDate")),
};
