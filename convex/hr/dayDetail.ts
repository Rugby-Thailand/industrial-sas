/** One employee business date as shown in personal history and review. */
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { evaluateDay, certificationIsCurrent } from "../model/hr/attendance";
import type { IsoDate } from "../model/hr/calendar";
import { holdsWork } from "./employmentDays";
import { closedEmployeeRows } from "./periodData";
import { isEmployedOn } from "../model/hr/schedule";
import {
  hasCapturedPlan,
  closedPeriodCovering,
  dayOf,
  definedFields,
  employmentOf,
  livePlan,
  memberName,
  type MemberNameCache,
  planFromStored,
  planView,
  type AttendanceDay,
  type Employee,
  type OrgClock,
} from "./shared";

type Correction = Doc<"hrCorrectionRequests">;

const MAX_DAY_EVENTS = 20;
export const MAX_DAY_CORRECTIONS = 20;

interface DayCorrections {
  readonly items: readonly Correction[];
  /** False when older requests exist beyond the newest `MAX_DAY_CORRECTIONS`. */
  readonly complete: boolean;
}

/**
 * The newest correction requests of a day, newest submission first. The
 * pending request is always included even if it was created long ago and
 * resubmitted; older requests beyond the bound are reported, not hidden.
 */
export async function dayCorrections(
  ctx: TenantFunctionContext,
  day: Pick<Doc<"hrAttendanceDays">, "_id" | "pendingCorrectionId">,
): Promise<DayCorrections> {
  const rows = await ctx.tenantDb
    .byIndex<Correction>("hrCorrectionRequests", "by_orgId_dayId_submittedAt", [
      { field: "dayId", value: day._id },
    ])
    .take(MAX_DAY_CORRECTIONS + 1, "desc");
  const items = rows.slice(0, MAX_DAY_CORRECTIONS);
  if (
    day.pendingCorrectionId !== undefined &&
    !items.some((item) => item._id === day.pendingCorrectionId)
  ) {
    const pending = await ctx.tenantDb.get<Correction>(
      "hrCorrectionRequests",
      day.pendingCorrectionId,
    );
    if (pending !== null) items.unshift(pending);
  }
  return {
    items: [...items].sort((a, b) => b.submittedAt - a.submittedAt),
    complete: rows.length <= MAX_DAY_CORRECTIONS,
  };
}

/**
 * Exactly `dayCorrections(ctx, day).items[0]`, for summaries that show only
 * the newest request, without reading the day's whole correction history.
 *
 * A submission or resubmission stamps `submittedAt` with the server time, so
 * the pending request is normally the index's first row. Only when the
 * pending request ties the first row on `submittedAt` does ordering depend
 * on whether it is among the newest `MAX_DAY_CORRECTIONS`; that rare case
 * defers to the full helper rather than guessing.
 */
export async function latestCorrection(
  ctx: TenantFunctionContext,
  day: Pick<Doc<"hrAttendanceDays">, "_id" | "pendingCorrectionId">,
): Promise<Correction | null> {
  const [newest] = await ctx.tenantDb
    .byIndex<Correction>("hrCorrectionRequests", "by_orgId_dayId_submittedAt", [
      { field: "dayId", value: day._id },
    ])
    .take(1, "desc");
  return resolveLatestCorrection(ctx, day, newest);
}

async function resolveLatestCorrection(
  ctx: TenantFunctionContext,
  day: Pick<AttendanceDay, "_id" | "pendingCorrectionId">,
  newest: Correction | undefined,
): Promise<Correction | null> {
  if (
    day.pendingCorrectionId === undefined ||
    newest?._id === day.pendingCorrectionId
  )
    return newest ?? null;
  const pending = await ctx.tenantDb.get<Correction>(
    "hrCorrectionRequests",
    day.pendingCorrectionId,
  );
  if (pending === null) return newest ?? null;
  if (newest === undefined || pending.submittedAt > newest.submittedAt)
    return pending;
  if (pending.submittedAt < newest.submittedAt) return newest;
  return (await dayCorrections(ctx, day)).items[0] ?? null;
}

/**
 * Walk recorded dates newest first. Each seek finds the newest submission
 * on the next occupied date and proves the intervening dates empty. The
 * caller controls how far to walk, so Today stops reading at five results.
 */
export async function* latestCorrectionsInRange(
  ctx: TenantFunctionContext,
  employeeId: Employee["_id"],
  days: ReadonlyMap<IsoDate, AttendanceDay>,
) {
  const dates = [...days.keys()].sort().reverse();
  const oldest = dates.at(-1);
  if (oldest === undefined) return;

  // undefined means no seek has run yet. null means the range is exhausted.
  let candidate: Correction | null | undefined;
  for (const date of dates) {
    const day = days.get(date)!;
    if (
      candidate === undefined ||
      (candidate && candidate.businessDate > date)
    ) {
      // Submission and seed writes copy the attendance day's employee/date.
      // The descending index breaks submittedAt ties by the same implicit
      // creation order as the day index.
      const [next] = await ctx.tenantDb
        .byIndex<Correction>(
          "hrCorrectionRequests",
          "by_orgId_employeeId_businessDate_submittedAt",
          [{ field: "employeeId", value: employeeId }],
          {
            field: "businessDate",
            lower: { value: oldest, inclusive: true },
            upper: { value: date, inclusive: true },
          },
        )
        .take(1, "desc");
      candidate = next ?? null;
    }

    const newest = candidate?.businessDate === date ? candidate : undefined;
    const latest =
      newest && newest.dayId !== day._id
        ? await latestCorrection(ctx, day)
        : await resolveLatestCorrection(ctx, day, newest);
    if (latest) yield { date, latest };
  }
}

