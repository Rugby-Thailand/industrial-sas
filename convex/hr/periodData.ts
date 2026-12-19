/**
 * Shared attendance-period reads used by the period queries (`periods.ts`)
 * and the staged close (`periodClose.ts`): scope checks, the complete live
 * rows of a small roster and the period fingerprint chain.
 */
import type { Doc } from "../_generated/dataModel";
import { sha256Hex } from "../lib/idempotency";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { datesInRange } from "../model/hr/calendar";
import { dayResultReader } from "./dayResults";
import {
  MAX_PREVIEW_EMPLOYEES,
  buildPeriodRows,
  periodFingerprintText,
  type PeriodEmployee,
  type ResultOf,
  type PeriodRow,
} from "../model/hr/period";
import type { IsoDate } from "../model/hr/calendar";
import {
  employeeRosterRowsInRange,
  employmentOf,
  loadSiteDays,
  recordedDay,
  rosterAssignment,
  siteAllowed,
  siteEmployeesInRange,
  siteRosterInRange,
  siteScope,
  type Employee,
  type OrgClock,
} from "./shared";

type Period = Doc<"hrPeriods">;
type Version = Doc<"hrPeriodVersions">;
type RosterRow = Doc<"hrRosterAssignments">;

/** Pending corrections and unresolved leave both block a period's day. */
export async function periodPending(
  ctx: TenantFunctionContext,
  employeeId: string,
  period: Pick<Period, "startDate" | "endDate">,
) {
  const claims = await ctx.tenantDb
    .byIndex<Doc<"hrLeaveDayClaims">>(
      "hrLeaveDayClaims",
      "by_orgId_employeeId_businessDate",
      [{ field: "employeeId", value: employeeId }],
      {
        field: "businessDate",
        lower: { value: period.startDate, inclusive: true },
        upper: { value: period.endDate, inclusive: true },
      },
    )
    .all(datesInRange(period.startDate, period.endDate).length);
  const requests = new Map<string, Doc<"hrLeaveRequests"> | null>();
  const pending = new Set<IsoDate>();
  for (const claim of claims) {
    if (!requests.has(claim.leaveRequestId))
      requests.set(
        claim.leaveRequestId,
        await ctx.tenantDb.get<Doc<"hrLeaveRequests">>(
          "hrLeaveRequests",
          claim.leaveRequestId,
        ),
      );
    const request = requests.get(claim.leaveRequestId);
    if (
      request?.status === "PENDING" ||
      request?.status === "CANCELLATION_REQUESTED"
    )
      pending.add(claim.businessDate);
  }
  return (date: IsoDate, day: Doc<"hrAttendanceDays"> | undefined) =>
    day?.pendingCorrectionId !== undefined || pending.has(date);
}

/**
 * One employee's dated roster rows on the period's site, by date. Rows the
 * employee holds at another site never plan this site's period, matching
 * `siteRosterInRange` for a whole-site read.
 */
export async function periodRosterOf(
  ctx: TenantFunctionContext,
  employeeId: string,
  period: Pick<Period, "warehouseId" | "startDate" | "endDate">,
): Promise<ReadonlyMap<IsoDate, RosterRow>> {
  const rows = await employeeRosterRowsInRange(
    ctx,
    employeeId,
    period.startDate,
    period.endDate,
  );
  return new Map(
    [...rows].filter(([, row]) => row.warehouseId === period.warehouseId),
  );
}

/** A published version; an unpublished staged build is never history. */
export const published = (version: Version | null): version is Version =>
  version !== null && version.build === undefined;

/** One version by number: an exact indexed lookup, unbounded by listings. */
export async function versionNumbered(
  ctx: TenantFunctionContext,
  periodId: string,
  version: number,
): Promise<Version | null> {
  if (!Number.isSafeInteger(version) || version < 1) return null;
  const found = await ctx.tenantDb
    .byIndex<Version>("hrPeriodVersions", "by_orgId_periodId_version", [
      { field: "periodId", value: periodId },
      { field: "version", value: version },
    ])
    .unique();
  return published(found) ? found : null;
}

/** Select employee rows from the current published version of this closed period. */
export async function closedEmployeeRows(
  ctx: TenantFunctionContext,
  period: Period,
  employeeId: string,
  from: IsoDate,
  to: IsoDate,
) {
  const version = await versionNumbered(
    ctx,
    period._id,
    period.latestClosedVersion,
  );
  if (!version || period.status !== "CLOSED") return [];
  return await ctx.tenantDb
    .byIndex<Doc<"hrPeriodRows">>(
      "hrPeriodRows",
      "by_orgId_versionId_employeeId_businessDate",
      [
        { field: "versionId", value: version._id },
        { field: "employeeId", value: employeeId },
      ],
      {
        field: "businessDate",
        lower: { value: from, inclusive: true },
        upper: { value: to, inclusive: true },
      },
    )
    .all(datesInRange(from, to).length);
}

