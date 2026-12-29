/**
 * One employee's dates as boards and reports show them. Closed periods
 * answer from their frozen rows; every other date is evaluated live, so a
 * certified correction, approved leave or a new rule shows at once.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { createQueryDocumentReader } from "../lib/queryDocumentReader";
import { memoizeLookup } from "../lib/tenantContextLookups";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  compareDates,
  inclusiveDayCount,
  isIsoDate,
  isoWeekday,
  type IsoDate,
} from "../model/hr/calendar";
import { buildPeriodRows, type PeriodRow } from "../model/hr/period";
import { timeStatus, type TotalledDay } from "../model/hr/timeStatus";
import { dayResultReader, type EmployeeResults } from "./dayResults";
import type { OvertimeEntry } from "./overtimeEntries";
import {
  HR_MAX_CHUNK,
  containsSearch,
  hrListInput,
  hrScanPage,
  staticLanes,
  type HrLaneSource,
  type HrPageSize,
} from "./pagination";
import { closedEmployeeRows, periodEmployee } from "./periodData";
import { reachLanes, timeReview, type TimeScope } from "./reach";
import {
  MAX_HR_EMPLOYEE_SCAN,
  authorizedSiteLanes,
  definedFields,
  employedInRange,
  employeeDaysInRange,
  employeeRosterInRange,
  employeesInRange,
  holidaysInRange,
  planFromStored,
  planView,
  recordedDay,
  scopedSites,
  scopedSitesAnyStatus,
  siteAllowed,
  siteEmployeesInRange,
  siteOf,
  sitePeriodsEndingFrom,
  type AttendanceDay,
  type Employee,
  type OrgClock,
  type ReviewScope,
} from "./shared";

export const MAX_TIME_DAYS = 31;
/** A whole-set answer reads this many employee dates at most. */
const MAX_WHOLE_CELLS = 3100;
const MAX_WHOLE_EMPLOYEES = 200;
const MAX_EVENTS = 2000;
/** People one request works out when most of them are left out again. */
const SPARSE_CHUNK = 50;
/** Sites a filtered list may finish after the one it was reading. */
const PEEKED_LANES = 8;
/** People worked out at once; each makes about ten reads of their own. */
const ROWS_TOGETHER = 25;

export const timeFilterArgs = {
  clockRefresh: v.optional(v.number()),
  from: v.string(),
  to: v.string(),
  warehouseId: v.optional(v.string()),
  departmentId: v.optional(v.string()),
  employeeId: v.optional(v.string()),
  search: v.optional(v.string()),
};
export interface TimeFilter {
  readonly from: string;
  readonly to: string;
  readonly warehouseId?: string | undefined;
  readonly departmentId?: string | undefined;
  readonly employeeId?: string | undefined;
  readonly search?: string | undefined;
}

type Refused = { readonly ok: false; readonly code: string };
const refused = (code: string): Refused => ({ ok: false, code });

/** The asked range up to today; attendance after today does not exist. */
export function timeRange(
  from: string,
  to: string,
  today: IsoDate,
):
  | Refused
  | { readonly ok: true; readonly from: IsoDate; readonly to: IsoDate } {
  if (!isIsoDate(from) || !isIsoDate(to) || compareDates(from, to) > 0)
    return refused("RANGE_INVALID");
  if (inclusiveDayCount(from, to) > MAX_TIME_DAYS)
    return refused("RANGE_TOO_LARGE");
  return { ok: true, from, to: compareDates(to, today) > 0 ? today : to };
}

export interface TimeDay extends TotalledDay {
  readonly date: IsoDate;
  readonly weekday: number;
  readonly plan: ReturnType<typeof planView>;
  readonly clockInAt: number | null;
  readonly clockOutAt: number | null;
  /** Times that count, after a certified correction. */
  readonly startAt: number | null;
  readonly endAt: number | null;
  readonly outsideShiftMinutes: number;
  readonly status: PeriodRow["status"];
  readonly issue: string | null;
  readonly disposition: PeriodRow["disposition"];
  readonly leaveMinutes: number;
  /** Leave for some hours of the day, not for all of it. */
  readonly leavePart: boolean;
  /** Only for who may read the leave itself. */
  readonly leavePayPercent?: number | undefined;
  readonly closed: boolean;
}

export async function overtimeInRange(
  ctx: TenantFunctionContext,
  employeeId: string,
  from: IsoDate,
  to: IsoDate,
): Promise<readonly OvertimeEntry[]> {
  return await ctx.tenantDb
    .byIndex<OvertimeEntry>(
      "hrOvertimeEntries",
      "by_orgId_employeeId_businessDate",
      [{ field: "employeeId", value: employeeId }],
      {
        field: "businessDate",
        lower: { value: from, inclusive: true },
        upper: { value: to, inclusive: true },
      },
    )
    .all(MAX_EVENTS);
}

