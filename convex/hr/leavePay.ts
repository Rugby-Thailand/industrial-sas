/**
 * Pay for leave that HR marked by hand, such as a paper form. Such a day has
 * no leave request to say whether it is paid, so payroll stays blocked for
 * that employee until someone who manages payroll states it here.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { inclusiveDayCount, isIsoDate } from "../model/hr/calendar";
import {
  employeeOf,
  needsSeparateApprover,
  ownRecord,
  readBlocked,
  scopeBlocker,
  type Row,
} from "./payrollShared";
import { dayOf, fail, hrCommand } from "./shared";

type Day = Doc<"hrAttendanceDays">;
const DAYS = { table: "hrAttendanceDays" } as const;
/** Dates one command or list covers: a pay month with room to spare. */
const MAX_DATES = 62;

/** Leave certified by HR itself, without an approved leave request. */
const markedByHand = (day: Day | null): day is Day =>
  day?.certification?.disposition === "LEAVE" &&
  day.approvedLeaveRequestId === undefined;

/** The stated pay of a hand-marked leave day; undefined while undecided. */
export async function manualLeavePay(
  ctx: TenantFunctionContext,
  employeeId: string,
  date: string,
): Promise<{ readonly payPercent: number } | undefined> {
  const day = await dayOf(ctx, employeeId, date);
  return markedByHand(day) && day.manualLeavePayPercent !== undefined
    ? { payPercent: day.manualLeavePayPercent }
    : undefined;
}

export const list = queryWithOrg({
  args: { employeeId: v.string(), from: v.string(), to: v.string() },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.read,
  target: DAYS,
  handler: async (ctx, { employeeId, from, to }) => {
    const blocked = readBlocked(ctx);
    if (blocked) return blocked;
    if (
      !isIsoDate(from) ||
      !isIsoDate(to) ||
      from > to ||
      inclusiveDayCount(from, to) > MAX_DATES
    )
      return { ok: false as const, code: "DATE_RANGE_INVALID" };
    const days = await ctx.tenantDb
      .byIndex<Day>(
        DAYS.table,
        "by_orgId_employeeId_businessDate",
        [{ field: "employeeId", value: employeeId }],
        {
          field: "businessDate",
          lower: { value: from, inclusive: true },
          upper: { value: to, inclusive: true },
        },
      )
      .all(MAX_DATES);
    return {
      ok: true as const,
      items: days.filter(markedByHand).map((day) => ({
        date: day.businessDate,
        reason: day.certification!.reason,
        payPercent: day.manualLeavePayPercent ?? null,
      })),
    };
  },
});

export const save = mutationWithOrg({
  args: {
    requestId: v.string(),
    employeeId: v.string(),
    dates: v.array(v.string()),
    /** 0 is unpaid, 100 full pay. */
    payPercent: v.number(),
  },
  returns: v.any(),
  permissionCode: CODE.hrPayroll.update,
  target: DAYS,
  handler: async (ctx, { requestId, ...args }) =>
    await hrCommand(ctx, {
      operation: "hr.payroll.leavePay.save",
      requestId,
      payload: args,
      table: DAYS.table,
      run: async () => {
        const scope = scopeBlocker(ctx);
        if (scope) return scope;
        const { dates, payPercent } = args;
        if (
          !Number.isSafeInteger(payPercent) ||
          payPercent < 0 ||
          payPercent > 100
        )
          return fail("LEAVE_PAY_INVALID", "payPercent");
        if (
          dates.length === 0 ||
          dates.length > MAX_DATES ||
          new Set(dates).size !== dates.length ||
          !dates.every(isIsoDate)
        )
          return fail("DATE_INVALID", "dates");
        const employee = await employeeOf(ctx, args.employeeId);
        if (employee === null) return fail("NOT_FOUND", "employeeId");
        const requireSeparateApprover = await needsSeparateApprover(ctx);
        if (requireSeparateApprover && ownRecord(ctx, employee))
          return fail("OWN_PAY_FORBIDDEN", "employeeId");
        const first = [...dates].sort()[0]!;
        const paid = await ctx.tenantDb
          .byIndex<Row>(
            "hrPayrollRows",
            "by_orgId_employeeId_posted_to",
            [
              { field: "employeeId", value: employee._id },
              { field: "posted", value: true },
            ],
            { field: "to", lower: { value: first, inclusive: true } },
          )
          .all(1000);
        const days: Day[] = [];
        for (const date of dates) {
          if (
            paid.some(
              (row) =>
                row.kind === "REGULAR" && row.from <= date && date <= row.to,
            )
          )
            return fail("PAYROLL_LOCKED", "dates");
          const day = await dayOf(ctx, employee._id, date);
          if (!markedByHand(day)) return fail("LEAVE_DAY_REQUIRED", "dates");
          days.push(day);
        }
        // The decision is separate from the attendance record: the day's
        // revision, and so any closed period, stays as it was.
        for (const day of days)
          await ctx.tenantDb.patch("hrAttendanceDays", day._id, {
            manualLeavePayPercent: payPercent,
          });
        return {
          documentId: days[0]!._id,
          warehouseId: employee.warehouseId,
          changes: days.map((day) => ({
            field: `leavePay.${day.businessDate}`,
            ...(day.manualLeavePayPercent === undefined
              ? {}
              : { from: String(day.manualLeavePayPercent) }),
            to: String(payPercent),
          })),
        };
      },
    }),
});
