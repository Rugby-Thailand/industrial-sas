/**
 * Keeps `hrOvertimeEntries` equal to what approved requests and actual
 * attendance say. Every writer of a day calls `overtimeChange` before its
 * first write and runs the returned function with its other writes.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { certificationIsCurrent, evaluateDay } from "../model/hr/attendance";
import { addDays, parseLocalTime, type IsoDate } from "../model/hr/calendar";
import {
  deriveOvertime,
  overtimeIneligible,
  resolveIntervals,
  type DerivedOvertime,
  type TimeSpan,
} from "../model/hr/overtime";
import type { RecordedDay } from "../model/hr/period";
import type { DayPlan } from "../model/hr/schedule";
import type { WorkRuleConfig } from "../model/hr/workRuleConfig";
import { workRulesOn } from "./dayResults";
import { overtimePayType } from "./overtimePayType";
import type { HrRequest } from "./requestKinds/types";
import {
  dayOf,
  fail,
  holidayOn,
  livePlan,
  orgClock,
  recordedDay,
  type Employee,
  type OrgClock,
  type Refusal,
} from "./shared";

export type OvertimeEntry = Doc<"hrOvertimeEntries">;
const MAX_DAY_REQUESTS = 50;
const MAX_DAY_ENTRIES = 200;

/** Requests of one employee on a date in a state that still holds time. */
export async function overtimeRequests(
  ctx: TenantFunctionContext,
  employeeId: string,
  from: IsoDate,
  to: IsoDate,
  statuses: readonly HrRequest["status"][] = [
    "APPROVED",
    "CANCELLATION_REQUESTED",
  ],
): Promise<readonly HrRequest[]> {
  const lists = await Promise.all(
    statuses.map((status) =>
      ctx.tenantDb
        .byIndex<HrRequest>(
          "hrRequests",
          "by_orgId_employeeId_kind_status_fromDate",
          [
            { field: "employeeId", value: employeeId },
            { field: "kind", value: "OVERTIME" },
            { field: "status", value: status },
          ],
          {
            field: "fromDate",
            lower: { value: from, inclusive: true },
            upper: { value: to, inclusive: true },
          },
        )
        .all(MAX_DAY_REQUESTS * 31),
    ),
  );
  return lists.flat();
}

export const requestSpans = (
  request: HrRequest,
  offset: number,
): readonly TimeSpan[] => {
  if (request.details.kind !== "OVERTIME") return [];
  const resolved = resolveIntervals(
    request.details.date,
    request.details.intervals,
    offset,
  );
  return resolved.ok ? resolved.value.spans : [];
};

const lastEnd = (
  requests: readonly HrRequest[],
  offset: number,
): number | undefined => {
  const ends = requests.flatMap((request) =>
    requestSpans(request, offset).map((span) => span.endAt),
  );
  return ends.length === 0 ? undefined : Math.max(...ends);
};

/** When the approved overtime of a date ends. */
export async function overtimeEnd(
  ctx: TenantFunctionContext,
  employeeId: string,
  date: IsoDate,
): Promise<number | undefined> {
  const clock = orgClock(ctx);
  return clock === null
    ? undefined
    : lastEnd(
        await overtimeRequests(ctx, employeeId, date, date),
        clock.offset,
      );
}

/**
 * When somebody's day is expected to end: the planned end or the end of
 * approved overtime, whichever is later. Undefined when neither exists.
 */
export async function dayEnd(
  ctx: TenantFunctionContext,
  employee: Employee,
  date: IsoDate,
  { plan }: { readonly plan: DayPlan },
): Promise<number | undefined> {
  const overtime = await overtimeEnd(ctx, employee._id, date);
  if (plan.kind !== "SCHEDULED") return overtime;
  return Math.max(plan.endAt, overtime ?? 0);
}

/** Department, position and level as the rules name excluded groups. */
export const overtimeGroupKeys = (employee: Employee): readonly string[] => [
  ...(employee.departmentId ? [`department:${employee.departmentId}`] : []),
  ...(employee.positionId ? [`position:${employee.positionId}`] : []),
  ...(employee.levelId ? [`level:${employee.levelId}`] : []),
];

/** The last day of probation: the saved date, or the rules' day count. */
export function probationEnd(
  employee: Employee,
  rules: WorkRuleConfig | null,
): IsoDate | undefined {
  if (employee.probationConfirmedDate !== undefined)
    return addDays(employee.probationConfirmedDate, -1);
  return (
    employee.probationEndDate ??
    (rules?.probationDays === undefined
      ? undefined
      : addDays(employee.employmentStartDate, rules.probationDays - 1))
  );
}