/** A frozen row; versions closed before punches were kept show the day's. */
const frozenRow = (
  row: Doc<"hrPeriodRows">,
  day: AttendanceDay | undefined,
): PeriodRow => {
  const startedAt = row.originalCaptured ? row.originalStartAt : day?.clockInAt;
  const endedAt = row.originalCaptured ? row.originalEndAt : day?.clockOutAt;
  return {
    employeeId: row.employeeId,
    employeeCode: row.employeeCode,
    employeeName: row.employeeName,
    businessDate: row.businessDate,
    plan: planFromStored(row.plan),
    ...definedFields({
      originalStartAt: startedAt,
      originalEndAt: endedAt,
      actualStartAt: row.actualStartAt,
      actualEndAt: row.actualEndAt,
      correctionReason: row.correctionReason,
      result: row.result,
    }),
    workedMinutes: row.workedMinutes,
    outsideShiftMinutes: row.outsideShiftMinutes,
    status: "READY",
    disposition: row.disposition,
    recorded: day !== undefined,
  };
};

const plannedMinutes = (plan: PeriodRow["plan"]) =>
  plan.kind === "SCHEDULED"
    ? Math.floor((plan.endAt - plan.startAt) / 60_000) - plan.breakMinutes
    : 0;

const withoutLeavePay = ({
  leavePayPercent: _pay,
  ...day
}: TimeDay): TimeDay => {
  void _pay;
  return day;
};

const idOf = (row: { readonly _id: string }) => row._id;

/** Loads site facts once, then any number of employees. */
export function timeDayReader(
  ctx: TenantFunctionContext,
  from: IsoDate,
  to: IsoDate,
  clock: OrgClock,
  /** See `leaveReader`; the others are not told what leave pays. */
  mayReadLeave: (employee: Employee) => Promise<boolean>,
) {
  const results = dayResultReader(ctx, from, to, clock.offset);
  const siteFacts = memoizeLookup(async (warehouseId: string) => {
    const [site, holidays, periods] = await Promise.all([
      ctx.tenantDb.get<Doc<"warehouses">>("warehouses", warehouseId),
      holidaysInRange(ctx, warehouseId, from, to),
      sitePeriodsEndingFrom(ctx, warehouseId, from),
    ]);
    return {
      site,
      holidays,
      closed: periods.filter(
        (period) =>
          period.status === "CLOSED" && compareDates(period.startDate, to) <= 0,
      ),
    };
  });

  const read = async (employee: Employee): Promise<readonly TimeDay[]> => {
    if (compareDates(from, to) > 0) return [];
    const { holidays, closed } = await siteFacts(employee.warehouseId);
    const reader = await results;
    const [recorded, roster, facts, overtime, frozen] = await Promise.all([
      employeeDaysInRange(ctx, employee._id, from, to),
      employeeRosterInRange(ctx, employee, from, to),
      reader.factsOf(employee._id),
      overtimeInRange(ctx, employee._id, from, to),
      Promise.all(
        closed.map((period) =>
          closedEmployeeRows(ctx, period, employee, from, to),
        ),
      ),
    ]);
    const closedRows = new Map(
      frozen
        .flat()
        .map((row) => [
          row.businessDate,
          frozenRow(row, recorded.get(row.businessDate)),
        ]),
    );
    const payable = new Map<IsoDate, number>();
    for (const entry of overtime)
      if (entry.status !== "VOID")
        payable.set(
          entry.businessDate,
          (payable.get(entry.businessDate) ?? 0) + entry.payableMinutes,
        );
    const live = buildPeriodRows({
      result: facts.result,
      assignment: (_id, date) => roster.get(date),
      startDate: from,
      endDate: to,
      employees: [periodEmployee(employee)],
      offsetMinutes: clock.offset,
      now: clock.now,
      holidayName: (date) => holidays.get(date),
      recorded: (_id, date) => {
        const day = recorded.get(date);
        return day ? recordedDay(day, clock.offset) : undefined;
      },
      pending: (_id, date) => facts.pending(date, recorded.get(date)),
    });
    // A closed period answers for all its dates, as the employee's own page.
    const inClosed = (date: IsoDate) =>
      closed.some(
        (period) =>
          compareDates(period.startDate, date) <= 0 &&
          compareDates(date, period.endDate) <= 0,
      );
    const dates = new Map(
      live
        .filter((row) => !inClosed(row.businessDate))
        .map((row) => [row.businessDate, row]),
    );
    for (const [date, row] of closedRows) dates.set(date, row);
    return [...dates]
      .sort(([a], [b]) => compareDates(a, b))
      .map(([date, row]) =>
        timeDay(date, row, {
          closed: closedRows.has(date),
          overtimeMinutes: payable.get(date) ?? 0,
          facts,
          rules: reader.rulesOn(date),
          now: clock.now,
        }),
      );
  };
  return {
    siteFacts,
    daysOf: memoizeLookup(async (employee: Employee) => {
      const [all, tells] = await Promise.all([
        read(employee),
        mayReadLeave(employee),
      ]);
      return tells ? all : all.map(withoutLeavePay);
    }, idOf),
  };
}