export async function correctionView(
  ctx: TenantFunctionContext,
  correction: Correction,
  dayRevision: number,
  names: MemberNameCache,
) {
  return {
    id: correction._id,
    status: correction.status,
    proposedStartAt: correction.proposedStartAt,
    proposedEndAt: correction.proposedEndAt,
    reason: correction.reason,
    version: correction.version,
    stale: correction.baseRevision !== dayRevision,
    submittedAt: correction.submittedAt,
    submittedByName: await memberName(ctx, correction.submittedByUserId, names),
    ...definedFields({ decidedAt: correction.decidedAt }),
    decidedByName: await memberName(ctx, correction.decidedByUserId, names),
    ...definedFields({ decisionReason: correction.decisionReason }),
    history: await Promise.all(
      correction.history.map(async (entry) => ({
        action: entry.action,
        at: entry.at,
        actorName: await memberName(ctx, entry.actorUserId, names),
        ...definedFields({
          reason: entry.reason,
          proposedStartAt: entry.proposedStartAt,
          proposedEndAt: entry.proposedEndAt,
        }),
      })),
    ),
  };
}

export async function buildDayDetail(
  ctx: TenantFunctionContext,
  employee: Employee,
  date: IsoDate,
  clock: OrgClock,
) {
  const names: MemberNameCache = new Map();
  const [day, lockedPeriod] = await Promise.all([
    dayOf(ctx, employee._id, date),
    closedPeriodCovering(ctx, employee.warehouseId, date),
  ]);
  const frozen =
    lockedPeriod?.status === "CLOSED"
      ? (await closedEmployeeRows(ctx, lockedPeriod, employee, date, date))[0]
      : undefined;
  // Recorded evidence remains readable even if employment bounds later change.
  // An absent date outside employment must not invent an attendance obligation.
  if (
    !frozen &&
    (day === null || !holdsWork(day)) &&
    !isEmployedOn(employmentOf(employee), date)
  )
    return null;
  const plan = frozen
    ? planFromStored(frozen.plan)
    : day && hasCapturedPlan(day, clock.offset)
      ? planFromStored(day.plan)
      : await livePlan(ctx, employee, date, clock.offset);
  const evaluation = evaluateDay({
    plan,
    now: clock.now,
    revision: day?.revision ?? 0,
    clockInAt: day?.clockInAt,
    clockOutAt: day?.clockOutAt,
    overtimeEndAt: day?.overtimeEndAt,
    certification: day?.certification,
    pendingCorrection: day?.pendingCorrectionId !== undefined,
  });
  const events = day
    ? await ctx.tenantDb
        .byIndex<Doc<"hrAttendanceEvents">>(
          "hrAttendanceEvents",
          "by_orgId_dayId",
          [{ field: "dayId", value: day._id }],
        )
        .take(MAX_DAY_EVENTS)
    : [];
  const corrections = day
    ? await dayCorrections(ctx, day)
    : { items: [], complete: true };
  const certification = day?.certification;
  return {
    employeeId: employee._id,
    businessDate: date,
    revision: day?.revision ?? 0,
    plan: planView(plan),
    status: frozen ? ("READY" as const) : evaluation.status,
    ...definedFields({ issue: frozen ? undefined : evaluation.issue }),
    disposition: frozen?.disposition ?? evaluation.disposition,
    ...definedFields({
      effectiveStartAt: frozen
        ? frozen.actualStartAt
        : evaluation.effectiveStartAt,
      effectiveEndAt: frozen ? frozen.actualEndAt : evaluation.effectiveEndAt,
    }),
    workedMinutes: frozen?.workedMinutes ?? evaluation.workedMinutes,
    outsideShiftMinutes:
      frozen?.outsideShiftMinutes ?? evaluation.outsideShiftMinutes,
    ...definedFields({
      originalStartAt: frozen?.originalCaptured
        ? frozen.originalStartAt
        : day?.clockInAt,
      originalEndAt: frozen?.originalCaptured
        ? frozen.originalEndAt
        : day?.clockOutAt,
    }),
    locked: lockedPeriod !== null,
    events: await Promise.all(
      [...events]
        .sort((a, b) => a.occurredAt - b.occurredAt)
        .map(async (event) => ({
          kind: event.kind,
          occurredAt: event.occurredAt,
          source: event.source,
          actorName: await memberName(ctx, event.actorUserId, names),
        })),
    ),
    ...definedFields({
      certification:
        certification === undefined
          ? undefined
          : {
              disposition: certification.disposition,
              ...definedFields({
                startAt: certification.startAt,
                endAt: certification.endAt,
              }),
              reason: certification.reason,
              decidedAt: certification.decidedAt,
              decidedByName: await memberName(
                ctx,
                certification.decidedByUserId,
                names,
              ),
              current: certificationIsCurrent(
                certification,
                day?.revision ?? 0,
              ),
            },
      pendingCorrectionId: day?.pendingCorrectionId,
    }),
    ...(day?.certificationHistory?.length
      ? {
          priorCertifications: await Promise.all(
            [...day.certificationHistory].reverse().map(async (entry) => ({
              disposition: entry.disposition,
              ...definedFields({ startAt: entry.startAt, endAt: entry.endAt }),
              reason: entry.reason,
              decidedAt: entry.decidedAt,
              decidedByName: await memberName(
                ctx,
                entry.decidedByUserId,
                names,
              ),
            })),
          ),
        }
      : {}),
    ...(corrections.complete ? {} : { correctionsIncomplete: true as const }),
    corrections: await Promise.all(
      corrections.items.map((correction) =>
        correctionView(ctx, correction, day?.revision ?? 0, names),
      ),
    ),
  };
}
