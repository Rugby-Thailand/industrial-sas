/** The read-only planner behind leave preview, submission and decisions. */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { sha256Hex } from "../lib/idempotency";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  addDays,
  datesInRange,
  inclusiveDayCount,
  isIsoDate,
} from "../model/hr/calendar";
import { partialLeaveSpan } from "../model/hr/dayResult";
import {
  ACCOUNT_TYPES,
  accountPeriod,
  coversEveryDate,
  grantFor,
  partialDays,
  type AccountType,
  type LeaveType,
} from "../model/hr/policy";
import { rangeMinutes, type TimeRange } from "../model/hr/requestRules";
import { rosterPlanFor } from "../model/hr/roster";
import { isEmployedOn } from "../model/hr/schedule";
import { attachmentRefusal } from "./attachments";
import {
  claimOf,
  cleanReason,
  effectiveBase,
  grantedOn,
  type LeaveAccount,
  type LeaveRequest as Request,
} from "./leaveLedger";
import { leaveBalance, leaveFacts, uncountedBefore } from "./leaveOpening";
import { activePolicy } from "./policies";
import { requestSetting, settingsRefusal } from "./requestSettings";
import { leaveTypeValidator } from "./schema/policy";
import {
  dayOf,
  employeeDaysInRange,
  employeeRosterInRange,
  employmentOf,
  fail,
  hasCapturedPlan,
  holidaysInRange,
  livePlan,
  orgClock,
  periodLockReader,
  storedPlan,
  type Employee,
} from "./shared";

/** Leave that may be taken for part of a day. */
const HOURLY_TYPES: ReadonlySet<LeaveType> = new Set([
  "ANNUAL",
  "SICK",
  "PERSONAL",
  "TRAINING",
  "UNPAID_PERSONAL",
  "UNPAID_SICK",
]);

const activeStatus = (status: Request["status"]) =>
  status === "PENDING" ||
  status === "APPROVED" ||
  status === "CANCELLATION_REQUESTED";
async function eventRequests(
  ctx: TenantFunctionContext,
  employeeId: string,
  type: LeaveType,
  eventDate: string,
) {
  return await ctx.tenantDb
    .byIndex<Request>("hrLeaveRequests", "by_orgId_employeeId_type_eventDate", [
      { field: "employeeId", value: employeeId },
      { field: "type", value: type },
      { field: "eventDate", value: eventDate },
    ])
    .all(1000);
}
export const leaveDraftArgs = {
  type: leaveTypeValidator,
  from: v.string(),
  to: v.string(),
  reason: v.string(),
  evidence: v.optional(v.string()),
  eventDate: v.optional(v.string()),
  /** Part of one day instead of whole days. */
  partial: v.optional(
    v.object({
      startTime: v.string(),
      endTime: v.string(),
      endsNextDay: v.boolean(),
    }),
  ),
  attachmentIds: v.optional(v.array(v.id("hrAttachments"))),
  /** The medical certificate follows after the request is sent. */
  certificateLater: v.optional(v.boolean()),
};
export type LeaveDraft = {
  type: LeaveType;
  from: string;
  to: string;
  reason: string;
  evidence?: string;
  eventDate?: string;
  partial?: TimeRange;
  attachmentIds?: Id<"hrAttachments">[];
  certificateLater?: boolean;
};
type StoredPlan = Request["daySnapshots"][number]["plan"];

/** Minutes of an hourly leave inside the planned shift, or null. */
function partialMinutes(
  range: TimeRange,
  date: string,
  plan: StoredPlan,
  offset: number,
) {
  const minutes = rangeMinutes(range);
  if (
    minutes === null ||
    plan.startAt === undefined ||
    plan.endAt === undefined
  )
    return null;
  // Day results place the leave with the same rule; see `partialLeaveSpan`.
  const span = partialLeaveSpan(date, range, plan, offset);
  const planned = plannedMinutes(plan);
  return span !== null &&
    span.startAt >= plan.startAt &&
    span.endAt <= plan.endAt &&
    minutes < planned
    ? { minutes, days: partialDays(minutes, planned) }
    : null;
}
const plannedMinutes = (plan: StoredPlan) =>
  plan.startAt !== undefined && plan.endAt !== undefined
    ? (plan.endAt - plan.startAt) / 60_000 - plan.breakMinutes
    : 0;