export const ineligibleOn = (
  employee: Employee,
  rules: WorkRuleConfig | null,
  date: IsoDate,
) =>
  overtimeIneligible(
    rules?.overtime?.eligibility,
    {
      hiredOn: employee.employmentStartDate,
      probationEndsOn: probationEnd(employee, rules),
      groupKeys: overtimeGroupKeys(employee),
    },
    date,
  );

/** The employee's ordinary day, for how much day-off work is normal hours. */
function normalDay(employee: Employee) {
  const schedule = employee.schedule;
  const start = parseLocalTime(schedule?.startTime);
  const end = parseLocalTime(schedule?.endTime);
  if (schedule === undefined || start === null || end === null)
    return undefined;
  return {
    minutes:
      end + (schedule.endsNextDay ? 1440 : 0) - start - schedule.breakMinutes,
    breakMinutes: schedule.breakMinutes,
  };
}

/** Attendance that counts: complete punches or a current certification. */
function actualSpan(day: RecordedDay | undefined, now: number) {
  if (day === undefined) return undefined;
  const evaluation = evaluateDay({ ...day, now, pendingCorrection: false });
  const complete =
    evaluation.disposition === "WORKED" ||
    // Day-off work waits for a reviewer, yet an approved request covers it.
    evaluation.issue === "UNPLANNED_WORK";
  return complete &&
    evaluation.effectiveStartAt !== undefined &&
    evaluation.effectiveEndAt !== undefined
    ? {
        span: {
          startAt: evaluation.effectiveStartAt,
          endAt: evaluation.effectiveEndAt,
        },
        reviewed:
          evaluation.status === "READY" ||
          certificationIsCurrent(day.certification, day.revision),
      }
    : undefined;
}

/** What the date's overtime should be, without reading saved entries. */
export async function derivedOvertime(
  ctx: TenantFunctionContext,
  employee: Employee,
  date: IsoDate,
  clock: OrgClock,
  plan: DayPlan,
  day: RecordedDay | undefined,
  requests: readonly HrRequest[],
): Promise<readonly DerivedOvertime[]> {
  const rules = await workRulesOn(ctx, date);
  const actual = actualSpan(day, clock.now);
  const mode = plan.kind === "SCHEDULED" ? plan.options?.overtime : undefined;
  const automatic =
    (mode === "AUTOMATIC" ||
      (mode !== "REQUEST" && rules?.overtime?.automaticCalculation === true)) &&
    actual?.reviewed === true &&
    ineligibleOn(employee, rules, date) === null;
  if (requests.length === 0 && !automatic) return [];
  const holiday =
    plan.kind !== "SCHEDULED" && plan.reason === "HOLIDAY"
      ? await holidayOn(ctx, employee.warehouseId, date)
      : null;
  const normal = normalDay(employee);
  return deriveOvertime({
    plan,
    actual: actual?.span,
    requests: requests.map((request) => ({
      id: request._id,
      spans: requestSpans(request, clock.offset),
    })),
    automatic,
    rules: rules?.overtime,
    holidayRates: holiday ?? undefined,
    ...(normal === undefined ? {} : { normalDay: normal }),
    payType: await overtimePayType(ctx, employee._id, date),
  });
}

const entryKey = (entry: {
  readonly requestId?: string | undefined;
  readonly rateClass: string;
}) => `${entry.requestId ?? "AUTOMATIC"}:${entry.rateClass}`;

const entryFields = (entry: DerivedOvertime) => ({
  rateClass: entry.rateClass,
  multiplierBasisPoints: entry.multiplierBasisPoints,
  unpaidDayMultiplierBasisPoints: entry.unpaidDayMultiplierBasisPoints,
  paidDayMultiplierBasisPoints: entry.paidDayMultiplierBasisPoints,
  requestedMinutes: entry.requestedMinutes,
  actualMinutes: entry.actualMinutes,
  payableMinutes: entry.payableMinutes,
  source: entry.source,
  requestId: entry.requestId as Id<"hrRequests"> | undefined,
});

const same = (entry: OvertimeEntry, fields: ReturnType<typeof entryFields>) =>
  (Object.keys(fields) as (keyof typeof fields)[]).every(
    (key) => entry[key] === fields[key],
  );