function timeDay(
  date: IsoDate,
  row: PeriodRow,
  input: {
    readonly closed: boolean;
    readonly overtimeMinutes: number;
    readonly facts: EmployeeResults;
    readonly rules: Parameters<typeof timeStatus>[2];
    readonly now: number;
  },
): TimeDay {
  const leave = input.facts.leave.get(date);
  const payPercent = row.result?.leavePayPercent ?? leave?.payPercent;
  return {
    date,
    weekday: isoWeekday(date),
    plan: planView(row.plan),
    clockInAt: row.originalStartAt ?? null,
    clockOutAt: row.originalEndAt ?? null,
    startAt: row.actualStartAt ?? null,
    endAt: row.actualEndAt ?? null,
    workedMinutes: row.workedMinutes,
    outsideShiftMinutes: row.outsideShiftMinutes,
    overtimeMinutes: input.overtimeMinutes,
    status: row.status,
    issue: row.issue ?? null,
    disposition: row.disposition,
    ...timeStatus(row, input.now, input.rules, leave),
    leaveMinutes:
      payPercent === undefined && row.disposition !== "LEAVE"
        ? 0
        : (row.result?.leaveMinutes ??
          leave?.partial?.minutes ??
          plannedMinutes(row.plan)),
    leavePart:
      leave === undefined
        ? row.result?.leaveMinutes !== undefined
        : leave.partial !== undefined,
    ...(payPercent === undefined ? {} : { leavePayPercent: payPercent }),
    closed: input.closed,
  };
}

/* Who is included ---------------------------------------------------------- */

/** A `TimeScope` for time; leave and exports pass the plain review scope. */
type Scope = ReviewScope | TimeScope;
const readsClosedSites = (scope: Scope) =>
  "closedSites" in scope && scope.closedSites === true;

/**
 * Whether the actor may see this employee's attendance. HR also sees their
 * own row: reading it decides nothing, and a total without it is wrong.
 */
async function visibility(
  ctx: TenantFunctionContext,
  scope: Scope,
  employee: Employee,
  grants: Map<string, Promise<boolean>>,
  laneKey?: string,
): Promise<boolean | "LIMIT_EXCEEDED"> {
  const { blocker, lane } = await timeReview(ctx, scope, employee, grants);
  if (blocker === "LIMIT_EXCEEDED") return blocker;
  if (lane !== null && laneKey !== undefined && lane !== laneKey) return false;
  return (
    blocker === null ||
    (blocker === "SELF_REVIEW" &&
      scope.admin &&
      (await siteAllowed(ctx, scope.sites, employee.warehouseId, grants)))
  );
}

const matches = (employee: Employee, filter: TimeFilter, search: string) =>
  (filter.employeeId === undefined || employee._id === filter.employeeId) &&
  (filter.warehouseId === undefined ||
    employee.warehouseId === filter.warehouseId) &&
  (filter.departmentId === undefined ||
    employee.departmentId === filter.departmentId) &&
  containsSearch(search, employee.code, employee.displayName) &&
  employedInRange(employee, filter.from, filter.to);

const searchOf = (filter: TimeFilter) => {
  const input = hrListInput({ search: filter.search });
  return input.ok ? input.search : null;
};

/**
 * Every employee the filter names, in code order, or null when the answer
 * would need more reads than one query may make: narrow by site,
 * department or dates then. A partial total is never returned.
 */
