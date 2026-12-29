import { v } from "convex/values";
import {
  hrCorrectionAction,
  hrCorrectionStatus,
  hrDisposition,
  hrEmployeeStatus,
  hrEventKind,
  hrEventSource,
  hrNonworkingReason,
  hrPeriodTotalFields,
  hrPlan,
  hrSchedule,
} from "./schema/attendance";
import { rosterProvenance } from "./schema/roster";

const nullableName = v.union(v.string(), v.null());
const employeeFields = {
  id: v.id("hrEmployees"),
  code: v.string(),
  displayName: v.string(),
  status: hrEmployeeStatus,
  site: v.union(
    v.null(),
    v.object({ id: v.id("warehouses"), code: v.string(), name: v.string() }),
  ),
};
const employee = v.object(employeeFields);
const clockFields = { timezone: v.string(), today: v.string() };
const correctionRefFields = {
  id: v.id("hrCorrectionRequests"),
  status: hrCorrectionStatus,
};
const correctionFields = {
  ...correctionRefFields,
  reason: v.string(),
  version: v.number(),
  proposedStartAt: v.number(),
  proposedEndAt: v.number(),
  submittedAt: v.number(),
  decidedAt: v.optional(v.number()),
  decisionReason: v.optional(v.string()),
};

const correction = v.object({
  ...correctionFields,
  stale: v.boolean(),
  submittedByName: nullableName,
  decidedByName: nullableName,
  history: v.array(
    v.object({
      action: hrCorrectionAction,
      at: v.number(),
      actorName: nullableName,
      reason: v.optional(v.string()),
      proposedStartAt: v.optional(v.number()),
      proposedEndAt: v.optional(v.number()),
    }),
  ),
});

const planFields = hrPlan.fields;
const plan = v.union(
  v.object({
    kind: v.literal("SCHEDULED"),
    startAt: v.number(),
    endAt: v.number(),
    startTime: v.string(),
    endTime: v.string(),
    endsNextDay: v.boolean(),
    breakMinutes: planFields.breakMinutes,
    shiftCode: rosterProvenance.fields.shiftCode,
  }),
  v.object({
    kind: v.literal("NONWORKING"),
    reason: hrNonworkingReason,
    holidayName: planFields.holidayName,
  }),
);

const dayIssue = v.union(
  v.literal("MISSING_RECORD"),
  v.literal("MISSING_END"),
  v.literal("IMPLAUSIBLE"),
  v.literal("ZERO_WORKED_MINUTES"),
  v.literal("UNPLANNED_WORK"),
  v.literal("PENDING_CORRECTION"),
);
const dayFields = {
  businessDate: v.string(),
  plan,
  status: v.union(
    v.literal("READY"),
    v.literal("EXCEPTION"),
    v.literal("IN_PROGRESS"),
    v.literal("UPCOMING"),
  ),
  disposition: v.union(hrDisposition, v.null()),
  originalStartAt: v.optional(v.number()),
  originalEndAt: v.optional(v.number()),
  effectiveStartAt: v.optional(v.number()),
  effectiveEndAt: v.optional(v.number()),
  workedMinutes: hrPeriodTotalFields.workedMinutes,
  outsideShiftMinutes: hrPeriodTotalFields.outsideShiftMinutes,
};
const certificationFields = {
  disposition: hrDisposition,
  startAt: v.optional(v.number()),
  endAt: v.optional(v.number()),
  reason: v.string(),
  decidedAt: v.number(),
  decidedByName: nullableName,
};

const timezoneUnsupported = v.literal("TIMEZONE_UNSUPPORTED");
const notLinked = v.literal("HR_NOT_LINKED");
function refusal<const Code extends string>(...codes: [Code, ...Code[]]) {
  return v.object({
    ok: v.literal(false),
    code: v.union(...codes.map(v.literal)),
  });
}

export const clerkScope = v.object({
  clerkOrgId: v.string(),
  clerkUserId: v.string(),
});
/**
 * `null` changes only with a write; the others also at `refreshAt`, the next
 * instant the answer can change with the clock alone.
 */
export const homeStatusReturns = v.union(
  v.null(),
  v.object({ kind: v.literal("NONE"), refreshAt: v.number() }),
  v.object({
    kind: v.union(v.literal("CLOCKED_IN"), v.literal("CLOCKED_OUT")),
    occurredAt: v.number(),
    timezone: clockFields.timezone,
    employeeId: employeeFields.id,
    clerkScope,
    refreshAt: v.number(),
  }),
);