export async function dayEntries(
  ctx: TenantFunctionContext,
  employeeId: string,
  date: IsoDate,
): Promise<readonly OvertimeEntry[]> {
  return await ctx.tenantDb
    .byIndex<OvertimeEntry>(
      "hrOvertimeEntries",
      "by_orgId_employeeId_businessDate",
      [
        { field: "employeeId", value: employeeId },
        { field: "businessDate", value: date },
      ],
    )
    .all(MAX_DAY_ENTRIES);
}

/**
 * Compare a date's saved overtime with what it should be after a change and
 * return the writes to make. Refuses when pay has already used a different
 * figure. `day` is the attendance as it will be; omit it to read the saved
 * day. `approving` counts as approved and `cancelling` no longer does.
 */
export async function overtimeChange(
  ctx: TenantFunctionContext,
  input: {
    readonly employee: Employee;
    readonly date: IsoDate;
    readonly clock: OrgClock;
    readonly day?: RecordedDay | undefined;
    readonly approving?: HrRequest;
    readonly cancelling?: string;
  },
): Promise<Refusal | (() => Promise<void>)> {
  const { employee, date, clock } = input;
  const [entries, approved] = await Promise.all([
    dayEntries(ctx, employee._id, date),
    overtimeRequests(ctx, employee._id, date, date),
  ]);
  const saved =
    input.day === undefined ? await dayOf(ctx, employee._id, date) : null;
  const day =
    input.day ??
    (saved === null ? undefined : recordedDay(saved, clock.offset));
  const plan = day?.plan ?? (await livePlan(ctx, employee, date, clock.offset));
  const requests = [
    ...approved.filter((request) => request._id !== input.approving?._id),
    ...(input.approving === undefined ? [] : [input.approving]),
  ].filter((request) => request._id !== input.cancelling);
  const wanted = new Map(
    (await derivedOvertime(ctx, employee, date, clock, plan, day, requests))
      .filter((entry) => entry.payableMinutes > 0)
      .map((entry) => [entryKey(entry), entryFields(entry)] as const),
  );
  for (const entry of entries) {
    if (entry.status !== "CONSUMED") continue;
    const fields = wanted.get(entryKey(entry));
    if (fields === undefined || !same(entry, fields))
      return fail("OVERTIME_ALREADY_PAID", "businessDate", date);
    wanted.delete(entryKey(entry));
  }
  const ready = entries.filter((entry) => entry.status === "READY");
  const overtimeEndAt = lastEnd(requests, clock.offset);
  return async () => {
    const now = Date.now();
    // Somebody at work may clock out later, or no longer that late.
    if (saved?.open && saved.overtimeEndAt !== overtimeEndAt)
      await ctx.tenantDb.patch("hrAttendanceDays", saved._id, {
        overtimeEndAt,
        updatedAt: now,
      });
    for (const entry of ready) {
      const key = entryKey(entry);
      const fields = wanted.get(key);
      wanted.delete(key);
      if (fields === undefined)
        await ctx.tenantDb.patch("hrOvertimeEntries", entry._id, {
          status: "VOID",
          updatedAt: now,
        });
      else if (!same(entry, fields))
        await ctx.tenantDb.patch("hrOvertimeEntries", entry._id, {
          ...fields,
          updatedAt: now,
        });
    }
    for (const fields of wanted.values())
      await ctx.tenantDb.insert("hrOvertimeEntries", {
        employeeId: employee._id,
        warehouseId: employee.warehouseId,
        businessDate: date,
        ...fields,
        status: "READY",
        createdAt: now,
        updatedAt: now,
      });
  };
}

/** `overtimeChange` for a day as a certification is about to leave it. */
export const certifiedOvertime = (
  ctx: TenantFunctionContext,
  target: {
    readonly employee: Employee;
    readonly date: IsoDate;
    readonly clock: OrgClock;
  },
  plan: DayPlan,
  day: Doc<"hrAttendanceDays"> | null,
  decision: Omit<NonNullable<RecordedDay["certification"]>, "revision">,
) => {
  const revision = (day?.revision ?? 0) + 1;
  return overtimeChange(ctx, {
    ...target,
    day: {
      plan,
      revision,
      clockInAt: day?.clockInAt,
      clockOutAt: day?.clockOutAt,
      certification: { ...decision, revision },
    },
  });
};