export async function wholeSet(
  ctx: TenantFunctionContext,
  scope: Scope,
  filter: TimeFilter,
  /** More for an answer that reads no days of the people. */
  most?: number,
): Promise<readonly Employee[] | null> {
  if (compareDates(filter.from, filter.to) > 0) return [];
  const max =
    most ??
    Math.min(
      MAX_WHOLE_EMPLOYEES,
      Math.floor(MAX_WHOLE_CELLS / inclusiveDayCount(filter.from, filter.to)),
    );
  const search = searchOf(filter);
  if (search === null) return null;
  const budget = { remaining: MAX_HR_EMPLOYEE_SCAN };
  // By ID: somebody may be in a team and in a department of the actor.
  const found = new Map<string, Employee>();
  const add = (rows: readonly Employee[] | null) => {
    if (rows === null) return false;
    for (const row of rows)
      if (matches(row, filter, search)) found.set(row._id, row);
    return found.size <= max;
  };
  if (filter.employeeId !== undefined) {
    const one = await ctx.tenantDb.get<Employee>(
      "hrEmployees",
      filter.employeeId,
    );
    add(one === null ? [] : [one]);
  } else if (!scope.admin) {
    for (const lane of reachLanes(scope))
      if (
        !add(
          await employeesInRange(
            ctx.tenantDb.byIndex<Employee>(
              "hrEmployees",
              lane.index,
              lane.equality,
            ),
            filter.from,
            filter.to,
            budget.remaining,
            budget,
          ),
        )
      )
        return null;
  } else {
    const sites = [];
    if (filter.warehouseId !== undefined) sites.push(filter.warehouseId);
    else {
      const all = await (
        readsClosedSites(scope) ? scopedSitesAnyStatus : scopedSites
      )(ctx, scope.sites);
      if (!all.complete) return null;
      sites.push(...all.sites.map((site) => site._id));
    }
    if (filter.departmentId !== undefined) {
      // One department, instead of everybody at every site.
      const rows = await employeesInRange(
        ctx.tenantDb.byIndex<Employee>("hrEmployees", "by_orgId_departmentId", [
          { field: "departmentId", value: filter.departmentId },
        ]),
        filter.from,
        filter.to,
        budget.remaining,
        budget,
      );
      const read = new Set<string>(sites);
      if (!add(rows && rows.filter((row) => read.has(row.warehouseId))))
        return null;
    } else
      for (const warehouseId of sites)
        if (
          !add(
            await siteEmployeesInRange(
              ctx,
              warehouseId,
              filter.from,
              filter.to,
              MAX_HR_EMPLOYEE_SCAN,
              budget,
            ),
          )
        )
          return null;
  }
  const grants = new Map<string, Promise<boolean>>();
  const visible: Employee[] = [];
  for (const employee of found.values()) {
    const seen = await visibility(ctx, scope, employee, grants);
    if (seen === "LIMIT_EXCEEDED") return null;
    if (seen) visible.push(employee);
  }
  return visible.sort((a, b) =>
    a.code < b.code ? -1 : a.code > b.code ? 1 : 0,
  );
}

/**
 * A page of employees the filter names. `hydrate` may return null to leave
 * an employee out, for example when a chip filter matches none of the days.
 */
export async function timePage<Row>(
  ctx: TenantFunctionContext,
  scope: Scope,
  filter: TimeFilter,
  input: {
    readonly surface: string;
    readonly criteria?: Record<string, unknown>;
    readonly pageSize: HrPageSize;
    readonly cursor?: string | undefined;
    readonly scanCursor?: string | undefined;
    /**
     * Whom `rowOf` answers null for; `SOME` unless told. With `NOBODY` only
     * the people a page shows are worked out, and with `MOST` one request
     * looks at more of them.
     */
    readonly leavesOut?: "NOBODY" | "SOME" | "MOST";
    /** People one request may work out, when one can cost very many reads. */
    readonly atMost?: number;
    readonly rowOf: (employee: Employee) => Promise<Row | null>;
  },
) {
  let lanes: HrLaneSource;
  if (filter.warehouseId !== undefined) {
    if ((await siteOf(ctx, scope.sites, filter.warehouseId)) === null)
      return refused("SITE_UNAVAILABLE");
  }
  const reach = scope.admin ? null : reachLanes(scope);
  if (reach !== null) lanes = staticLanes(reach);
  else if (filter.warehouseId !== undefined)
    lanes = staticLanes([
      {
        key: filter.warehouseId,
        index: "by_orgId_warehouseId_code",
        equality: [{ field: "warehouseId", value: filter.warehouseId }],
      },
    ]);
  else
    lanes = (
      await authorizedSiteLanes(ctx, scope.sites, {
        activeOnly: !readsClosedSites(scope),
        lane: (site) => ({
          index: "by_orgId_warehouseId_code",
          equality: [{ field: "warehouseId", value: site._id }],
        }),
      })
    ).source;
  const search = searchOf(filter);
  if (search === null) return refused("SEARCH_INVALID");
  const grants = new Map<string, Promise<boolean>>();
  const rowOf = memoizeLookup(input.rowOf, idOf);
  const { leavesOut = "SOME" } = input;
  const narrow =
    search !== "" ||
    filter.departmentId !== undefined ||
    filter.employeeId !== undefined;
  let complete = true;
  const page = await hrScanPage(ctx, {
    surface: input.surface,
    criteria: {
      ...input.criteria,
      from: filter.from,
      to: filter.to,
      site: filter.warehouseId ?? null,
      department: filter.departmentId ?? null,
      employee: filter.employeeId ?? null,
      search,
      // A stand-in that began or ended starts the list again.
      reach:
        reach?.map((lane) => lane.key) ??
        (readsClosedSites(scope) ? "EVERY_SITE" : null),
    },
    pageSize: input.pageSize,
    cursor: input.cursor,
    scanCursor: input.scanCursor,
    table: "hrEmployees",
    lanes: compareDates(filter.from, filter.to) > 0 ? [] : lanes,
    // Whom a filter on the employee itself leaves out costs nothing, so each
    // request looks through as many people as it may, of the next sites too
    // as long as only the page itself is worked out.
    chunk: Math.min(
      input.atMost ?? HR_MAX_CHUNK,
      narrow
        ? HR_MAX_CHUNK
        : leavesOut === "MOST"
          ? SPARSE_CHUNK
          : input.pageSize,
    ),
    peekLanes: narrow && leavesOut === "NOBODY" ? PEEKED_LANES : 0,
    concurrency: ROWS_TOGETHER,
    match: async (employee: Employee, lane) => {
      if (!matches(employee, filter, search)) return false;
      const seen = await visibility(ctx, scope, employee, grants, lane?.key);
      if (seen === "LIMIT_EXCEEDED") complete = false;
      return seen === true;
    },
    ...(leavesOut === "NOBODY"
      ? {}
      : {
          keep: async (employee: Employee) => (await rowOf(employee)) !== null,
        }),
    hydrate: rowOf,
  });
  return complete ? { ok: true as const, ...page } : refused("LIMIT_EXCEEDED");
}

