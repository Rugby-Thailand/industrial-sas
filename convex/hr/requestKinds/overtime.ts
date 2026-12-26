import type { TenantFunctionContext } from "../../lib/tenantFunctions";
import { addDays, isIsoDate } from "../../model/hr/calendar";
import {
  resolveIntervals,
  spansOverlap,
  unpayable,
} from "../../model/hr/overtime";
import type { DayPlan } from "../../model/hr/schedule";
import { isEmployedOn } from "../../model/hr/schedule";
import { workRulesOn } from "../dayResults";
import {
  ineligibleOn,
  overtimeChange,
  overtimeRequests,
  requestSpans,
} from "../overtimeEntries";
import {
  dayOf,
  employmentOf,
  fail,
  isRefusal,
  livePlan,
  orgClock,
  periodLockCode,
  recordedDay,
  type Employee,
  type OrgClock,
  type Refusal,
} from "../shared";
import type { DetailsOf, HrRequest, RequestKindHandler } from "./types";

/** Checks shared by submission and the employee's own preview. */
export async function checkOvertime(
  ctx: TenantFunctionContext,
  employee: Employee,
  details: DetailsOf<"OVERTIME">,
  clock: OrgClock,
  currentRequestId?: string,
): Promise<
  Refusal | { readonly details: DetailsOf<"OVERTIME">; readonly plan: DayPlan }
> {
  const { date } = details;
  if (!isIsoDate(date)) return fail("DATE_INVALID", "date");
  if (!isEmployedOn(employmentOf(employee), date))
    return fail("HR_OUTSIDE_EMPLOYMENT", "date");
  const resolved = resolveIntervals(date, details.intervals, clock.offset);
  if (!resolved.ok) return fail(resolved.error.code, "intervals");
  const locked = await periodLockCode(ctx, employee.warehouseId, date);
  if (locked !== null) return fail(locked, "date");
  const rules = await workRulesOn(ctx, date);
  const ineligible = ineligibleOn(employee, rules, date);
  if (ineligible !== null) return fail(ineligible);
  const saved = await dayOf(ctx, employee._id, date);
  if (saved?.approvedLeaveRequestId !== undefined)
    return fail("HR_DAY_ON_APPROVED_LEAVE", "date");
  const plan =
    (saved === null ? undefined : recordedDay(saved, clock.offset))?.plan ??
    (await livePlan(ctx, employee, date, clock.offset));
  if (plan.kind === "SCHEDULED") {
    if (plan.options?.mode === "FREELANCE") return fail("OT_FREELANCE", "date");
    // An hours shift ends when its hours are done, not at a fixed time.
    if (
      plan.options?.mode !== "HOURS" &&
      resolved.value.spans.some((span) => spansOverlap(span, plan))
    )
      return fail("OT_INSIDE_SHIFT", "intervals");
  } else if (plan.reason === "NO_SCHEDULE")
    return fail("OT_NO_SCHEDULE", "date");
  const pointless = unpayable(plan, resolved.value.spans, rules?.overtime);
  if (pointless !== null) return fail(pointless, "intervals");
  // Overnight intervals reach the neighbouring dates.
  const others = await overtimeRequests(
    ctx,
    employee._id,
    addDays(date, -1),
    addDays(date, 1),
    ["PENDING", "APPROVED", "CANCELLATION_REQUESTED"],
  );
  for (const other of others)
    if (
      other._id !== currentRequestId &&
      requestSpans(other, clock.offset).some((taken) =>
        resolved.value.spans.some((span) => spansOverlap(span, taken)),
      )
    )
      return fail("REQUEST_OVERLAP", "intervals", other.number);
  return {
    plan,
    details: {
      kind: "OVERTIME",
      date,
      intervals: resolved.value.intervals.map((interval) => ({ ...interval })),
    },
  };
}

async function settle(
  ctx: TenantFunctionContext,
  request: HrRequest,
  employee: Employee,
  approve: boolean,
): Promise<Refusal | null> {
  const clock = orgClock(ctx);
  if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
  const date = request.fromDate;
  const locked = await periodLockCode(ctx, employee.warehouseId, date);
  if (locked !== null) return fail(locked);
  const change = await overtimeChange(ctx, {
    employee,
    date,
    clock,
    ...(approve ? { approving: request } : { cancelling: request._id }),
  });
  if (isRefusal(change)) return change;
  await change();
  return null;
}

/** Overtime asked for ahead or after the fact, while the period is open. */
export const overtime: RequestKindHandler<"OVERTIME"> = {
  validate: async (ctx, { employee, details, clock, currentRequestId }) => {
    const checked = await checkOvertime(
      ctx,
      employee,
      details,
      clock,
      currentRequestId,
    );
    return isRefusal(checked)
      ? checked
      : {
          details: checked.details,
          fromDate: details.date,
          toDate: details.date,
        };
  },
  onApproved: async (ctx, request, employee) => {
    const clock = orgClock(ctx);
    if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
    if (request.details.kind !== "OVERTIME") return fail("REQUEST_INVALID");
    // The roster or holidays may have changed since submission.
    const checked = await checkOvertime(
      ctx,
      employee,
      request.details,
      clock,
      request._id,
    );
    return isRefusal(checked)
      ? checked
      : await settle(ctx, request, employee, true);
  },
  onCancelled: (ctx, request, employee) =>
    settle(ctx, request, employee, false),
};