/** Live leave of one type starting in the range; enough for its limits. */
async function liveCount(
  ctx: TenantFunctionContext,
  employeeId: string,
  type: LeaveType,
  from: string,
  to: string,
) {
  const rows = await ctx.tenantDb
    .byIndex<Request>("hrLeaveRequests", "by_orgId_employeeId_type_eventDate", [
      { field: "employeeId", value: employeeId },
      { field: "type", value: type },
    ])
    .all(1000);
  return rows.filter(
    (row) => activeStatus(row.status) && row.from >= from && row.from <= to,
  ).length;
}
/** One read-only planner drives preview, first submission and retained resubmission. */
export async function planLeaveRequest(
  ctx: TenantFunctionContext,
  employee: Employee,
  args: LeaveDraft,
  currentRequestId?: string,
) {
  if (employee.status !== "ACTIVE") return fail("HR_EMPLOYEE_INACTIVE");
  const site = await ctx.tenantDb.get<Doc<"warehouses">>(
    "warehouses",
    employee.warehouseId,
  );
  if (site?.status !== "ACTIVE") return fail("SITE_UNAVAILABLE");
  const clock = orgClock(ctx);
  if (!clock) return fail("TIMEZONE_UNSUPPORTED");
  if (
    !isIsoDate(args.from) ||
    !isIsoDate(args.to) ||
    inclusiveDayCount(args.from, args.to) < 1 ||
    inclusiveDayCount(args.from, args.to) > 366
  )
    return fail("RANGE_INVALID");
  const policy = await activePolicy(ctx, "LEAVE", args.from);
  const currentPolicy = await activePolicy(ctx, "LEAVE", clock.today);
  if (!policy || !currentPolicy) return fail("POLICY_NOT_ACTIVE");
  const reason = cleanReason(args.reason);
  if (!reason) return fail("REASON_REQUIRED", "reason");
  const evidence = args.evidence?.trim();
  if (evidence && evidence.length > 1000) return fail("EVIDENCE_INVALID");
  const attachmentIds = args.attachmentIds ?? [];
  const hasEvidence = Boolean(evidence) || attachmentIds.length > 0;
  const { type: leaveType } = args;
  const refused =
    (await settingsRefusal(ctx, {
      key: `LEAVE:${leaveType}`,
      employee,
      fromDate: args.from,
      today: clock.today,
      reason,
      hasAttachment: hasEvidence || args.certificateLater === true,
      onBehalf: false,
      count: (from, to) => liveCount(ctx, employee._id, leaveType, from, to),
    })) ??
    (await attachmentRefusal(ctx, attachmentIds, "REQUEST", currentRequestId));
  if (refused) return refused;
  if (
    args.certificateLater &&
    leaveType !== "SICK" &&
    leaveType !== "UNPAID_SICK"
  )
    return fail("CERTIFICATE_NOT_APPLICABLE", "certificateLater");
  if (
    args.partial !== undefined &&
    (args.from !== args.to || !HOURLY_TYPES.has(leaveType))
  )
    return fail("LEAVE_PARTIAL_INVALID", "partial");
  if (args.type === "ANNUAL" && args.from < clock.today)
    return fail("ANNUAL_LEAVE_PAST_DATE");
  if (args.type === "TRAINING" && args.from < addDays(clock.today, 7))
    return fail("TRAINING_NOTICE_REQUIRED");
  if (
    ["SPOUSE", "NEWBORN_CARE", "MATERNITY", "UNPAID_MATERNITY"].includes(
      args.type,
    ) &&
    !isIsoDate(args.eventDate)
  )
    return fail("LEAVE_EVENT_DATE_REQUIRED", "eventDate");
  if (
    args.type === "SPOUSE" &&
    (args.from < args.eventDate! || args.from > addDays(args.eventDate!, 90))
  )
    return fail("SPOUSE_BIRTH_WINDOW_INVALID");
  if (
    ["NEWBORN_CARE", "STERILIZATION", "MILITARY"].includes(args.type) &&
    !hasEvidence
  )
    return fail("EVIDENCE_REQUIRED", "evidence");
  const allDates = datesInRange(args.from, args.to);
  const snapshots = [];
  const dates: string[] = [];
  const lockForDate = periodLockReader(ctx, employee.warehouseId, allDates);
  for (const date of allDates) {
    if (!isEmployedOn(employmentOf(employee), date))
      return fail("HR_OUTSIDE_EMPLOYMENT");
    const periodLock = await lockForDate(date);
    if (periodLock !== null) return fail(periodLock);
    const day = await dayOf(ctx, employee._id, date);
    const plan =
      day && hasCapturedPlan(day, clock.offset)
        ? day.plan
        : storedPlan(await livePlan(ctx, employee, date, clock.offset));
    if (plan.kind === "NONWORKING" && plan.reason === "NO_SCHEDULE")
      return fail("SCHEDULE_REQUIRED");
    if (plan.kind === "SCHEDULED" || coversEveryDate(args.type))
      dates.push(date);
    snapshots.push({
      date,
      ...(day ? { dayId: day._id } : {}),
      revision: day?.revision ?? 0,
      scheduled: plan.kind === "SCHEDULED",
      plan,
      ...("holidayName" in plan && plan.holidayName
        ? { holidayName: plan.holidayName }
        : {}),
    });
  }
  if (!dates.length) return fail("LEAVE_NO_WORKING_DAYS");
  for (const date of dates)
    if (await claimOf(ctx, employee._id, date)) return fail("LEAVE_OVERLAP");
  if (
    args.type === "SICK" &&
    dates.length >= 3 &&
    !hasEvidence &&
    !args.certificateLater &&
    reason.length < 10
  )
    return fail("SICK_EVIDENCE_OR_EXPLANATION_REQUIRED");
  let partial: Request["partial"];
  let days = dates.length;
  if (args.partial !== undefined) {
    const part = partialMinutes(
      args.partial,
      args.from,
      snapshots[0]!.plan,
      clock.offset,
    );
    if (part === null || part.days === 0)
      return fail("LEAVE_PARTIAL_INVALID", "partial");
    partial = { ...args.partial, minutes: part.minutes };
    days = part.days;
  }
  let account: LeaveAccount | null = null;
  let uncounted: string | null = null;
  let paidDays = days;
  let payPercent = 100;
  if (ACCOUNT_TYPES.some((type) => type === args.type)) {
    const type = args.type as AccountType;
    const period = accountPeriod(
      type,
      employee.leaveServiceStartDate ?? employee.employmentStartDate,
      args.from,
    );
    if (args.to > period.end) return fail("LEAVE_SPLIT_PERIOD_REQUIRED");
    const facts = await leaveFacts(ctx, employee);
    account = await leaveBalance(ctx, employee, type, args.from, facts);
    if (account !== null && facts !== null)
      uncounted = uncountedBefore(account, employee, facts);
    if (
      !account ||
      effectiveBase(account, args.from) <
        grantFor(type, policy.config, period.eligible)
    )
      return fail("OPENING_BALANCE_REQUIRED");
    if (
      (type === "ANNUAL" || type === "PERSONAL") &&
      grantedOn(account, args.from) - account.used - account.reserved < days
    )
      return fail("LEAVE_INSUFFICIENT_BALANCE");
    paidDays = Math.min(
      days,
      Math.max(
        0,
        grantedOn(account, args.from) - account.paidUsed - account.paidReserved,
      ),
    );
  } else if (
    args.type === "MATERNITY" ||
    args.type === "SPOUSE" ||
    args.type === "NEWBORN_CARE"
  ) {
    const eventRows = (
      await eventRequests(ctx, employee._id, args.type, args.eventDate!)
    ).filter((row) => activeStatus(row.status));
    const daysUsed = eventRows.reduce((total, row) => total + row.days, 0);
    const paidUsed = eventRows.reduce((total, row) => total + row.paidDays, 0);
    const maximum =
      args.type === "MATERNITY"
        ? policy.config.maternityDays
        : args.type === "SPOUSE"
          ? policy.config.spouseDays
          : policy.config.newbornCareDays;
    if (daysUsed + dates.length > maximum) return fail("LEAVE_EVENT_LIMIT");
    if (args.type === "MATERNITY")
      paidDays = Math.min(
        dates.length,
        Math.max(0, policy.config.maternityPaidDays - paidUsed),
      );
    if (args.type === "NEWBORN_CARE") {
      const maternity = (
        await eventRequests(ctx, employee._id, "MATERNITY", args.eventDate!)
      )
        .filter(
          (row) =>
            row.type === "MATERNITY" &&
            row.eventDate === args.eventDate &&
            row.status === "APPROVED",
        )
        .sort((a, b) => b.to.localeCompare(a.to))[0];
      if (
        !maternity ||
        args.from <= maternity.to ||
        args.from < args.eventDate! ||
        maternity.to < args.eventDate!
      )
        return fail("NEWBORN_CARE_AFTER_MATERNITY_REQUIRED");
      payPercent = policy.config.newbornCarePayPercent;
    }
  } else if (args.type === "ORDINATION") {
    payPercent =
      (await requestSetting(ctx, "LEAVE:ORDINATION")).payPercent ?? 0;
    if (payPercent === 0) paidDays = 0;
  } else if (
    args.type === "TRAINING" ||
    args.type === "UNPAID_PERSONAL" ||
    args.type === "UNPAID_SICK" ||
    args.type === "UNPAID_MATERNITY"
  ) {
    paidDays = 0;
    payPercent = 0;
  }
  const fields = {
    employeeId: employee._id,
    warehouseId: employee.warehouseId,
    type: args.type,
    from: args.from,
    to: args.to,
    dates,
    days,
    paidDays,
    payPercent,
    reason,
    ...(evidence ? { evidence } : {}),
    ...(args.eventDate ? { eventDate: args.eventDate } : {}),
    ...(partial === undefined ? {} : { partial }),
    ...(attachmentIds.length === 0 ? {} : { attachmentIds }),
    ...(args.certificateLater && attachmentIds.length === 0
      ? { certificate: "DEFERRED" as const }
      : {}),
    policyVersionId: policy._id,
    policyConfig: policy.config,
    ...(account?._id ? { accountId: account._id } : {}),
    daySnapshots: snapshots,
  };
  const previewHash = await sha256Hex(
    JSON.stringify({
      fields,
      today: clock.today,
      currentPolicyId: currentPolicy._id,
      employeeVersion: employee.version,
      employment: employmentOf(employee),
      schedule: employee.schedule ?? null,
      account: account
        ? {
            id: account._id,
            version: account.version,
            granted: account.granted,
            baseGrant: account.baseGrant ?? account.granted,
            used: account.used,
            reserved: account.reserved,
            paidUsed: account.paidUsed,
            paidReserved: account.paidReserved,
          }
        : null,
    }),
  );
  return {
    fields,
    previewHash,
    now: clock.now,
    /** Days left in the leave year of these dates, before this request. */
    left: account
      ? {
          available: Math.max(
            0,
            grantedOn(account, args.from) - account.used - account.reserved,
          ),
          paidAvailable: Math.max(
            0,
            grantedOn(account, args.from) -
              account.paidUsed -
              account.paidReserved,
          ),
          uncountedBefore: uncounted,
        }
      : null,
  };
}
/** Recheck the entire submitted range, including days that originally consumed no leave. */
export async function pendingConflict(
  ctx: TenantFunctionContext,
  employee: Employee,
  row: Request,
  offset: number,
) {
  const [days, holidays, roster] = await Promise.all([
    employeeDaysInRange(ctx, employee._id, row.from, row.to),
    holidaysInRange(ctx, employee.warehouseId, row.from, row.to),
    employeeRosterInRange(ctx, employee, row.from, row.to),
  ]);
  // A time-only shift move with the same paid duration preserves the captured
  // plan. Replan when leave covers different dates or scheduled minutes.
  // Clocking in around an hourly leave is expected, not a conflict.
  const charged = new Set(row.partial === undefined ? row.dates : []);
  for (const snapshot of row.daySnapshots) {
    const date = snapshot.date;
    if (!isEmployedOn(employmentOf(employee), date))
      return "LEAVE_EMPLOYMENT_CHANGED";
    const day = days.get(date);
    if (
      charged.has(date) &&
      ((day?.revision ?? 0) !== snapshot.revision ||
        day?.clockInAt !== undefined ||
        day?.clockOutAt !== undefined ||
        day?.certification ||
        day?.pendingCorrectionId)
    )
      return "LEAVE_ATTENDANCE_CONFLICT";
    const current =
      day && hasCapturedPlan(day, offset)
        ? day.plan
        : storedPlan(
            rosterPlanFor({
              date,
              schedule: employee.schedule,
              assignment: roster.get(date),
              offsetMinutes: offset,
              holidayName: holidays.get(date),
            }),
          );
    if (
      snapshot.plan.kind !== current.kind ||
      plannedMinutes(snapshot.plan) !== plannedMinutes(current)
    )
      return "LEAVE_PLAN_CHANGED";
  }
  return null;
}
