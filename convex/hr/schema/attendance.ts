import { v } from "convex/values";
import { rosterProvenance } from "./roster";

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
export const hrEventSource = v.literal("ONLINE_SELF");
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
