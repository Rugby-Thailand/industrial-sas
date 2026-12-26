import { defineTable } from "convex/server";
import { v } from "convex/values";

import { byOrg, tenantFields } from "../../lib/tenantTable";
import { clockEvidenceFields } from "./clock";
import { employeeLifecycleFields } from "./employeeProfile";
import { holidayFacts } from "./holidayCalendars";
import { employeeOrgFields } from "./org";
import { hrDayResult } from "./payInputs";
import { rosterProvenance, shiftOptions } from "./roster";

export const hrSchedule = v.object({
  workDays: v.array(v.number()),
  startTime: v.string(),
  endTime: v.string(),
  endsNextDay: v.boolean(),
  breakMinutes: v.number(),
});
export const hrNonworkingReason = v.union(
  v.literal("HOLIDAY"),
  v.literal("UNSCHEDULED"),
  v.literal("NO_SCHEDULE"),
  v.literal("OFF"),
);

/** The plan used for one business date, captured so later edits cannot rewrite it. */
export const hrPlan = v.object({
  kind: v.union(v.literal("SCHEDULED"), v.literal("NONWORKING")),
  startAt: v.optional(v.number()),
  endAt: v.optional(v.number()),
  startTime: v.optional(v.string()),
  endTime: v.optional(v.string()),
  endsNextDay: v.optional(v.boolean()),
  breakMinutes: v.number(),
  reason: v.optional(hrNonworkingReason),
  holidayName: v.optional(v.string()),
  options: v.optional(shiftOptions),
  /** The dated roster assignment this plan was captured from, if any. */
  roster: v.optional(rosterProvenance),
});
export const hrDisposition = v.union(
  v.literal("WORKED"),
  v.literal("ABSENT"),
  v.literal("LEAVE"),
  v.literal("NONWORKING"),
);

export const hrEmployeeStatus = v.union(
  v.literal("ACTIVE"),
  v.literal("INACTIVE"),
);
export const hrEventKind = v.union(
  v.literal("CLOCK_IN"),
  v.literal("CLOCK_OUT"),
);
export const hrEventSource = v.union(
  v.literal("ONLINE_SELF"),
  v.literal("DEVICE_IMPORT"),
);
export const hrCorrectionStatus = v.union(
  v.literal("PENDING"),
  v.literal("CERTIFIED"),
  v.literal("RETURNED"),
);
export const hrCorrectionAction = v.union(
  v.literal("SUBMITTED"),
  v.literal("CERTIFIED"),
  v.literal("RETURNED"),
);

export const hrPeriodTotalFields = {
  employees: v.number(),
  days: v.number(),
  workedMinutes: v.number(),
  outsideShiftMinutes: v.number(),
  absentDays: v.number(),
  leaveDays: v.number(),
  nonworkingDays: v.number(),
};

