/** Reads the work rules and approved leave a day's result depends on. */
import type { Doc } from "../_generated/dataModel";
import { createQueryDocumentReader } from "../lib/queryDocumentReader";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { inclusiveDayCount, type IsoDate } from "../model/hr/calendar";
import {
  classifyDay,
  partialLeaveSpan,
  type LeaveFact,
} from "../model/hr/dayResult";
import type { ResultOf } from "../model/hr/period";
import { paidShare } from "../model/hr/policy";
import { rulesOn, type WorkRuleConfig } from "../model/hr/workRuleConfig";

/** Saved rule dates of one company; saving refuses beyond it. */
export const MAX_RULE_VERSIONS = 200;
export type RuleVersion = Doc<"hrWorkRuleVersions">;

/** Every rule version, oldest date first. */
export async function ruleVersions(
  ctx: Pick<TenantFunctionContext, "tenantDb">,
): Promise<readonly RuleVersion[]> {
  return await ctx.tenantDb
    .byIndex<RuleVersion>("hrWorkRuleVersions", "by_orgId_effectiveFrom")
    .all(MAX_RULE_VERSIONS);
}

/** The rules in force on a date; null when none were ever saved for it. */
export const workRulesOn = async (
  ctx: Pick<TenantFunctionContext, "tenantDb">,
  date: IsoDate,
): Promise<WorkRuleConfig | null> => rulesOn(await ruleVersions(ctx), date);

/** One date somebody asked leave for, with the request behind it. */
export interface LeaveDay {
  readonly date: IsoDate;
  readonly request: Doc<"hrLeaveRequests"> | null;
}

/** Every date in the range that leave was asked for, whatever became of it. */
export async function leaveDays(
  ctx: TenantFunctionContext,
  employeeId: string,
  from: IsoDate,
  to: IsoDate,
): Promise<readonly LeaveDay[]> {
  const count = inclusiveDayCount(from, to);
  if (count < 1) return [];
  const claims = await ctx.tenantDb
    .byIndex<Doc<"hrLeaveDayClaims">>(
      "hrLeaveDayClaims",
      "by_orgId_employeeId_businessDate",
      [{ field: "employeeId", value: employeeId }],
      {
        field: "businessDate",
        lower: { value: from, inclusive: true },
        upper: { value: to, inclusive: true },
      },
    )
    .all(count * 2);
  const requestOf = createQueryDocumentReader(ctx.tenantDb, "hrLeaveRequests");
  return await Promise.all(
    claims.map(async ({ leaveRequestId, businessDate }) => ({
      date: businessDate,
      request: await requestOf(leaveRequestId),
    })),
  );
}

/** Whether a date waits for a decision: a time fix, or leave. */
export type PendingOn = (
  date: IsoDate,
  day: Doc<"hrAttendanceDays"> | undefined,
) => boolean;

/** Pending corrections and undecided leave both block a period's day. */
export function pendingOn(days: readonly LeaveDay[]): PendingOn {
  const waiting = new Set(
    days
      .filter(
        ({ request }) =>
          request?.status === "PENDING" ||
          request?.status === "CANCELLATION_REQUESTED",
      )
      .map(({ date }) => date),
  );
  return (date, day) =>
    day?.pendingCorrectionId !== undefined || waiting.has(date);
}

/** Approved leave by date. Leave awaiting cancellation is still in force. */
function leaveFactsOf(
  days: readonly LeaveDay[],
  offset: number,
): ReadonlyMap<IsoDate, LeaveFact> {
  const facts = new Map<IsoDate, LeaveFact>();
  for (const { date: businessDate, request } of days) {
    if (
      request?.status !== "APPROVED" &&
      request?.status !== "CANCELLATION_REQUESTED"
    )
      continue;
    const { partial } = request;
    // Placed against the plan the leave was accepted for, which a leave
    // claim keeps from changing.
    const span =
      partial === undefined
        ? null
        : partialLeaveSpan(
            businessDate,
            partial,
            request.daySnapshots.find((day) => day.date === businessDate)
              ?.plan ?? {},
            offset,
          );
    facts.set(businessDate, {
      payPercent: paidShare(request, businessDate) * request.payPercent,
      ...(partial === undefined || span === null
        ? {}
        : { partial: { ...span, minutes: partial.minutes } }),
    });
  }
  return facts;
}

export const leaveFacts = async (
  ctx: TenantFunctionContext,
  employeeId: string,
  from: IsoDate,
  to: IsoDate,
  offset: number,
): Promise<ReadonlyMap<IsoDate, LeaveFact>> =>
  leaveFactsOf(await leaveDays(ctx, employeeId, from, to), offset);

/** One employee's leave and the classifier of their finished days. */
export interface EmployeeResults {
  readonly pending: PendingOn;
  readonly leave: ReadonlyMap<IsoDate, LeaveFact>;
  readonly result: ResultOf;
}

/** Classifies an employee's finished days with the rules of each date. */
export async function dayResultReader(
  ctx: TenantFunctionContext,
  from: IsoDate,
  to: IsoDate,
  offset: number,
): Promise<{
  readonly versions: readonly RuleVersion[];
  readonly rulesOn: (date: IsoDate) => WorkRuleConfig | null;
  readonly factsOf: (employeeId: string) => Promise<EmployeeResults>;
}> {
  const versions = await ruleVersions(ctx);
  const factsOf = async (employeeId: string): Promise<EmployeeResults> => {
    const days = await leaveDays(ctx, employeeId, from, to);
    const leave = leaveFactsOf(days, offset);
    return {
      leave,
      pending: pendingOn(days),
      result: (_employeeId, date, row) =>
        classifyDay(row, rulesOn(versions, date), leave.get(date)),
    };
  };
  return {
    versions,
    rulesOn: (date) => rulesOn(versions, date),
    factsOf,
  };
}