const todayClockFields = { ...clockFields, now: v.number() };
export const todayReturns = v.union(
  v.object({ state: timezoneUnsupported }),
  v.object({ ...todayClockFields, state: v.literal("NOT_LINKED") }),
  v.object({ ...todayClockFields, state: v.literal("INACTIVE"), employee }),
  v.object({
    ...todayClockFields,
    state: v.union(
      v.literal("CLOCKED_IN"),
      v.literal("CLOCKED_OUT"),
      v.literal("UNRESOLVED_OPEN"),
      v.literal("OUTSIDE_EMPLOYMENT"),
      v.literal("NONWORKING"),
      v.literal("NOT_CLOCKED_IN"),
    ),
    employee,
    businessDate: dayFields.businessDate,
    plan,
    clockInAt: v.optional(v.number()),
    clockOutAt: v.optional(v.number()),
    /** When this day's work ends; absent when nothing is planned. */
    expectedClockOutAt: v.optional(v.number()),
    nextAction: v.union(
      v.literal("CLOCK_IN"),
      v.literal("CLOCK_OUT"),
      v.literal("NONE"),
    ),
    /** Approved leave covers the day, so it takes no clock-in. */
    onLeave: v.optional(v.boolean()),
    openDay: v.optional(
      v.object({
        businessDate: dayFields.businessDate,
        clockInAt: v.optional(v.number()),
        pendingCorrection: v.boolean(),
      }),
    ),
    corrections: v.array(
      v.object({
        ...correctionRefFields,
        businessDate: dayFields.businessDate,
        submittedAt: correctionFields.submittedAt,
      }),
    ),
  }),
);

const holiday = v.object({
  id: v.id("hrHolidays"),
  date: v.string(),
  name: v.string(),
  nameEn: v.optional(v.string()),
});
export const holidaysReturns = v.union(
  refusal("YEAR_INVALID", timezoneUnsupported.value, notLinked.value),
  v.object({
    ok: v.literal(true),
    year: v.number(),
    ...clockFields,
    /** The next business date, when `today` and `nextHoliday` move. */
    refreshAt: v.number(),
    employee,
    complete: v.literal(true),
    holidays: v.array(holiday),
    nextHoliday: v.union(holiday, v.null()),
  }),
);

export const requestsReturns = v.union(
  refusal(
    "PAGE_SIZE_INVALID",
    timezoneUnsupported.value,
    notLinked.value,
    "REQUEST_FILTER_INVALID",
    "DATE_RANGE_INVALID",
  ),
  v.object({
    ok: v.literal(true),
    ...clockFields,
    items: v.array(
      v.object({ ...correctionFields, businessDate: dayFields.businessDate }),
    ),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
);

export const requestDetailReturns = v.union(
  refusal(timezoneUnsupported.value, notLinked.value, "NOT_FOUND"),
  v.object({
    ok: v.literal(true),
    ...clockFields,
    businessDate: dayFields.businessDate,
    detail: correction,
  }),
);

export const historyReturns = v.union(
  refusal(
    timezoneUnsupported.value,
    notLinked.value,
    "RANGE_INVALID",
    "RANGE_TOO_LARGE",
  ),
  v.object({
    ok: v.literal(true),
    ...clockFields,
    summary: v.object({
      ...hrPeriodTotalFields,
      ready: v.number(),
      exceptions: v.number(),
      unfinished: v.number(),
    }),
    rows: v.array(
      v.object({
        ...dayFields,
        issue: v.optional(v.union(dayIssue, v.literal("OUTSIDE_EMPLOYMENT"))),
        correction: v.optional(v.object(correctionRefFields)),
      }),
    ),
  }),
);

export const dayDetailReturns = v.union(
  refusal(
    timezoneUnsupported.value,
    notLinked.value,
    "DATE_INVALID",
    "HR_OUTSIDE_EMPLOYMENT",
  ),
  v.object({
    ok: v.literal(true),
    ...clockFields,
    detail: v.object({
      ...dayFields,
      employeeId: employeeFields.id,
      revision: v.number(),
      issue: v.optional(dayIssue),
      locked: v.boolean(),
      events: v.array(
        v.object({
          kind: hrEventKind,
          occurredAt: v.number(),
          source: hrEventSource,
          actorName: nullableName,
        }),
      ),
      certification: v.optional(
        v.object({ ...certificationFields, current: v.boolean() }),
      ),
      priorCertifications: v.optional(v.array(v.object(certificationFields))),
      pendingCorrectionId: v.optional(correctionRefFields.id),
      correctionsIncomplete: v.optional(v.literal(true)),
      corrections: v.array(correction),
    }),
  }),
);

const jobName = v.union(
  v.null(),
  v.object({ name: v.string(), nameEn: v.optional(v.string()) }),
);
export const profileReturns = v.union(
  v.object({ linked: v.literal(false) }),
  v.object({
    linked: v.literal(true),
    timezone: clockFields.timezone,
    employed: v.boolean(),
    employee: v.object({
      ...employeeFields,
      position: jobName,
      department: jobName,
      supervisorName: nullableName,
      employmentStartDate: v.string(),
      employmentEndDate: v.optional(v.string()),
      schedule: v.optional(hrSchedule),
    }),
  }),
);