export const hrAttendanceTables = {
  hrEmployees: defineTable(
    tenantFields({
      ...employeeOrgFields,
      ...employeeLifecycleFields,
      warehouseId: v.id("warehouses"),
      code: v.string(),
      displayName: v.string(),
      userId: v.optional(v.id("users")),
      /** Current and former account identities may never review this employee. */
      reviewExcludedUserIds: v.optional(v.array(v.id("users"))),
      /** Reviewers cannot subsequently turn a reviewed record into their own. */
      reviewerUserIds: v.optional(v.array(v.id("users"))),
      supervisorUserId: v.optional(v.id("users")),
      employmentStartDate: v.string(),
      /** Explicitly retained for a reconciled leave ledger after a hire-date correction. */
      leaveServiceStartDate: v.optional(v.string()),
      employmentEndDate: v.optional(v.string()),
      status: hrEmployeeStatus,
      schedule: v.optional(hrSchedule),
      version: v.number(),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  )
    // Creation order, which no rename or back-dated hire changes: payroll
    // walks it in chunks.
    .index("by_orgId", byOrg())
    .index("by_orgId_code", byOrg("code"))
    .index(
      "by_orgId_status_employmentStartDate_code",
      byOrg("status", "employmentStartDate", "code"),
    )
    .index(
      "by_orgId_warehouseId_status_employmentStartDate_code",
      byOrg("warehouseId", "status", "employmentStartDate", "code"),
    )
    .index("by_orgId_warehouseId_updatedAt", byOrg("warehouseId", "updatedAt"))
    .index("by_orgId_userId", byOrg("userId"))
    .index("by_orgId_warehouseId_code", byOrg("warehouseId", "code"))
    .index("by_orgId_supervisorUserId", byOrg("supervisorUserId"))
    .index("by_orgId_departmentId", byOrg("departmentId"))
    .index("by_orgId_levelId", byOrg("levelId"))
    .index("by_orgId_positionId", byOrg("positionId")),
  hrShortcutPreferences: defineTable(
    tenantFields({
      userId: v.id("users"),
      shortcuts: v.array(v.object({ key: v.string(), visible: v.boolean() })),
      version: v.number(),
      createdAt: v.number(),
      updatedAt: v.number(),
    }),
  ).index("by_orgId_userId", byOrg("userId")),
  hrHolidays: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      date: v.string(),
      name: v.string(),
      ...holidayFacts,
      /** The named calendar this date was applied from. */
      calendarId: v.optional(v.id("hrHolidayCalendars")),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
    }),
  ).index("by_orgId_warehouseId_date", byOrg("warehouseId", "date")),
  hrAttendanceDays: defineTable(
    tenantFields({
      employeeId: v.id("hrEmployees"),
      warehouseId: v.id("warehouses"),
      businessDate: v.string(),
      plan: hrPlan,
      clockInAt: v.optional(v.number()),
      clockOutAt: v.optional(v.number()),
      /** End of the approved overtime while clocked in: how long the day stays open. */
      overtimeEndAt: v.optional(v.number()),
      /** Person who supplied this record, retained internally across account links. */
      attendanceUserId: v.optional(v.id("users")),
      /** Clocked in, not clocked out and not yet resolved by a decision. */
      open: v.boolean(),
      revision: v.number(),
      pendingCorrectionId: v.optional(v.id("hrCorrectionRequests")),
      approvedLeaveRequestId: v.optional(v.id("hrLeaveRequests")),
      /** The approved holiday change that planned this date; recalculation keeps it. */
      approvedRequestId: v.optional(v.id("hrRequests")),
      /** Pay for leave HR marked by hand, 0–100 (convex/hr/leavePay.ts). */
      manualLeavePayPercent: v.optional(v.number()),
      /** Earlier certifications replaced by a later decision; never pruned. */
      certificationHistory: v.optional(
        v.array(
          v.object({
            disposition: hrDisposition,
            startAt: v.optional(v.number()),
            endAt: v.optional(v.number()),
            reason: v.string(),
            decidedByUserId: v.id("users"),
            decidedAt: v.number(),
          }),
        ),
      ),
      certification: v.optional(
        v.object({
          disposition: hrDisposition,
          startAt: v.optional(v.number()),
          endAt: v.optional(v.number()),
          revision: v.number(),
          reason: v.string(),
          decidedByUserId: v.id("users"),
          decidedAt: v.number(),
          correctionId: v.optional(v.id("hrCorrectionRequests")),
        }),
      ),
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
    .index(
      "by_orgId_warehouseId_businessDate_updatedAt",
      byOrg("warehouseId", "businessDate", "updatedAt"),
    )
    .index(
      "by_orgId_warehouseId_open_businessDate",
      byOrg("warehouseId", "open", "businessDate"),
    )
    .index(
      "by_orgId_employeeId_open_businessDate",
      byOrg("employeeId", "open", "businessDate"),
    )
    .index("by_orgId_attendanceUserId_open", byOrg("attendanceUserId", "open"))
    .index(
      "by_orgId_attendanceUserId_businessDate",
      byOrg("attendanceUserId", "businessDate"),
    )
    .index(
      "by_orgId_attendanceUserId_clockInAt",
      byOrg("attendanceUserId", "clockInAt"),
    )
    .index(
      "by_orgId_attendanceUserId_certifiedStart",
      byOrg("attendanceUserId", "certification.startAt"),
    )
    .index("by_orgId_employeeId_open", byOrg("employeeId", "open")),
  /** Original clock events; never edited or deleted. */
  hrAttendanceEvents: defineTable(
    tenantFields({
      dayId: v.id("hrAttendanceDays"),
      employeeId: v.id("hrEmployees"),
      warehouseId: v.id("warehouses"),
      businessDate: v.string(),
      kind: hrEventKind,
      occurredAt: v.number(),
      actorUserId: v.id("users"),
      requestId: v.string(),
      source: hrEventSource,
      ...clockEvidenceFields,
    }),
  )
    .index("by_orgId_dayId", byOrg("dayId"))
    // One employee's punches over a date range, for boards and reports.
    .index(
      "by_orgId_employeeId_businessDate",
      byOrg("employeeId", "businessDate"),
    ),
  hrCorrectionRequests: defineTable(
    tenantFields({
      dayId: v.id("hrAttendanceDays"),
      employeeId: v.id("hrEmployees"),
      warehouseId: v.id("warehouses"),
      businessDate: v.string(),
      status: hrCorrectionStatus,
      proposedStartAt: v.number(),
      proposedEndAt: v.number(),
      reason: v.string(),
      baseRevision: v.number(),
      version: v.number(),
      submittedByUserId: v.id("users"),
      submittedAt: v.number(),
      decidedByUserId: v.optional(v.id("users")),
      decidedAt: v.optional(v.number()),
      decisionReason: v.optional(v.string()),
      history: v.array(
        v.object({
          action: hrCorrectionAction,
          actorUserId: v.id("users"),
          at: v.number(),
          reason: v.optional(v.string()),
          proposedStartAt: v.optional(v.number()),
          proposedEndAt: v.optional(v.number()),
        }),
      ),
    }),
  )
    .index("by_orgId_dayId", byOrg("dayId"))
    .index(
      "by_orgId_warehouseId_status_businessDate",
      byOrg("warehouseId", "status", "businessDate"),
    )
    .index("by_orgId_status_submittedAt", byOrg("status", "submittedAt"))
    .index("by_orgId_dayId_submittedAt", byOrg("dayId", "submittedAt"))
    .index(
      "by_orgId_employeeId_businessDate",
      byOrg("employeeId", "businessDate"),
    )
    .index(
      "by_orgId_employeeId_businessDate_submittedAt",
      byOrg("employeeId", "businessDate", "submittedAt"),
    )
    .index(
      "by_orgId_employeeId_status_businessDate",
      byOrg("employeeId", "status", "businessDate"),
    )
    .index(
      "by_orgId_employeeId_submittedAt",
      byOrg("employeeId", "submittedAt"),
    ),
  /** One period identity per site range; versions record each close. */
  hrPeriods: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      startDate: v.string(),
      endDate: v.string(),
      /**
       * CLOSING: a staged close is building, awaiting publication or being
       * discarded. Attendance, correction, leave, holiday and employee writes
       * that could change the period are refused exactly as when CLOSED.
       */
      status: v.union(
        v.literal("DRAFT"),
        v.literal("CLOSING"),
        v.literal("CLOSED"),
      ),
      /** The version number the current draft will close as. */
      draftVersion: v.number(),
      latestClosedVersion: v.number(),
      revisionKey: v.optional(v.string()),
      revisionReason: v.optional(v.string()),
      /** Confirmed payroll runs that paid from this period; it stays closed. */
      payrollRunIds: v.optional(v.array(v.id("hrPayrollRuns"))),
      /** The unpublished version a CLOSING period is building. */
      closingVersionId: v.optional(v.id("hrPeriodVersions")),
      /** Why the last staged close was discarded, for the next attempt. */
      closeFailure: v.optional(
        v.object({
          code: v.string(),
          employeeId: v.optional(v.id("hrEmployees")),
          businessDate: v.optional(v.string()),
          at: v.number(),
        }),
      ),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_warehouseId_startDate", byOrg("warehouseId", "startDate"))
    // Covering-date locks and overlap checks read only periods ending on or
    // after a date; no start/length/overlap invariant is assumed.
    .index("by_orgId_warehouseId_endDate", byOrg("warehouseId", "endDate"))
    // A site's in-progress close, for roster writes that must wait for it.
    .index("by_orgId_warehouseId_status", byOrg("warehouseId", "status"))
    // Newest-first period registry across sites (paged HR list).
    .index("by_orgId_startDate", byOrg("startDate")),
  hrPeriodVersions: defineTable(
    tenantFields({
      periodId: v.id("hrPeriods"),
      warehouseId: v.id("warehouses"),
      version: v.number(),
      startDate: v.string(),
      endDate: v.string(),
      timezone: v.string(),
      siteCode: v.string(),
      siteName: v.string(),
      revisionReason: v.optional(v.string()),
      /** Snapshot time for closes that verified every recorded day against employment. */
      employmentCoverageAsOf: v.optional(v.number()),
      fingerprint: v.string(),
      totals: v.object(hrPeriodTotalFields),
      closedByUserId: v.id("users"),
      closedAt: v.number(),
      /**
       * Present only while a staged close builds this version; every reader
       * of published history ignores it. While building, `totals` and
       * `fingerprint` hold the running totals and fingerprint chain.
       */
      build: v.optional(
        v.object({
          state: v.union(
            v.literal("BUILDING"),
            v.literal("READY"),
            v.literal("CANCELLING"),
          ),
          /** Advances on every applied chunk; a stale step is a no-op. */
          step: v.number(),
          /** Consistent snapshot time and zone every chunk evaluates with. */
          snapshotAt: v.number(),
          offsetMinutes: v.number(),
          /** Code of the last processed employee (index order). */
          cursor: v.optional(v.string()),
          /** The reviewer's complete-preview fingerprint: publish on match. */
          expectedFingerprint: v.optional(v.string()),
          failure: v.optional(
            v.object({
              code: v.string(),
              employeeId: v.optional(v.id("hrEmployees")),
              businessDate: v.optional(v.string()),
            }),
          ),
        }),
      ),
    }),
  )
    .index("by_orgId_periodId_version", byOrg("periodId", "version"))
    .index("by_orgId_closedAt", byOrg("closedAt")),
  /** Frozen output of one closed version. */
  hrPeriodRows: defineTable(
    tenantFields({
      versionId: v.id("hrPeriodVersions"),
      employeeId: v.id("hrEmployees"),
      employeeCode: v.string(),
      employeeName: v.string(),
      businessDate: v.string(),
      plan: hrPlan,
      originalStartAt: v.optional(v.number()),
      originalEndAt: v.optional(v.number()),
      originalCaptured: v.optional(v.boolean()),
      actualStartAt: v.optional(v.number()),
      actualEndAt: v.optional(v.number()),
      workedMinutes: v.number(),
      outsideShiftMinutes: v.number(),
      disposition: hrDisposition,
      correctionReason: v.optional(v.string()),
      /** Absent on versions closed before daily results existed. */
      result: v.optional(hrDayResult),
    }),
  )
    .index("by_orgId_versionId", byOrg("versionId"))
    .index(
      "by_orgId_employeeId_businessDate",
      byOrg("employeeId", "businessDate"),
    )
    .index("by_orgId_versionId_employeeId", byOrg("versionId", "employeeId"))
    .index(
      "by_orgId_versionId_employeeId_businessDate",
      byOrg("versionId", "employeeId", "businessDate"),
    )
    // Frozen rows in export order, read a bounded page at a time.
    .index(
      "by_orgId_versionId_employeeCode_businessDate",
      byOrg("versionId", "employeeCode", "businessDate"),
    ),
};
