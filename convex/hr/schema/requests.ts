import { defineTable } from "convex/server";
import { v, type Infer } from "convex/values";
import { byOrg, tenantFields } from "../../lib/tenantTable";
import { rosterShiftSnapshot } from "./rosterSnapshot";
import type {
  HrDelegationKind,
  HrFlowKind,
  HrRequestKind,
} from "../../model/hr/requests";

export const requestKindValidator = v.union(
  v.literal("OVERTIME"),
  v.literal("OFFSITE"),
  v.literal("HOLIDAY_CHANGE"),
  v.literal("SHIFT_CHANGE"),
  v.literal("SHIFT_SWAP"),
  v.literal("EXPENSE"),
  v.literal("ADVANCE"),
);
export const flowKindValidator = v.union(
  requestKindValidator,
  v.literal("LEAVE"),
);
/** Separate from the flow kinds: time never becomes an approval flow. */
export const delegationKindValidator = v.union(
  flowKindValidator,
  v.literal("TIME"),
);
type Assert<Condition extends true> = Condition;
type Equal<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
export type RequestKindsMatch = [
  Assert<Equal<Infer<typeof requestKindValidator>, HrRequestKind>>,
  Assert<Equal<Infer<typeof flowKindValidator>, HrFlowKind>>,
  Assert<Equal<Infer<typeof delegationKindValidator>, HrDelegationKind>>,
];

export const requestStatusValidator = v.union(
  v.literal("PENDING"),
  v.literal("RETURNED"),
  v.literal("REJECTED"),
  v.literal("APPROVED"),
  v.literal("WITHDRAWN"),
  v.literal("CANCELLATION_REQUESTED"),
  v.literal("CANCELLED"),
);

const timeRange = {
  startTime: v.string(),
  endTime: v.string(),
  endsNextDay: v.boolean(),
};
/** Overtime may begin only after midnight, when a night shift ends there. */
export const overtimeIntervalValidator = v.object({
  ...timeRange,
  startsNextDay: v.optional(v.boolean()),
});
/** One member per kind; `kind` here always equals the request's own `kind`. */
export const requestDetailsValidator = v.union(
  v.object({
    kind: v.literal("OVERTIME"),
    date: v.string(),
    intervals: v.array(overtimeIntervalValidator),
  }),
  v.object({
    kind: v.literal("OFFSITE"),
    place: v.union(v.literal("HOME"), v.literal("OFFSITE")),
    from: v.string(),
    to: v.string(),
    hours: v.optional(v.object(timeRange)),
    location: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal("HOLIDAY_CHANGE"),
    holidayDate: v.string(),
    substituteDate: v.string(),
  }),
  v.object({
    kind: v.literal("SHIFT_CHANGE"),
    from: v.string(),
    to: v.string(),
    shiftId: v.id("hrShifts"),
  }),
  v.object({
    kind: v.literal("SHIFT_SWAP"),
    date: v.string(),
    colleagueEmployeeId: v.id("hrEmployees"),
    /** What both people held at submission; set by the server. */
    held: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal("EXPENSE"),
    title: v.string(),
    expenseDate: v.string(),
    lines: v.array(
      v.object({
        categoryId: v.id("hrExpenseCategories"),
        description: v.optional(v.string()),
        amountSatang: v.number(),
        attachmentIds: v.array(v.id("hrAttachments")),
      }),
    ),
    totalSatang: v.number(),
    costCentre: v.optional(v.string()),
    settlement: v.union(v.literal("PAYROLL"), v.literal("SEPARATE")),
    payMonth: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal("ADVANCE"),
    amountSatang: v.number(),
    installments: v.number(),
    /** First payroll month (YYYY-MM) that deducts the advance. */
    firstPayMonth: v.string(),
  }),
);

export const flowNodeValidator = v.union(
  v.object({ type: v.literal("SUPERVISOR") }),
  v.object({ type: v.literal("DEPARTMENT_MANAGER") }),
  v.object({ type: v.literal("LEVEL"), levelId: v.id("hrPositionLevels") }),
  v.object({ type: v.literal("POSITION"), positionId: v.id("hrPositions") }),
  v.object({ type: v.literal("USERS"), userIds: v.array(v.id("users")) }),
  v.object({ type: v.literal("HR") }),
);
export const requestStepValidator = v.object({
  label: v.string(),
  lane: v.union(v.literal("USERS"), v.literal("HR")),
  approverUserIds: v.array(v.id("users")),
  outcome: v.optional(
    v.union(
      v.literal("APPROVED"),
      v.literal("RETURNED"),
      v.literal("REJECTED"),
    ),
  ),
  decidedByUserId: v.optional(v.id("users")),
  onBehalfOfUserId: v.optional(v.id("users")),
  decidedAt: v.optional(v.number()),
  reason: v.optional(v.string()),
});
const requestFields = {
  number: v.string(),
  kind: requestKindValidator,
  employeeId: v.id("hrEmployees"),
  warehouseId: v.id("warehouses"),
  submittedByUserId: v.id("users"),
  status: requestStatusValidator,
  fromDate: v.string(),
  toDate: v.string(),
  reason: v.string(),
  details: requestDetailsValidator,
  attachmentIds: v.array(v.id("hrAttachments")),
  steps: v.array(requestStepValidator),
  currentStep: v.number(),
  /** Submissions so far; each resubmission archives the one before it. */
  revision: v.number(),
  version: v.number(),
  history: v.array(
    v.object({
      action: v.string(),
      at: v.number(),
      actorUserId: v.id("users"),
      onBehalfOfUserId: v.optional(v.id("users")),
      reason: v.optional(v.string()),
      step: v.optional(v.number()),
    }),
  ),
  submittedAt: v.number(),
  updatedAt: v.number(),
  /** What an approved shift change replaced, so cancelling can restore it. */
  rosterUndo: v.optional(
    v.array(
      v.object({
        employeeId: v.id("hrEmployees"),
        date: v.string(),
        /** The roster revision this request wrote. */
        revision: v.number(),
        kind: v.union(
          v.literal("SHIFT"),
          v.literal("OFF"),
          v.literal("CLEARED"),
        ),
        shift: v.optional(rosterShiftSnapshot),
      }),
    ),
  ),
};

