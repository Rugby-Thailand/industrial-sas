/** Reads the work rules and approved leave a day's result depends on. */
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  fromLocal,
  inclusiveDayCount,
  parseLocalTime,
  type IsoDate,
} from "../model/hr/calendar";
import { classifyDay, type LeaveFact } from "../model/hr/dayResult";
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

type LeaveRequest = Doc<"hrLeaveRequests"> & {
  /** Part-day leave; absent means whole days. */
  readonly partial?:
    | {
        readonly startTime: string;
        readonly endTime: string;
        readonly endsNextDay: boolean;
        readonly minutes: number;
      }
    | undefined;
};

/** Approved leave by date. Leave awaiting cancellation is still in force. */
export async function leaveFacts(
  ctx: TenantFunctionContext,
  employeeId: string,
  from: IsoDate,
  to: IsoDate,
  offset: number,
): Promise<ReadonlyMap<IsoDate, LeaveFact>> {
  const facts = new Map<IsoDate, LeaveFact>();
  const count = inclusiveDayCount(from, to);
  if (count < 1) return facts;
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
  const requests = new Map<string, LeaveRequest | null>();
  for (const { leaveRequestId, businessDate } of claims) {
    if (!requests.has(leaveRequestId))
      requests.set(
        leaveRequestId,
        await ctx.tenantDb.get<LeaveRequest>("hrLeaveRequests", leaveRequestId),
      );
    const request = requests.get(leaveRequestId);
    if (
      request?.status !== "APPROVED" &&
      request?.status !== "CANCELLATION_REQUESTED"
    )
      continue;
    const { partial } = request;
    const start = parseLocalTime(partial?.startTime);
    const end = parseLocalTime(partial?.endTime);
    facts.set(businessDate, {
      payPercent: paidShare(request, businessDate) * request.payPercent,
      ...(partial === undefined || start === null || end === null
        ? {}
        : {
            partial: {
              startAt: fromLocal(businessDate, start, offset),
              endAt: fromLocal(
                businessDate,
                end + (partial.endsNextDay ? 1440 : 0),
                offset,
              ),
              minutes: partial.minutes,
            },
          }),
    });
  }
  return facts;
}

/** One employee's leave and the classifier of their finished days. */
export interface EmployeeResults {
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
  readonly of: (employeeId: string) => Promise<ResultOf>;
}> {
  const versions = await ruleVersions(ctx);
  const factsOf = async (employeeId: string): Promise<EmployeeResults> => {
    const leave = await leaveFacts(ctx, employeeId, from, to, offset);
    return {
      leave,
      result: (_employeeId, date, row) =>
        classifyDay(row, rulesOn(versions, date), leave.get(date)),
    };
  };
  return {
    versions,
    rulesOn: (date) => rulesOn(versions, date),
    factsOf,
    of: async (employeeId) => (await factsOf(employeeId)).result,
  };
}
