/**
 * Supervisor and HR review: the scoped exception queue, a day's detail, and
 * the two decisions — a correction request (certify / return) and an
 * exception disposition (worked, absent, external leave, nonworking).
 *
 * Every decision re-reads the employee, checks scope and the reporting
 * relationship, refuses self-review, closed periods and stale revisions, and
 * writes the decision with its audit row atomically.
 */
import { v } from "convex/values";
import { workedIntervalBlocker } from "./intervalIntegrity";

import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  certificationIsCurrent,
  evaluateDay,
  resolveProposedInterval,
  type Disposition,
} from "../model/hr/attendance";
import {
  compareDates,
  datesInRange,
  inclusiveDayCount,
  isIsoDate,
} from "../model/hr/calendar";
import { normalizeReason } from "../model/hr/employee";
import { buildPeriodRows } from "../model/hr/period";
import { isEmployedOn, startBelongsToDate } from "../model/hr/schedule";
import { buildDayDetail, correctionView } from "./dayDetail";
import { deliverNotification } from "./notifications";
import {
  containsSearch,
  hrListInput,
  hrPageArgs,
  hrScanPage,
  staticLanes,
  type HrLaneSource,
} from "./pagination";
import {
  hasCapturedPlan,
  storedPlan,
  MAX_SITE_EMPLOYEES,
  MAX_HR_EMPLOYEE_SCAN,
  employeesInRange,
  employedInRange,
  siteEmployeesInRange,
  retainReviewer,
  periodLockCode,
  periodLockReader,
  dayOf,
  employeeDaysInRange,
  employeeRosterInRange,
  employmentOf,
  ensureDay,
  fail,
  holidaysInRange,
  hrCommand,
  livePlan,
  loadSiteDays,
  rosterAssignment,
  siteRosterInRange,
  localTimeValidator,
  orgClock,
  planFromStored,
  recordedDay,
  authorizedSiteLanes,
  reviewAccess,
  reviewBlocker,
  reviewScope,
  scopedSites,
  siteOf,
  type Employee,
  type MemberNameCache,
  type SiteOrder,
  type ReviewScope,
} from "./shared";

const REVIEW = HR_PERMISSION.teamReview;
export const MAX_QUEUE_DAYS = 31;
export const MAX_QUEUE_EMPLOYEES = 200;
export const MAX_QUEUE_ITEMS = 500;

async function reviewableEmployees(
  ctx: TenantFunctionContext,
  scope: ReviewScope,
  warehouseId: string | undefined,
  from: string,
  to: string,
): Promise<readonly Employee[] | null> {
  let candidates: Employee[] = [];
  // An incomplete site scope could hide reports: refuse visibly instead.
  if (!scope.sites.complete) return null;
  const budget = { remaining: MAX_HR_EMPLOYEE_SCAN };
  if (scope.admin) {
    const { sites, complete } = await scopedSites(ctx, scope.sites);
    if (!complete) return null;
    for (const site of sites) {
      if (warehouseId !== undefined && site._id !== warehouseId) continue;
      const rows = await siteEmployeesInRange(
        ctx,
        site._id,
        from,
        to,
        MAX_SITE_EMPLOYEES,
        budget,
      );
      if (rows === null) return null;
      candidates.push(...rows);
    }
  } else {
    const rows = await employeesInRange(
      ctx.tenantDb.byIndex<Employee>(
        "hrEmployees",
        "by_orgId_supervisorUserId",
        [{ field: "supervisorUserId", value: scope.actorUserId }],
      ),
      from,
      to,
      MAX_SITE_EMPLOYEES,
      budget,
    );
    if (rows === null) return null;
    candidates = rows.filter(
      (employee) =>
        warehouseId === undefined || employee.warehouseId === warehouseId,
    );
  }
  const visible: Employee[] = [];
  for (const employee of candidates) {
    const blocker = await reviewBlocker(ctx, scope, employee);
    if (blocker === "LIMIT_EXCEEDED") return null;
    if (blocker === null) visible.push(employee);
  }
  return visible.length > MAX_QUEUE_EMPLOYEES ? null : visible;
}