const audit = {
  version: v.number(),
  updatedAt: v.number(),
  updatedByUserId: v.id("users"),
};

export const hrRequestTables = {
  hrRequests: defineTable(tenantFields(requestFields))
    .index(
      "by_orgId_employeeId_submittedAt",
      byOrg("employeeId", "submittedAt"),
    )
    .index(
      "by_orgId_employeeId_kind_status_fromDate",
      byOrg("employeeId", "kind", "status", "fromDate"),
    )
    .index("by_orgId_kind_submittedAt", byOrg("kind", "submittedAt"))
    .index("by_orgId_kind_status_fromDate", byOrg("kind", "status", "fromDate"))
    .index("by_orgId_number", byOrg("number")),
  hrRequestRevisions: defineTable(
    tenantFields({
      requestId: v.id("hrRequests"),
      revision: v.number(),
      snapshot: v.object(requestFields),
      archivedAt: v.number(),
    }),
  ).index("by_orgId_requestId_revision", byOrg("requestId", "revision")),
  /** Who can act on a request now; closed rows are deleted with the step. */
  hrRequestAssignments: defineTable(
    tenantFields({
      requestId: v.id("hrRequests"),
      kind: requestKindValidator,
      /** A user ID, or "HR" for a step any HR administrator may decide. */
      approverKey: v.string(),
      purpose: v.union(v.literal("DECISION"), v.literal("CANCELLATION")),
      submittedAt: v.number(),
      /** The request's site, so a site-scoped HR lane reads only its own. */
      warehouseId: v.optional(v.id("warehouses")),
    }),
  )
    .index("by_orgId_requestId", byOrg("requestId"))
    .index(
      "by_orgId_approverKey_submittedAt",
      byOrg("approverKey", "submittedAt"),
    )
    .index(
      "by_orgId_approverKey_warehouseId_submittedAt",
      byOrg("approverKey", "warehouseId", "submittedAt"),
    ),
  hrApprovalFlows: defineTable(
    tenantFields({
      kind: flowKindValidator,
      /** A department ID, or "*" for every department without its own flow. */
      departmentKey: v.string(),
      nodes: v.array(flowNodeValidator),
      active: v.boolean(),
      ...audit,
    }),
  ).index("by_orgId_kind_departmentKey", byOrg("kind", "departmentKey")),
  hrApprovalDelegations: defineTable(
    tenantFields({
      delegatorUserId: v.id("users"),
      delegateUserId: v.id("users"),
      fromDate: v.string(),
      toDate: v.string(),
      /** Absent: everything, time included. */
      kinds: v.optional(v.array(delegationKindValidator)),
      reason: v.string(),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      revokedAt: v.optional(v.number()),
      revokedByUserId: v.optional(v.id("users")),
    }),
  )
    .index("by_orgId_delegateUserId_toDate", byOrg("delegateUserId", "toDate"))
    .index(
      "by_orgId_delegatorUserId_toDate",
      byOrg("delegatorUserId", "toDate"),
    ),
  hrDocumentFormats: defineTable(
    tenantFields({
      docType: v.string(),
      prefix: v.string(),
      period: v.union(v.literal("NONE"), v.literal("YEAR"), v.literal("MONTH")),
      digits: v.number(),
      ...audit,
    }),
  ).index("by_orgId_docType", byOrg("docType")),
  hrDocumentSequences: defineTable(
    tenantFields({
      docType: v.string(),
      /** Prefix and period, so a new prefix starts its own sequence. */
      series: v.string(),
      next: v.number(),
    }),
  ).index("by_orgId_docType_series", byOrg("docType", "series")),
  /** A private HR file in R2; readable only through its owning record. */
  hrAttachments: defineTable(
    tenantFields({
      objectKey: v.string(),
      fileName: v.string(),
      contentType: v.string(),
      size: v.number(),
      purpose: v.union(
        v.literal("REQUEST"),
        v.literal("EMPLOYEE_DOCUMENT"),
        v.literal("WARNING"),
        v.literal("CLOCK_SELFIE"),
      ),
      uploadedByUserId: v.id("users"),
      /** Set once, when a record first uses the file. */
      ownerId: v.optional(v.string()),
      createdAt: v.number(),
    }),
  )
    .index("by_orgId_ownerId", byOrg("ownerId"))
    .index(
      "by_orgId_uploadedByUserId_createdAt",
      byOrg("uploadedByUserId", "createdAt"),
    ),
};
