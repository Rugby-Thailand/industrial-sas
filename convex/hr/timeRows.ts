/**
 * One employee's dates as boards and reports show them. Closed periods
 * answer from their frozen rows; every other date is evaluated live, so a
 * certified correction, approved leave or a new rule shows at once.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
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
  containsSearch,
  hrListInput,
  hrScanPage,
  staticLanes,
  type HrLaneSource,
  type HrPageSize,
} from "./pagination";
import {
  closedEmployeeRows,
  periodEmployee,
  periodPending,
} from "./periodData";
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
  const sites = new Map<
    string,
    Promise<{
      readonly site: Doc<"warehouses"> | null;
      readonly holidays: ReadonlyMap<IsoDate, string>;
      readonly closed: readonly Doc<"hrPeriods">[];
    }>
  >();
  const siteFacts = (warehouseId: string) => {
    let facts = sites.get(warehouseId);
    if (facts === undefined) {
      facts = (async () => {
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
              period.status === "CLOSED" &&
              compareDates(period.startDate, to) <= 0,
          ),
        };
      })();
      sites.set(warehouseId, facts);
    }
    return facts;
  };

  const read = async (employee: Employee): Promise<readonly TimeDay[]> => {
    if (compareDates(from, to) > 0) return [];
    const range = {
      warehouseId: employee.warehouseId,
      startDate: from,
      endDate: to,
    };
    const { holidays, closed } = await siteFacts(employee.warehouseId);
    const reader = await results;
    const [recorded, roster, pending, facts, overtime, frozen] =
      await Promise.all([
        employeeDaysInRange(ctx, employee._id, from, to),
        employeeRosterInRange(ctx, employee, from, to),
        periodPending(ctx, employee._id, range),
        reader.factsOf(employee._id),
        overtimeInRange(ctx, employee._id, from, to),
        Promise.all(
          closed.map((period) =>
            closedEmployeeRows(ctx, period, employee._id, from, to),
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
      pending: (_id, date) => pending(date, recorded.get(date)),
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
  const cache = new Map<string, Promise<readonly TimeDay[]>>();
  return {
    siteFacts,
    daysOf: (employee: Employee) => {
      let days = cache.get(employee._id);
      if (days === undefined) {
        days = Promise.all([read(employee), mayReadLeave(employee)]).then(
          ([all, tells]) => (tells ? all : all.map(withoutLeavePay)),
        );
        cache.set(employee._id, days);
      }
      return days;
    },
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
    ...(payPercent === undefined ? {} : { leavePayPercent: payPercent }),
    closed: input.closed,
  };
}

/* Who is included ---------------------------------------------------------- */

/** A `TimeScope` for time; leave and exports pass the plain review scope. */
type Scope = ReviewScope | TimeScope;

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
): Promise<readonly Employee[] | null> {
  if (compareDates(filter.from, filter.to) > 0) return [];
  const max = Math.min(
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
      const all = await scopedSites(ctx, scope.sites);
      if (!all.complete) return null;
      sites.push(...all.sites.map((site) => site._id));
    }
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
        activeOnly: true,
        lane: (site) => ({
          index: "by_orgId_warehouseId_code",
          equality: [{ field: "warehouseId", value: site._id }],
        }),
      })
    ).source;
  const search = searchOf(filter);
  if (search === null) return refused("SEARCH_INVALID");
  const grants = new Map<string, Promise<boolean>>();
  const rows = new Map<string, Promise<Row | null>>();
  const rowOf = (employee: Employee) => {
    let row = rows.get(employee._id);
    if (row === undefined) {
      row = input.rowOf(employee);
      rows.set(employee._id, row);
    }
    return row;
  };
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
      reach: reach?.map((lane) => lane.key) ?? null,
    },
    pageSize: input.pageSize,
    cursor: input.cursor,
    scanCursor: input.scanCursor,
    table: "hrEmployees",
    lanes: compareDates(filter.from, filter.to) > 0 ? [] : lanes,
    chunk: input.pageSize,
    peekLanes: 0,
    match: async (employee: Employee, lane) => {
      if (!matches(employee, filter, search)) return false;
      const seen = await visibility(ctx, scope, employee, grants, lane?.key);
      if (seen === "LIMIT_EXCEEDED") complete = false;
      return seen === true && (await rowOf(employee)) !== null;
    },
    hydrate: async (employee) => (await rowOf(employee))!,
  });
  return complete ? { ok: true as const, ...page } : refused("LIMIT_EXCEEDED");
}

/** Who an attendance row belongs to; names are read once per answer. */
export function employeeLabels(ctx: TenantFunctionContext) {
  const departments = new Map<string, Promise<string | null>>();
  const sites = new Map<string, Promise<string>>();
  const departmentName = (id: string) => {
    let name = departments.get(id);
    if (name === undefined) {
      name = ctx.tenantDb
        .get<Doc<"hrDepartments">>("hrDepartments", id)
        .then((row) => row?.name ?? null);
      departments.set(id, name);
    }
    return name;
  };
  const siteCode = (id: string) => {
    let code = sites.get(id);
    if (code === undefined) {
      code = ctx.tenantDb
        .get<Doc<"warehouses">>("warehouses", id)
        .then((row) => row?.code ?? "");
      sites.set(id, code);
    }
    return code;
  };
  return async (employee: Employee) => ({
    employeeId: employee._id,
    code: employee.code,
    name: employee.displayName,
    siteCode: await siteCode(employee.warehouseId),
    departmentId: employee.departmentId ?? null,
    departmentName:
      employee.departmentId === undefined
        ? null
        : await departmentName(employee.departmentId),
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
  const names = new Map<string, Promise<string | null>>();
  const nameOf = (table: "hrClockPlaces" | "hrClockDevices", id: string) => {
    let name = names.get(id);
    if (name === undefined) {
      name = ctx.tenantDb
        .get<Doc<"hrClockPlaces"> | Doc<"hrClockDevices">>(table, id)
        .then((row) => row?.name ?? null);
      names.set(id, name);
    }
    return name;
  };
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
              : await nameOf("hrClockPlaces", event.placeId),
          distanceMeters: event.distanceMeters ?? null,
          hasSelfie: event.selfieId !== undefined,
          deviceName:
            event.deviceId === undefined
              ? null
              : await nameOf("hrClockDevices", event.deviceId),
        })),
    );
  };
}