export const queue = queryWithOrg({
  args: {
    clockRefresh: v.optional(v.number()),
    from: v.string(),
    to: v.string(),
    warehouseId: v.optional(v.id("warehouses")),
  },
  returns: v.any(),
  permissionCode: REVIEW,
  target: { table: "hrAttendanceDays" },
  handler: async (ctx, args) => {
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    if (!isIsoDate(args.from) || !isIsoDate(args.to))
      return { ok: false as const, code: "RANGE_INVALID" };
    const count = inclusiveDayCount(args.from, args.to);
    if (count < 1) return { ok: false as const, code: "RANGE_INVALID" };
    if (count > MAX_QUEUE_DAYS)
      return { ok: false as const, code: "RANGE_TOO_LARGE" };
    const to = compareDates(args.to, clock.today) > 0 ? clock.today : args.to;
    const scope = await reviewScope(ctx);
    const employees = await reviewableEmployees(
      ctx,
      scope,
      args.warehouseId,
      args.from,
      to,
    );
    if (employees === null)
      return { ok: false as const, code: "LIMIT_EXCEEDED" };
    if (compareDates(args.from, to) > 0)
      return { ok: true as const, items: [], today: clock.today };

    const dates = datesInRange(args.from, to);
    const bySite = new Map<string, Employee[]>();
    for (const employee of employees) {
      const list = bySite.get(employee.warehouseId) ?? [];
      list.push(employee);
      bySite.set(employee.warehouseId, list);
    }
    const items = [];
    for (const [warehouseId, siteEmployees] of bySite) {
      const site = await ctx.tenantDb.get<Doc<"warehouses">>(
        "warehouses",
        warehouseId,
      );
      const [{ days, holidays }, roster] = await Promise.all([
        loadSiteDays(ctx, warehouseId, dates),
        siteRosterInRange(ctx, warehouseId, args.from, to),
      ]);
      const rows = buildPeriodRows({
        assignment: (id, date) => rosterAssignment(roster.get(`${id}:${date}`)),
        startDate: args.from,
        endDate: to,
        employees: siteEmployees.map((employee) => ({
          id: employee._id,
          code: employee.code,
          name: employee.displayName,
          employment: employmentOf(employee),
          schedule: employee.schedule,
        })),
        offsetMinutes: clock.offset,
        now: clock.now,
        holidayName: (date) => holidays.get(date),
        recorded: (id, date) => {
          const day = days.get(`${id}:${date}`);
          return day ? recordedDay(day, clock.offset) : undefined;
        },
        pending: (id, date) =>
          days.get(`${id}:${date}`)?.pendingCorrectionId !== undefined,
      });
      const locked = periodLockReader(ctx, warehouseId, dates);
      for (const row of rows) {
        if (row.status === "EXCEPTION" && (await locked(row.businessDate)))
          continue;
        const day = days.get(`${row.employeeId}:${row.businessDate}`);
        const certified =
          day !== undefined &&
          certificationIsCurrent(day.certification, day.revision) &&
          row.status === "READY";
        if (row.status !== "EXCEPTION" && !certified) continue;
        items.push({
          employeeId: row.employeeId,
          employeeCode: row.employeeCode,
          employeeName: row.employeeName,
          siteCode: site?.code ?? "",
          businessDate: row.businessDate,
          status: row.status,
          issue: row.issue,
          disposition: row.disposition,
          revision: day?.revision ?? 0,
          pendingCorrectionId: day?.pendingCorrectionId,
          certified,
        });
      }
    }
    items.sort((a, b) =>
      a.businessDate === b.businessDate
        ? a.employeeCode < b.employeeCode
          ? -1
          : 1
        : a.businessDate < b.businessDate
          ? 1
          : -1,
    );
    // Never a silently truncated queue: too many items is a visible limit.
    if (items.length > MAX_QUEUE_ITEMS)
      return { ok: false as const, code: "LIMIT_EXCEEDED" };
    return { ok: true as const, complete: true, items, today: clock.today };
  },
});

/** Employees whose days one review page request evaluates at most. */
export const REVIEW_PAGE_CHUNK = 20;

/**
 * The review queue, paged by employee before any day is evaluated. Each
 * page lists up to `pageSize` employees that have at least one day in the
 * chosen tab, each with all of their days in the range, so every open issue
 * of the authorized team is reachable without a total item cap. Days are
 * evaluated only for the employees read by this request (point reads per
 * employee day), never for a whole site.
 */