/**
 * The fingerprint of a period's rows: a hash chain over each employee's rows
 * in roster index order, so a staged build can extend it chunk by chunk and
 * a complete preview computes the same value.
 */
export const fingerprintSeed = async (
  period: Pick<Period, "_id" | "draftVersion">,
) => await sha256Hex(`${period._id}:${period.draftVersion}`);
export const fingerprintStep = async (
  chain: string,
  rows: readonly PeriodRow[],
) => await sha256Hex(`${chain}:${periodFingerprintText(rows)}`);

export const periodEmployee = (employee: Employee): PeriodEmployee => ({
  id: employee._id,
  code: employee.code,
  name: employee.displayName,
  employment: employmentOf(employee),
  schedule: employee.schedule,
});

/** The complete live rows of a small roster, in roster index order. */
export async function liveRows(
  ctx: TenantFunctionContext,
  period: Pick<Period, "warehouseId" | "startDate" | "endDate">,
  clock: OrgClock,
): Promise<{
  readonly rows: readonly PeriodRow[];
  readonly byEmployee: readonly (readonly PeriodRow[])[];
} | null> {
  const eligible = await siteEmployeesInRange(
    ctx,
    period.warehouseId,
    period.startDate,
    period.endDate,
    MAX_PREVIEW_EMPLOYEES,
  );
  if (eligible === null) return null;
  const [{ days, holidays }, roster] = await Promise.all([
    loadSiteDays(
      ctx,
      period.warehouseId,
      datesInRange(period.startDate, period.endDate),
    ),
    siteRosterInRange(
      ctx,
      period.warehouseId,
      period.startDate,
      period.endDate,
    ),
  ]);
  // Historical employment edits could move a worker outside the whole range.
  // Include their stored days in the preview so HR can identify the conflict.
  const included = new Map(
    eligible.map((employee) => [employee._id, employee]),
  );
  for (const { employeeId } of days.values()) {
    if (included.has(employeeId)) continue;
    const employee = await ctx.tenantDb.get<Employee>(
      "hrEmployees",
      employeeId,
    );
    if (employee && employee.warehouseId === period.warehouseId)
      included.set(employeeId, employee);
    if (included.size > MAX_PREVIEW_EMPLOYEES) return null;
  }
  const employees = [...included.values()];
  const pending = new Map<string, Awaited<ReturnType<typeof periodPending>>>(
    await Promise.all(
      employees.map(
        async (employee) =>
          [
            employee._id,
            await periodPending(ctx, employee._id, period),
          ] as const,
      ),
    ),
  );
  const results = await dayResultReader(
    ctx,
    period.startDate,
    period.endDate,
    clock.offset,
  );
  const resultOf = new Map(
    await Promise.all(
      employees.map(
        async (employee) =>
          [employee._id, await results.of(employee._id)] as const,
      ),
    ),
  ) as ReadonlyMap<string, ResultOf>;
  // The roster plans only dates the employment window already includes.
  const rows = buildPeriodRows({
    result: (id, date, row) => resultOf.get(id)?.(id, date, row),
    assignment: (id, date) => rosterAssignment(roster.get(`${id}:${date}`)),
    startDate: period.startDate,
    endDate: period.endDate,
    employees: employees.map(periodEmployee),
    offsetMinutes: clock.offset,
    now: clock.now,
    holidayName: (date) => holidays.get(date),
    recorded: (id, date) => {
      const day = days.get(`${id}:${date}`);
      return day ? recordedDay(day, clock.offset) : undefined;
    },
    pending: (id, date) => pending.get(id)!(date, days.get(`${id}:${date}`)),
  });
  return {
    rows,
    byEmployee: employees
      .map((employee) => rows.filter((row) => row.employeeId === employee._id))
      .filter((group) => group.length > 0),
  };
}

export const draftFingerprint = async (
  period: Period,
  byEmployee: readonly (readonly PeriodRow[])[],
) => {
  let chain = await fingerprintSeed(period);
  for (const rows of byEmployee) chain = await fingerprintStep(chain, rows);
  return chain;
};

/** A period the actor may read under current site scope. */
export async function scopedPeriod(
  ctx: TenantFunctionContext,
  periodId: string,
) {
  const period = await ctx.tenantDb.get<Period>("hrPeriods", periodId);
  if (period === null) return null;
  return (await siteAllowed(ctx, await siteScope(ctx), period.warehouseId))
    ? period
    : null;
}