/** Who an attendance row belongs to; names are read once per answer. */
export function employeeLabels(ctx: TenantFunctionContext) {
  const department = createQueryDocumentReader(ctx.tenantDb, "hrDepartments");
  const site = createQueryDocumentReader(ctx.tenantDb, "warehouses");
  return async (employee: Employee) => ({
    employeeId: employee._id,
    code: employee.code,
    name: employee.displayName,
    siteCode: (await site(employee.warehouseId))?.code ?? "",
    departmentId: employee.departmentId ?? null,
    departmentName:
      employee.departmentId === undefined
        ? null
        : ((await department(employee.departmentId))?.name ?? null),
  });
}

/* Punches ------------------------------------------------------------------ */

export interface Punch {
  readonly eventId: string;
  readonly kind: Doc<"hrAttendanceEvents">["kind"];
  readonly date: IsoDate;
  readonly occurredAt: number;
  readonly source: Doc<"hrAttendanceEvents">["source"];
  readonly method: string;
  readonly placeName: string | null;
  readonly distanceMeters: number | null;
  readonly hasSelfie: boolean;
  readonly deviceName: string | null;
}

/** One employee's punches in date order; place names are read once. */
export function punchReader(
  ctx: TenantFunctionContext,
  from: IsoDate,
  to: IsoDate,
) {
  const place = createQueryDocumentReader(ctx.tenantDb, "hrClockPlaces");
  const device = createQueryDocumentReader(ctx.tenantDb, "hrClockDevices");
  return async (employeeId: string): Promise<readonly Punch[]> => {
    if (compareDates(from, to) > 0) return [];
    const events = await ctx.tenantDb
      .byIndex<Doc<"hrAttendanceEvents">>(
        "hrAttendanceEvents",
        "by_orgId_employeeId_businessDate",
        [{ field: "employeeId", value: employeeId }],
        {
          field: "businessDate",
          lower: { value: from, inclusive: true },
          upper: { value: to, inclusive: true },
        },
      )
      .all(MAX_EVENTS);
    return await Promise.all(
      [...events]
        .sort((a, b) => a.occurredAt - b.occurredAt)
        .map(async (event) => ({
          eventId: event._id,
          kind: event.kind,
          date: event.businessDate,
          occurredAt: event.occurredAt,
          source: event.source,
          method: event.method ?? "APP",
          placeName:
            event.placeId === undefined
              ? null
              : ((await place(event.placeId))?.name ?? null),
          distanceMeters: event.distanceMeters ?? null,
          hasSelfie: event.selfieId !== undefined,
          deviceName:
            event.deviceId === undefined
              ? null
              : ((await device(event.deviceId))?.name ?? null),
        })),
    );
  };
}