export const queuePage = queryWithOrg({
  args: {
    clockRefresh: v.optional(v.number()),
    ...hrPageArgs,
    from: v.string(),
    to: v.string(),
    // A string, so a stale or edited URL answers SITE_UNAVAILABLE.
    warehouseId: v.optional(v.string()),
    tab: v.optional(v.union(v.literal("OPEN"), v.literal("CERTIFIED"))),
    search: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: REVIEW,
  target: { table: "hrAttendanceDays" },
  handler: async (ctx, args) => {
    const input = hrListInput(args);
    if (!input.ok) return input;
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    if (!isIsoDate(args.from) || !isIsoDate(args.to))
      return { ok: false as const, code: "RANGE_INVALID" };
    const count = inclusiveDayCount(args.from, args.to);
    if (count < 1) return { ok: false as const, code: "RANGE_INVALID" };
    if (count > MAX_QUEUE_DAYS)
      return { ok: false as const, code: "RANGE_TOO_LARGE" };
    const to = compareDates(args.to, clock.today) > 0 ? clock.today : args.to;
    const tab = args.tab ?? "OPEN";
    const scope = await reviewScope(ctx);
    // Exact site authorization, so a site beyond the preloaded scope bound
    // stays reviewable and a revoked one does not.
    const grants = new Map<string, Promise<boolean>>();
    const byCode = (site: Doc<"warehouses">) => ({
      index: "by_orgId_warehouseId_code",
      equality: [{ field: "warehouseId", value: site._id }],
    });
    let lanes: HrLaneSource;
    let order: SiteOrder | "site" | "reports" = "site";
    if (args.warehouseId !== undefined) {
      const site = await siteOf(ctx, scope.sites, args.warehouseId);
      if (site === null)
        return { ok: false as const, code: "SITE_UNAVAILABLE" };
    }
    if (scope.admin && args.warehouseId !== undefined) {
      lanes = staticLanes([
        {
          key: args.warehouseId,
          index: "by_orgId_warehouseId_code",
          equality: [{ field: "warehouseId", value: args.warehouseId }],
        },
      ]);
    } else if (scope.admin) {
      const all = await authorizedSiteLanes(ctx, scope.sites, {
        activeOnly: true,
        lane: byCode,
      });
      lanes = all.source;
      order = all.order;
    } else {
      order = "reports";
      lanes = staticLanes([
        {
          key: "reports",
          index: "by_orgId_supervisorUserId",
          equality: [{ field: "supervisorUserId", value: scope.actorUserId }],
        },
      ]);
    }
    const empty = compareDates(args.from, to) > 0;
    const dates = empty ? [] : datesInRange(args.from, to);

    const sites = new Map<
      string,
      Promise<{
        code: string;
        holidays: ReadonlyMap<string, string>;
        locked: ReturnType<typeof periodLockReader>;
      }>
    >();
    const siteInfo = (warehouseId: string) => {
      let entry = sites.get(warehouseId);
      if (entry === undefined) {
        entry = (async () => {
          const site = await ctx.tenantDb.get<Doc<"warehouses">>(
            "warehouses",
            warehouseId,
          );
          // One date-range read for the site's holidays in the window.
          const holidays: ReadonlyMap<string, string> =
            dates.length === 0
              ? new Map()
              : await holidaysInRange(ctx, warehouseId, args.from, to);
          return {
            code: site?.code ?? "",
            holidays,
            locked: periodLockReader(ctx, warehouseId, dates),
          };
        })();
        sites.set(warehouseId, entry);
      }
      return entry;
    };
    const evaluated = new Map<string, Promise<QueueDay[]>>();
    const daysOf = (employee: Employee) => {
      let entry = evaluated.get(employee._id);
      if (entry === undefined) {
        entry = evaluateEmployee(ctx, employee, {
          from: args.from,
          to,
          dates,
          tab,
          clock,
          site: siteInfo(employee.warehouseId),
        });
        evaluated.set(employee._id, entry);
      }
      return entry;
    };

    let identitiesComplete = true;
    const page = await hrScanPage(ctx, {
      surface: "review-queue",
      criteria: {
        from: args.from,
        to,
        site: args.warehouseId ?? null,
        tab,
        search: input.search,
        order,
      },
      pageSize: input.pageSize,
      cursor: args.cursor,
      scanCursor: args.scanCursor,
      table: "hrEmployees",
      lanes: empty ? [] : lanes,
      chunk: REVIEW_PAGE_CHUNK,
      // Each candidate costs its range's day reads: never more per request.
      peekLanes: 0,
      // Authorization, site and search before any day is read.
      match: async (employee: Employee) => {
        if (
          (args.warehouseId !== undefined &&
            employee.warehouseId !== args.warehouseId) ||
          !containsSearch(input.search, employee.code, employee.displayName) ||
          !employedInRange(employee, args.from, to)
        )
          return false;
        const blocker = await reviewAccess(ctx, scope, employee, grants);
        if (blocker === "LIMIT_EXCEEDED") identitiesComplete = false;
        return blocker === null && (await daysOf(employee)).length > 0;
      },
      hydrate: async (employee) => ({
        employeeId: employee._id,
        employeeCode: employee.code,
        employeeName: employee.displayName,
        siteCode: (await siteInfo(employee.warehouseId)).code,
        items: await daysOf(employee),
      }),
    });
    if (!identitiesComplete)
      return { ok: false as const, code: "LIMIT_EXCEEDED" };
    return { ok: true as const, today: clock.today, tab, ...page };
  },
});

type QueueDay = {
  readonly businessDate: string;
  readonly status: string;
  readonly issue?: string | undefined;
  readonly disposition: string | null;
  readonly revision: number;
  readonly pendingCorrectionId?: string | undefined;
  readonly certified: boolean;
};

/** One employee's days of the range in the chosen tab, newest first. */
async function evaluateEmployee(
  ctx: TenantFunctionContext,
  employee: Employee,
  input: {
    readonly from: string;
    readonly to: string;
    readonly dates: readonly string[];
    readonly tab: "OPEN" | "CERTIFIED";
    readonly clock: NonNullable<ReturnType<typeof orgClock>>;
    readonly site: Promise<{
      holidays: ReadonlyMap<string, string>;
      locked: ReturnType<typeof periodLockReader>;
    }>;
  },
): Promise<QueueDay[]> {
  const employment = employmentOf(employee);
  const employed = input.dates.filter((date) => isEmployedOn(employment, date));
  if (employed.length === 0) return [];
  // One date-range read of the employee's days instead of one per date.
  const [{ holidays, locked }, recorded, roster] = await Promise.all([
    input.site,
    employeeDaysInRange(ctx, employee._id, input.from, input.to),
    employeeRosterInRange(ctx, employee, input.from, input.to),
  ]);
  const days = new Map(
    employed.map((date) => [date, recorded.get(date) ?? null] as const),
  );
  const rows = buildPeriodRows({
    startDate: input.from,
    endDate: input.to,
    employees: [
      {
        id: employee._id,
        code: employee.code,
        name: employee.displayName,
        employment,
        schedule: employee.schedule,
      },
    ],
    offsetMinutes: input.clock.offset,
    now: input.clock.now,
    holidayName: (date) => holidays.get(date),
    assignment: (_id, date) => roster.get(date),
    recorded: (_id, date) => {
      const day = days.get(date);
      return day ? recordedDay(day, input.clock.offset) : undefined;
    },
    pending: (_id, date) => days.get(date)?.pendingCorrectionId !== undefined,
  });
  const items: QueueDay[] = [];
  for (const row of rows) {
    const day = days.get(row.businessDate) ?? null;
    const certified =
      day !== null &&
      certificationIsCurrent(day.certification, day.revision) &&
      row.status === "READY";
    if (input.tab === "OPEN" ? row.status !== "EXCEPTION" : !certified)
      continue;
    if (input.tab === "OPEN" && (await locked(row.businessDate))) continue;
    items.push({
      businessDate: row.businessDate,
      status: row.status,
      issue: row.issue,
      disposition: row.disposition,
      revision: day?.revision ?? 0,
      pendingCorrectionId: day?.pendingCorrectionId,
      certified,
    });
  }
  return items.sort((a, b) => compareDates(b.businessDate, a.businessDate));
}

export const dayDetail = queryWithOrg({
  // A string, so a malformed deep link answers NOT_FOUND instead of throwing.
  args: {
    clockRefresh: v.optional(v.number()),
    employeeId: v.string(),
    businessDate: v.string(),
  },
  returns: v.any(),
  permissionCode: REVIEW,
  target: { table: "hrAttendanceDays" },
  handler: async (ctx, args) => {
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    if (!isIsoDate(args.businessDate))
      return { ok: false as const, code: "DATE_INVALID" };
    const employee = await ctx.tenantDb.get<Employee>(
      "hrEmployees",
      args.employeeId,
    );
    const scope = await reviewScope(ctx);
    // Self and foreign employees answer identically, so a guess reveals nothing.
    if (
      employee === null ||
      (await reviewAccess(ctx, scope, employee)) !== null
    )
      return { ok: false as const, code: "NOT_FOUND" };
    const site = await ctx.tenantDb.get<Doc<"warehouses">>(
      "warehouses",
      employee.warehouseId,
    );
    const detail = await buildDayDetail(
      ctx,
      employee,
      args.businessDate,
      clock,
    );
    if (detail === null)
      return { ok: false as const, code: "HR_OUTSIDE_EMPLOYMENT" };
    return {
      ok: true as const,
      timezone: clock.timezone,
      today: clock.today,
      employee: {
        id: employee._id,
        code: employee.code,
        displayName: employee.displayName,
        linked: employee.userId !== undefined,
        siteCode: site?.code ?? "",
        siteName: site?.name ?? "",
      },
      detail,
    };
  },
});

/**
 * Every correction request of one reviewable employee day, newest
 * submission first, a page at a time. The day detail shows the newest
 * `MAX_DAY_CORRECTIONS`; this keeps older ones reachable for reviewers
 * (employees use their filtered request history instead).
 */
export const dayCorrectionsPage = queryWithOrg({
  args: { ...hrPageArgs, employeeId: v.string(), businessDate: v.string() },
  returns: v.any(),
  permissionCode: REVIEW,
  target: { table: "hrCorrectionRequests" },
  handler: async (ctx, args) => {
    const input = hrListInput(args);
    if (!input.ok) return input;
    if (!isIsoDate(args.businessDate))
      return { ok: false as const, code: "DATE_INVALID" };
    const employee = await ctx.tenantDb.get<Employee>(
      "hrEmployees",
      args.employeeId,
    );
    if (
      employee === null ||
      (await reviewAccess(ctx, await reviewScope(ctx), employee)) !== null
    )
      return { ok: false as const, code: "NOT_FOUND" };
    const day = await dayOf(ctx, employee._id, args.businessDate);
    if (day === null)
      return {
        ok: true as const,
        status: "ready" as const,
        page: [],
        isDone: true,
        continueCursor: "",
        scanned: 0,
      };
    const names: MemberNameCache = new Map();
    const page = await hrScanPage(ctx, {
      surface: "day-corrections",
      criteria: { dayId: day._id },
      pageSize: input.pageSize,
      cursor: args.cursor,
      scanCursor: args.scanCursor,
      table: "hrCorrectionRequests",
      lanes: [
        {
          key: day._id,
          index: "by_orgId_dayId_submittedAt",
          equality: [{ field: "dayId", value: day._id }],
          order: "desc",
        },
      ],
      match: (correction: Doc<"hrCorrectionRequests">) =>
        correction.dayId === day._id && correction.employeeId === employee._id,
      hydrate: async (correction) =>
        await correctionView(ctx, correction, day.revision, names),
    });
    return { ok: true as const, ...page };
  },
});

/** Re-certifications of one day stop here; history is never pruned. */
export const MAX_CERTIFICATION_HISTORY = 50;

const historyFull = (day: Doc<"hrAttendanceDays">) =>
  day.certification !== undefined &&
  (day.certificationHistory?.length ?? 0) >= MAX_CERTIFICATION_HISTORY;

/** Keep the certification a new decision replaces, so no history is lost. */
function retainedCertification(day: Doc<"hrAttendanceDays">) {
  const previous = day.certification;
  if (previous === undefined) return {};
  return {
    certificationHistory: [
      ...(day.certificationHistory ?? []),
      {
        disposition: previous.disposition,
        ...(previous.startAt === undefined
          ? {}
          : { startAt: previous.startAt }),
        ...(previous.endAt === undefined ? {} : { endAt: previous.endAt }),
        reason: previous.reason,
        decidedByUserId: previous.decidedByUserId,
        decidedAt: previous.decidedAt,
      },
    ],
  };
}

async function reviewTarget(ctx: TenantFunctionContext, employeeId: string) {
  const employee = await ctx.tenantDb.get<Employee>("hrEmployees", employeeId);
  if (employee === null) return fail("NOT_FOUND", "employeeId");
  const blocker = await reviewAccess(ctx, await reviewScope(ctx), employee);
  if (blocker === "SELF_REVIEW") return fail("SELF_REVIEW");
  if (blocker === "LIMIT_EXCEEDED") return fail("LIMIT_EXCEEDED");
  if (blocker !== null) return fail("NOT_FOUND", "employeeId");
  return employee;
}

/** Each pending correction is its review alert. Re-check access on every delivery and retained page. */
export const correctionAlertsPage = queryWithOrg({
  args: hrPageArgs,
  returns: v.any(),
  permissionCode: REVIEW,
  target: { table: "hrCorrectionRequests" },
  handler: async (ctx, args) => {
    const input = hrListInput(args);
    if (!input.ok) return input;
    const scope = await reviewScope(ctx),
      grants = new Map<string, Promise<boolean>>();
    const employees = new Map<string, Employee>();
    let complete = true;
    const page = await hrScanPage(ctx, {
      surface: "attendance-correction-alerts",
      criteria: {},
      pageSize: input.pageSize,
      cursor: args.cursor,
      scanCursor: args.scanCursor,
      table: "hrCorrectionRequests",
      lanes: [
        {
          key: "PENDING",
          index: "by_orgId_status_submittedAt",
          equality: [{ field: "status", value: "PENDING" }],
          order: "desc",
        },
      ],
      match: async (row: Doc<"hrCorrectionRequests">) => {
        if (row.status !== "PENDING") return false;
        const employee =
          employees.get(row.employeeId) ??
          (await ctx.tenantDb.get<Employee>("hrEmployees", row.employeeId));
        if (!employee) return false;
        employees.set(employee._id, employee);
        const blocker = await reviewAccess(ctx, scope, employee, grants);
        if (blocker === "LIMIT_EXCEEDED") complete = false;
        return blocker === null;
      },
      hydrate: async (row) => ({
        id: row._id,
        employeeId: row.employeeId,
        employeeName: employees.get(row.employeeId)!.displayName,
        businessDate: row.businessDate,
      }),
    });
    return complete
      ? { ok: true as const, ...page }
      : { ok: false as const, code: "LIMIT_EXCEEDED" };
  },
});
export const decideCorrection = mutationWithOrg({
  args: {
    requestId: v.string(),
    correctionId: v.id("hrCorrectionRequests"),
    expectedVersion: v.number(),
    decision: v.union(v.literal("CERTIFY"), v.literal("RETURN")),
    reason: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: REVIEW,
  target: { table: "hrCorrectionRequests", id: (args) => args.correctionId },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.correction.decide",
      requestId: args.requestId,
      payload: {
        correctionId: args.correctionId,
        expectedVersion: args.expectedVersion,
        decision: args.decision,
        reason: args.reason,
      },
      table: "hrCorrectionRequests",
      run: async () => {
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        const correction = await ctx.tenantDb.get<Doc<"hrCorrectionRequests">>(
          "hrCorrectionRequests",
          args.correctionId,
        );
        if (correction === null) return fail("NOT_FOUND", "correctionId");
        const employee = await reviewTarget(ctx, correction.employeeId);
        if ("written" in employee) return employee;
        if (
          correction.status !== "PENDING" ||
          correction.version !== args.expectedVersion
        )
          return fail("DECISION_STALE");
        const day = await ctx.tenantDb.get<Doc<"hrAttendanceDays">>(
          "hrAttendanceDays",
          correction.dayId,
        );
        if (day === null || day.pendingCorrectionId !== correction._id)
          return fail("DECISION_STALE");
        if (day.approvedLeaveRequestId !== undefined)
          return fail("HR_DAY_ON_APPROVED_LEAVE");
        const periodLock = await periodLockCode(
          ctx,
          employee.warehouseId,
          day.businessDate,
        );
        if (periodLock !== null) return fail(periodLock);
        const reason =
          args.reason === undefined || args.reason.trim() === ""
            ? undefined
            : normalizeReason(args.reason);
        if (reason === null) return fail("REASON_INVALID", "reason");
        const actorUserId = ctx.tenant.actor._id;
        const decidedAt = clock.now;

        if (args.decision === "RETURN") {
          if (reason === undefined) return fail("REASON_REQUIRED", "reason");
          await ctx.tenantDb.patch("hrCorrectionRequests", correction._id, {
            status: "RETURNED",
            version: correction.version + 1,
            decidedByUserId: actorUserId,
            decidedAt,
            decisionReason: reason,
            history: [
              ...correction.history,
              {
                action: "RETURNED" as const,
                actorUserId,
                at: decidedAt,
                reason,
              },
            ],
          });
          await ctx.tenantDb.patch("hrAttendanceDays", day._id, {
            pendingCorrectionId: undefined,
            updatedAt: decidedAt,
          });
          await retainReviewer(ctx, employee);
          await deliverNotification(ctx, {
            employeeId: employee._id,
            event: "CORRECTION_DECIDED",
            eventKey: `correction:${correction._id}:${correction.version + 1}`,
            title: "Attendance correction reviewed",
            resourceId: correction._id,
          });
          return {
            documentId: correction._id,
            warehouseId: employee.warehouseId,
            changes: [
              { field: "status", from: "PENDING", to: "RETURNED" },
              { field: "reason", to: reason },
            ],
          };
        }

        if (!isEmployedOn(employmentOf(employee), day.businessDate))
          return fail("HR_OUTSIDE_EMPLOYMENT", "businessDate");
        // Punches since submission make the proposal stale: it must be resubmitted.
        if (day.revision !== correction.baseRevision)
          return fail("CORRECTION_STALE");
        if (
          correction.proposedEndAt > clock.now ||
          correction.proposedEndAt <= correction.proposedStartAt
        )
          return fail("CORRECTION_ORDER_INVALID");
        const conflict = await workedIntervalBlocker(
          ctx,
          employee,
          day.businessDate,
          day,
          correction.proposedStartAt,
          correction.proposedEndAt,
          clock.now,
        );
        if (conflict) return fail(conflict);
        if (historyFull(day)) return fail("CERTIFICATION_HISTORY_LIMIT");
        const revision = day.revision + 1;
        await ctx.tenantDb.patch("hrAttendanceDays", day._id, {
          ...(!day.attendanceUserId && !day.clockInAt
            ? { attendanceUserId: correction.submittedByUserId }
            : {}),
          ...retainedCertification(day),
          certification: {
            disposition: "WORKED",
            startAt: correction.proposedStartAt,
            endAt: correction.proposedEndAt,
            revision,
            reason: correction.reason,
            decidedByUserId: actorUserId,
            decidedAt,
            correctionId: correction._id,
          },
          revision,
          open: false,
          pendingCorrectionId: undefined,
          updatedAt: decidedAt,
        });
        await ctx.tenantDb.patch("hrCorrectionRequests", correction._id, {
          status: "CERTIFIED",
          version: correction.version + 1,
          decidedByUserId: actorUserId,
          decidedAt,
          ...(reason === undefined ? {} : { decisionReason: reason }),
          history: [
            ...correction.history,
            {
              action: "CERTIFIED" as const,
              actorUserId,
              at: decidedAt,
              ...(reason === undefined ? {} : { reason }),
            },
          ],
        });
        await retainReviewer(ctx, employee);
        await deliverNotification(ctx, {
          employeeId: employee._id,
          event: "CORRECTION_DECIDED",
          eventKey: `correction:${correction._id}:${correction.version + 1}`,
          title: "Attendance correction reviewed",
          resourceId: correction._id,
        });
        return {
          documentId: correction._id,
          warehouseId: employee.warehouseId,
          changes: [
            { field: "status", from: "PENDING", to: "CERTIFIED" },
            {
              field: "effectiveStartAt",
              to: String(correction.proposedStartAt),
            },
            { field: "effectiveEndAt", to: String(correction.proposedEndAt) },
          ],
        };
      },
    }),
});

const dispositionValidator = v.union(
  v.literal("WORKED"),
  v.literal("ABSENT"),
  v.literal("LEAVE"),
  v.literal("NONWORKING"),
);

export const disposeDay = mutationWithOrg({
  args: {
    requestId: v.string(),
    employeeId: v.id("hrEmployees"),
    businessDate: v.string(),
    expectedRevision: v.number(),
    disposition: dispositionValidator,
    start: v.optional(localTimeValidator),
    end: v.optional(localTimeValidator),
    /**
     * Keep the exact instant of the loaded, current certification for an
     * omitted side. Checked against `expectedRevision`; an omitted side
     * without it still falls back to the original clock event.
     */
    retainCertified: v.optional(
      v.object({ start: v.boolean(), end: v.boolean() }),
    ),
    reason: v.string(),
  },
  returns: v.any(),
  permissionCode: REVIEW,
  target: { table: "hrAttendanceDays" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.attendance.dispose",
      requestId: args.requestId,
      payload: {
        employeeId: args.employeeId,
        businessDate: args.businessDate,
        expectedRevision: args.expectedRevision,
        disposition: args.disposition,
        start: args.start,
        end: args.end,
        retainCertified: args.retainCertified,
        reason: args.reason,
      },
      table: "hrAttendanceDays",
      run: async () => {
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        const employee = await reviewTarget(ctx, args.employeeId);
        if ("written" in employee) return employee;
        const date = args.businessDate;
        if (!isIsoDate(date)) return fail("DATE_INVALID", "businessDate");
        if (!isEmployedOn(employmentOf(employee), date))
          return fail("HR_OUTSIDE_EMPLOYMENT", "businessDate");
        const reason = normalizeReason(args.reason);
        if (reason === null) return fail("REASON_REQUIRED", "reason");
        const periodLock = await periodLockCode(
          ctx,
          employee.warehouseId,
          date,
        );
        if (periodLock !== null) return fail(periodLock);
        const existing = await dayOf(ctx, employee._id, date);
        if (existing?.approvedLeaveRequestId !== undefined)
          return fail("HR_DAY_ON_APPROVED_LEAVE");
        if ((existing?.revision ?? 0) !== args.expectedRevision)
          return fail("DECISION_STALE");
        if (existing?.pendingCorrectionId !== undefined)
          return fail("DAY_HAS_PENDING_CORRECTION");
        const plan =
          existing && hasCapturedPlan(existing, clock.offset)
            ? planFromStored(existing.plan)
            : await livePlan(ctx, employee, date, clock.offset);
        const evaluation = evaluateDay({
          plan,
          now: clock.now,
          revision: existing?.revision ?? 0,
          clockInAt: existing?.clockInAt,
          clockOutAt: existing?.clockOutAt,
          certification: existing?.certification,
          pendingCorrection: false,
        });
        // Exceptions need a disposition; an already-certified day may be
        // re-certified (e.g. inside a period revision). Ordinary complete days
        // are corrected by the employee's own request instead.
        if (evaluation.status !== "EXCEPTION" && !evaluation.certified)
          return fail("DAY_NOT_EXCEPTION");

        if (!startBelongsToDate(plan, date, clock.offset, args.start))
          return fail("CORRECTION_DATE_INVALID", "start");
        const disposition: Disposition = args.disposition;
        // Only the certification the reviewer loaded (same revision, still
        // current) can be retained, and only for a side they did not edit.
        const retain = {
          start: args.retainCertified?.start === true,
          end: args.retainCertified?.end === true,
        };
        const certified = certificationIsCurrent(
          existing?.certification,
          existing?.revision ?? 0,
        )
          ? existing?.certification
          : undefined;
        if (
          (retain.start || retain.end) &&
          (disposition !== "WORKED" ||
            (retain.start &&
              (args.start !== undefined || certified?.startAt === undefined)) ||
            (retain.end &&
              (args.end !== undefined || certified?.endAt === undefined)))
        )
          return fail("CERTIFIED_TIMES_UNAVAILABLE");
        let interval: { startAt: number; endAt: number } | undefined;
        if (disposition === "WORKED") {
          const resolved = resolveProposedInterval({
            businessDate: date,
            offsetMinutes: clock.offset,
            now: clock.now,
            start: args.start,
            end: args.end,
            originalStartAt: retain.start
              ? certified?.startAt
              : existing?.clockInAt,
            originalEndAt: retain.end ? certified?.endAt : existing?.clockOutAt,
          });
          if (!resolved.ok) return fail(resolved.error.code);
          interval = resolved.value;
          const conflict = await workedIntervalBlocker(
            ctx,
            employee,
            date,
            existing,
            interval.startAt,
            interval.endAt,
            clock.now,
          );
          if (conflict) return fail(conflict);
        } else if (args.start !== undefined || args.end !== undefined) {
          return fail("DISPOSITION_TIMES_UNEXPECTED");
        }
        const day =
          existing ?? (await ensureDay(ctx, employee, date, clock.offset));
        if (historyFull(day)) return fail("CERTIFICATION_HISTORY_LIMIT");
        const revision = day.revision + 1;
        await ctx.tenantDb.patch("hrAttendanceDays", day._id, {
          plan: storedPlan(plan),
          ...(!existing && employee.userId
            ? { attendanceUserId: employee.userId }
            : {}),
          ...retainedCertification(day),
          certification: {
            disposition,
            ...(interval === undefined
              ? {}
              : { startAt: interval.startAt, endAt: interval.endAt }),
            revision,
            reason,
            decidedByUserId: ctx.tenant.actor._id,
            decidedAt: clock.now,
          },
          revision,
          open: false,
          updatedAt: clock.now,
        });
        await retainReviewer(ctx, employee);
        return {
          documentId: day._id,
          warehouseId: employee.warehouseId,
          changes: [
            { field: "businessDate", to: date },
            { field: "issue", from: evaluation.issue },
            { field: "disposition", to: disposition },
            ...(interval === undefined
              ? []
              : [
                  { field: "effectiveStartAt", to: String(interval.startAt) },
                  { field: "effectiveEndAt", to: String(interval.endAt) },
                ]),
            { field: "reason", to: reason },
          ],
        };
      },
    }),
});
