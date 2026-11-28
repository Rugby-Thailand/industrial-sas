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
  addDays,
  compareDates,
  datesInRange,
  inclusiveDayCount,
  isIsoDate,
} from "../model/hr/calendar";
import { normalizeReason } from "../model/hr/employee";
import { buildPeriodRows } from "../model/hr/period";
import { isEmployedOn, startBelongsToDate } from "../model/hr/schedule";
import { buildDayDetail, correctionView } from "./dayDetail";
import { leaveQueueScan, type LeaveQueueStatus } from "./leave";
import {
  deliverNotification,
  resolveReviewNotifications,
} from "./notifications";
import {
  containsSearch,
  hrListInput,
  hrPageArgs,
  hrScanPage,
  staticLanes,
  type HrLaneSource,
} from "./pagination";
import {
  MAX_SITE_EMPLOYEES,
  MAX_HR_EMPLOYEE_SCAN,
  employeesInRange,
  employedInRange,
  siteEmployeesInRange,
  retainReviewer,
  periodLockCode,
  dayOf,
  employeeDaysInRange,
  employeeRosterInRange,
  employmentOf,
  openDays,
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
  type SiteOrder,
  type ReviewScope,
  holds,
  siteAllowed,
  siteScope,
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
          return day ? recordedDay(day) : undefined;
        },
        pending: (id, date) =>
          days.get(`${id}:${date}`)?.pendingCorrectionId !== undefined,
      });
      for (const row of rows) {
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
export type ReviewQueueArgs = {
  readonly pageSize?: number | undefined;
  readonly cursor?: string | undefined;
  readonly scanCursor?: string | undefined;
  readonly from: string;
  readonly to: string;
  readonly warehouseId?: string | undefined;
  readonly tab?: "OPEN" | "CERTIFIED" | undefined;
  readonly search?: string | undefined;
};
/** Open days narrowed to pending corrections, or to the other issues. */
export type ReviewIssueFilter = "CORRECTION" | "OPEN_DAY";

/**
 * One page of the employee-grouped review queue, optionally narrowed by
 * issue; shared by Review and Approvals.
 */
/**
 * The review queue's own test of whether one employee's days in a range are
 * listed for this reviewer: the lane (an administrator's active sites when
 * unfiltered, or the one filtered site; a supervisor's reports), employment
 * in the range and live review access. Today's counts use the same test, so
 * a count and the list it links to agree (UX-134).
 */
export function queueEligibility(
  ctx: TenantFunctionContext,
  scope: ReviewScope,
  options: { readonly warehouseId?: string | undefined } = {},
) {
  const grants = new Map<string, Promise<boolean>>();
  const active = new Map<string, Promise<boolean>>();
  const siteActive = (warehouseId: string) => {
    let entry = active.get(warehouseId);
    if (entry === undefined) {
      entry = ctx.tenantDb
        .get<Doc<"warehouses">>("warehouses", warehouseId)
        .then((site) => site?.status === "ACTIVE");
      active.set(warehouseId, entry);
    }
    return entry;
  };
  return async (
    employee: Employee,
    from: string,
    to: string,
  ): Promise<boolean | "LIMIT_EXCEEDED"> => {
    if (
      options.warehouseId !== undefined &&
      employee.warehouseId !== options.warehouseId
    )
      return false;
    if (!employedInRange(employee, from, to)) return false;
    if (
      scope.admin
        ? options.warehouseId === undefined &&
          !(await siteActive(employee.warehouseId))
        : employee.supervisorUserId !== scope.actorUserId
    )
      return false;
    const blocker = await reviewAccess(ctx, scope, employee, grants);
    return blocker === "LIMIT_EXCEEDED" ? blocker : blocker === null;
  };
}

export async function reviewQueueScan(
  ctx: TenantFunctionContext,
  args: ReviewQueueArgs,
  issue?: ReviewIssueFilter,
) {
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
  // Exact site authorization (in `queueEligibility`), so a site beyond the
  // preloaded scope bound stays reviewable and a revoked one does not.
  const byCode = (site: Doc<"warehouses">) => ({
    index: "by_orgId_warehouseId_code",
    equality: [{ field: "warehouseId", value: site._id }],
  });
  let lanes: HrLaneSource;
  let order: SiteOrder | "site" | "reports" = "site";
  if (args.warehouseId !== undefined) {
    const site = await siteOf(ctx, scope.sites, args.warehouseId);
    if (site === null) return { ok: false as const, code: "SITE_UNAVAILABLE" };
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
    Promise<{ code: string; holidays: ReadonlyMap<string, string> }>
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
        return { code: site?.code ?? "", holidays };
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
      }).then((days) =>
        issue === undefined
          ? days
          : days.filter(
              (day) =>
                (day.issue === "PENDING_CORRECTION") ===
                (issue === "CORRECTION"),
            ),
      );
      evaluated.set(employee._id, entry);
    }
    return entry;
  };

  let identitiesComplete = true;
  const eligible = queueEligibility(ctx, scope, {
    warehouseId: args.warehouseId,
  });
  const page = await hrScanPage(ctx, {
    surface: "review-queue",
    criteria: {
      from: args.from,
      to,
      site: args.warehouseId ?? null,
      tab,
      search: input.search,
      order,
      ...(issue === undefined ? {} : { issue }),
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
      if (!containsSearch(input.search, employee.code, employee.displayName))
        return false;
      const listed = await eligible(employee, args.from, to);
      if (listed === "LIMIT_EXCEEDED") identitiesComplete = false;
      return listed === true && (await daysOf(employee)).length > 0;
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
}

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
  handler: async (ctx, args) => await reviewQueueScan(ctx, args),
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
    readonly site: Promise<{ holidays: ReadonlyMap<string, string> }>;
  },
): Promise<QueueDay[]> {
  const employment = employmentOf(employee);
  const employed = input.dates.filter((date) => isEmployedOn(employment, date));
  if (employed.length === 0) return [];
  // One date-range read of the employee's days instead of one per date.
  const [{ holidays }, recorded, roster] = await Promise.all([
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
      return day ? recordedDay(day) : undefined;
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
    const names = new Map<string, string | null>();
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
          await resolveReviewNotifications(
            ctx,
            "CORRECTION_SUBMITTED",
            correction._id,
          );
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
        if (historyFull(day)) return fail("CERTIFICATION_HISTORY_LIMIT");
        const revision = day.revision + 1;
        await ctx.tenantDb.patch("hrAttendanceDays", day._id, {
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
        await resolveReviewNotifications(
          ctx,
          "CORRECTION_SUBMITTED",
          correction._id,
        );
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
        const plan = existing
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
        } else if (args.start !== undefined || args.end !== undefined) {
          return fail("DISPOSITION_TIMES_UNEXPECTED");
        }
        const day =
          existing ?? (await ensureDay(ctx, employee, date, clock.offset));
        if (historyFull(day)) return fail("CERTIFICATION_HISTORY_LIMIT");
        const revision = day.revision + 1;
        await ctx.tenantDb.patch("hrAttendanceDays", day._id, {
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

type BulkDayInput = {
  readonly employeeId: string;
  readonly businessDate: string;
  readonly expectedRevision: number;
};
type BulkTarget = {
  readonly employee: Employee;
  readonly date: string;
  readonly existing: Doc<"hrAttendanceDays"> | null;
  readonly issue: string | undefined;
};

/**
 * Whether one listed day may join a bulk absent / non-working decision,
 * with exactly the checks of a single disposition plus "still a
 * MISSING_RECORD exception at the revision on screen". Read-only.
 */
async function checkBulkDay(
  ctx: TenantFunctionContext,
  clock: NonNullable<ReturnType<typeof orgClock>>,
  input: BulkDayInput,
  employees: Map<string, Employee>,
): Promise<
  | { readonly ok: true; readonly target: BulkTarget }
  | { readonly ok: false; readonly code: string; readonly reason?: string }
> {
  let employee = employees.get(input.employeeId);
  if (employee === undefined) {
    const target = await reviewTarget(ctx, input.employeeId);
    if ("written" in target)
      return {
        ok: false,
        code: target.error.code,
        ...(target.error.reason === undefined
          ? {}
          : { reason: target.error.reason }),
      };
    employee = target;
    employees.set(input.employeeId, employee);
  }
  const date = input.businessDate;
  if (!isIsoDate(date)) return { ok: false, code: "DATE_INVALID" };
  if (!isEmployedOn(employmentOf(employee), date))
    return { ok: false, code: "HR_OUTSIDE_EMPLOYMENT" };
  const periodLock = await periodLockCode(ctx, employee.warehouseId, date);
  if (periodLock !== null) return { ok: false, code: periodLock };
  const existing = await dayOf(ctx, employee._id, date);
  if (existing?.approvedLeaveRequestId !== undefined)
    return { ok: false, code: "HR_DAY_ON_APPROVED_LEAVE" };
  if ((existing?.revision ?? 0) !== input.expectedRevision)
    return { ok: false, code: "DECISION_STALE" };
  if (existing?.pendingCorrectionId !== undefined)
    return { ok: false, code: "DAY_HAS_PENDING_CORRECTION" };
  if (existing !== null && historyFull(existing))
    return { ok: false, code: "CERTIFICATION_HISTORY_LIMIT" };
  const plan = existing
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
  if (
    evaluation.status !== "EXCEPTION" ||
    evaluation.issue !== "MISSING_RECORD"
  )
    return { ok: false, code: "DAY_NOT_MISSING_RECORD" };
  return {
    ok: true,
    target: { employee, date, existing, issue: evaluation.issue },
  };
}

const bulkDaysValidator = v.array(
  v.object({
    employeeId: v.id("hrEmployees"),
    businessDate: v.string(),
    expectedRevision: v.number(),
  }),
);

/**
 * Which of the ticked days a bulk decision would certify now, and why any
 * other would be skipped (UX-031). The decision itself stays atomic: the
 * client sends exactly the days this preview found eligible, and a day that
 * changes in between refuses the whole command, never a partial subset.
 */
export const disposeDaysPreview = queryWithOrg({
  args: { days: bulkDaysValidator },
  returns: v.any(),
  permissionCode: REVIEW,
  target: { table: "hrAttendanceDays" },
  handler: async (ctx, args) => {
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    if (args.days.length > MAX_BULK_DAYS)
      return { ok: false as const, code: "DAYS_TOO_MANY" };
    const employees = new Map<string, Employee>();
    const keys = new Set<string>();
    const days = [];
    for (const input of args.days) {
      const key = `${input.employeeId}:${input.businessDate}`;
      const checked = keys.has(key)
        ? ({ ok: false, code: "DAY_DUPLICATE" } as const)
        : await checkBulkDay(ctx, clock, input, employees);
      keys.add(key);
      days.push({
        employeeId: input.employeeId,
        businessDate: input.businessDate,
        ...(checked.ok
          ? { eligible: true }
          : { eligible: false, code: checked.code }),
      });
    }
    return { ok: true as const, days };
  },
});

/** Days one bulk disposition may certify at once. */
export const MAX_BULK_DAYS = 31;

/**
 * Certify several days that have no attendance record at all as absent or
 * as non-working with one shared reason (UX-031). Only MISSING_RECORD
 * exceptions qualify; worked time still needs a per-day decision. Every day
 * is validated first (scope, self-review, employment, period lock, leave,
 * pending request, its loaded revision and issue) and nothing is written
 * unless all pass, so a refusal names the first failing day and changes
 * nothing. Each day keeps its earlier certification in its history; the
 * command is idempotent per request ID.
 */
export const disposeDays = mutationWithOrg({
  args: {
    requestId: v.string(),
    disposition: v.union(v.literal("ABSENT"), v.literal("NONWORKING")),
    reason: v.string(),
    days: bulkDaysValidator,
  },
  returns: v.any(),
  permissionCode: REVIEW,
  target: { table: "hrAttendanceDays" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.attendance.disposeMany",
      requestId: args.requestId,
      payload: {
        disposition: args.disposition,
        reason: args.reason,
        days: args.days,
      },
      table: "hrAttendanceDays",
      run: async () => {
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        if (args.days.length === 0) return fail("DAYS_REQUIRED", "days");
        if (args.days.length > MAX_BULK_DAYS)
          return fail("DAYS_TOO_MANY", "days");
        const reason = normalizeReason(args.reason);
        if (reason === null) return fail("REASON_REQUIRED", "reason");
        const keys = new Set<string>();
        const employees = new Map<string, Employee>();
        const targets: {
          employee: Employee;
          date: string;
          existing: Doc<"hrAttendanceDays"> | null;
          issue: string | undefined;
        }[] = [];
        // Validate every day before writing anything.
        for (const [index, input] of args.days.entries()) {
          const field = `days.${index}`;
          const key = `${input.employeeId}:${input.businessDate}`;
          if (keys.has(key)) return fail("DAY_DUPLICATE", field);
          keys.add(key);
          const checked = await checkBulkDay(ctx, clock, input, employees);
          if (!checked.ok) return fail(checked.code, field, checked.reason);
          targets.push(checked.target);
        }
        const actorUserId = ctx.tenant.actor._id;
        let first: string | undefined;
        for (const target of targets) {
          const day =
            target.existing ??
            (await ensureDay(ctx, target.employee, target.date, clock.offset));
          const revision = day.revision + 1;
          await ctx.tenantDb.patch("hrAttendanceDays", day._id, {
            ...retainedCertification(day),
            certification: {
              disposition: args.disposition,
              revision,
              reason,
              decidedByUserId: actorUserId,
              decidedAt: clock.now,
            },
            revision,
            open: false,
            updatedAt: clock.now,
          });
          first ??= day._id;
        }
        for (const employee of employees.values())
          await retainReviewer(ctx, employee);
        const sites = new Set(targets.map((t) => t.employee.warehouseId));
        return {
          documentId: first!,
          ...(sites.size === 1
            ? { warehouseId: targets[0]!.employee.warehouseId }
            : {}),
          extra: { count: targets.length },
          changes: [
            { field: "disposition", to: args.disposition },
            { field: "reason", to: reason },
            { field: "count", to: String(targets.length) },
            ...targets.map((target) => ({
              field: "day",
              from: target.issue,
              to: `${target.employee.code}:${target.date}`,
            })),
          ],
        };
      },
    }),
});

/** Requests one summary lane reads; more means its count is a lower bound. */
export const SUMMARY_SCAN = 99;

/**
 * What waits for this reviewer right now (UX-134): pending leave and
 * cancellation requests and pending time corrections the actor may review.
 * Each lane reads at most `SUMMARY_SCAN` requests and checks access per
 * employee exactly as the queues do; `complete: false` means the count is
 * "at least". Read-only and live.
 */
export const summary = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: REVIEW,
  target: { table: "hrLeaveRequests" },
  handler: async (ctx) => {
    const scope = await reviewScope(ctx);
    const grants = new Map<string, Promise<boolean>>();
    const access = new Map<string, Promise<string | null>>();
    let complete = scope.sites.complete;
    const reviewable = (employeeId: string) => {
      let entry = access.get(employeeId);
      if (entry === undefined) {
        entry = (async () => {
          const employee = await ctx.tenantDb.get<Employee>(
            "hrEmployees",
            employeeId,
          );
          return employee === null
            ? "NOT_FOUND"
            : await reviewAccess(ctx, scope, employee, grants);
        })();
        access.set(employeeId, entry);
      }
      return entry;
    };
    const count = async (
      rows: readonly { readonly employeeId: string }[],
    ): Promise<number> => {
      if (rows.length > SUMMARY_SCAN) complete = false;
      let total = 0;
      for (const row of rows.slice(0, SUMMARY_SCAN)) {
        const blocker = await reviewable(row.employeeId);
        if (blocker === "LIMIT_EXCEEDED") complete = false;
        if (blocker === null) total += 1;
      }
      return total;
    };
    const leaveOf = async (status: "PENDING" | "CANCELLATION_REQUESTED") =>
      await count(
        await ctx.tenantDb
          .byIndex<Doc<"hrLeaveRequests">>(
            "hrLeaveRequests",
            "by_orgId_status_from",
            [{ field: "status", value: status }],
          )
          .take(SUMMARY_SCAN + 1),
      );
    const leavePending = await leaveOf("PENDING");
    const cancellations = await leaveOf("CANCELLATION_REQUESTED");
    const leave = leavePending + cancellations;
    // Leave counts' own completeness, before the legacy correction total.
    const leaveComplete = complete;
    // The legacy total, for older clients; it reads by submission order.
    const corrections = await count(
      await ctx.tenantDb
        .byIndex<Doc<"hrCorrectionRequests">>(
          "hrCorrectionRequests",
          "by_orgId_status_submittedAt",
          [{ field: "status", value: "PENDING" }],
        )
        .take(SUMMARY_SCAN + 1),
    );
    // Corrections are counted per exact business-date range that Today links
    // to (UX-134): the Approvals default window ending today, and the
    // adjacent 31 days before it (the most one queue range reads). Each is
    // read by date, so the count and its list cover the same days and rows
    // outside one range never take another's bound. Anything older is
    // flagged with the range it starts from, never a number.
    const clock = orgClock(ctx);
    const pendingIn = (from: string | undefined, to: string) =>
      ctx.tenantDb.byIndex<Doc<"hrCorrectionRequests">>(
        "hrCorrectionRequests",
        "by_orgId_status_businessDate",
        [{ field: "status", value: "PENDING" }],
        {
          field: "businessDate",
          ...(from === undefined
            ? {}
            : { lower: { value: from, inclusive: true } }),
          upper: { value: to, inclusive: true },
        },
      );
    // The unfiltered review queue's own test, plus the day it would list:
    // employed that day, still holding this request as its pending one.
    const eligible = queueEligibility(ctx, scope);
    const listedDay = async (
      row: Doc<"hrCorrectionRequests">,
      from: string,
      to: string,
    ): Promise<boolean | "LIMIT_EXCEEDED"> => {
      const employee = await ctx.tenantDb.get<Employee>(
        "hrEmployees",
        row.employeeId,
      );
      if (employee === null) return false;
      const listed = await eligible(employee, from, to);
      if (listed !== true) return listed;
      if (!isEmployedOn(employmentOf(employee), row.businessDate)) return false;
      const day = await ctx.tenantDb.get<Doc<"hrAttendanceDays">>(
        "hrAttendanceDays",
        row.dayId,
      );
      return day?.pendingCorrectionId === row._id;
    };
    const countIn = async (from: string, to: string) => {
      const rows = await pendingIn(from, to).take(SUMMARY_SCAN + 1);
      let exact = scope.sites.complete && rows.length <= SUMMARY_SCAN;
      let total = 0;
      for (const row of rows.slice(0, SUMMARY_SCAN)) {
        const listed = await listedDay(row, from, to);
        if (listed === "LIMIT_EXCEEDED") exact = false;
        if (listed === true) total += 1;
      }
      return { from, to, count: total, complete: exact };
    };
    let ranges:
      | {
          window: { from: string; to: string };
          current: Awaited<ReturnType<typeof countIn>>;
          earlier: Awaited<ReturnType<typeof countIn>>;
          older: { from: string; to: string; known: boolean } | null;
        }
      | undefined;
    if (clock !== null) {
      const window = {
        from: addDays(clock.today, -(APPROVALS_DEFAULT_DAYS - 1)),
        to: clock.today,
      };
      const current = await countIn(window.from, window.to);
      const earlierTo = addDays(window.from, -1);
      const earlier = await countIn(
        addDays(window.from, -MAX_QUEUE_DAYS),
        earlierTo,
      );
      // The earliest older day the reviewer may decide, oldest first; past
      // the bound without one, only "older may exist" is said.
      const olderTo = addDays(earlier.from, -1);
      const olderRows = await pendingIn(undefined, olderTo).take(
        SUMMARY_SCAN + 1,
      );
      let older: { from: string; to: string; known: boolean } | null = null;
      let unknown = olderRows.length > SUMMARY_SCAN;
      for (const row of olderRows.slice(0, SUMMARY_SCAN)) {
        const end = addDays(row.businessDate, MAX_QUEUE_DAYS - 1);
        const range = {
          from: row.businessDate,
          to: compareDates(end, olderTo) > 0 ? olderTo : end,
        };
        // Listed by the very range the link opens.
        const listed = await listedDay(row, range.from, range.to);
        if (listed === "LIMIT_EXCEEDED") unknown = true;
        if (listed !== true) continue;
        older = { ...range, known: true };
        break;
      }
      if (older === null && (unknown || !scope.sites.complete))
        older = {
          from: addDays(earlier.from, -MAX_QUEUE_DAYS),
          to: olderTo,
          known: false,
        };
      ranges = { window, current, earlier, older };
    }
    // Periods not yet closed, as the Periods list filtered to Draft shows
    // them (same newest-first registry and site authorization), for those
    // who may close periods. Readiness needs each period's preview, so
    // this is the backlog, not a ready count.
    let draftPeriods: { count: number; complete: boolean } | undefined;
    if (await holds(ctx, HR_PERMISSION.periodClose)) {
      const rows = await ctx.tenantDb
        .byIndex<Doc<"hrPeriods">>("hrPeriods", "by_orgId_startDate")
        .take(SUMMARY_SCAN + 1, "desc");
      const siteScopeAll = await siteScope(ctx);
      const siteGrants = new Map<string, Promise<boolean>>();
      let draft = 0;
      for (const period of rows.slice(0, SUMMARY_SCAN))
        if (
          period.status === "DRAFT" &&
          (await siteAllowed(ctx, siteScopeAll, period.warehouseId, siteGrants))
        )
          draft += 1;
      draftPeriods = { count: draft, complete: rows.length <= SUMMARY_SCAN };
    }
    return {
      ok: true as const,
      leave,
      leavePending,
      cancellations,
      corrections,
      leaveComplete,
      ...(ranges === undefined
        ? {}
        : {
            window: ranges.window,
            correctionsInWindow: ranges.current.count,
            correctionsInWindowComplete: ranges.current.complete,
            earlierCorrections: ranges.earlier,
            olderCorrections: ranges.older,
          }),
      ...(draftPeriods === undefined ? {} : { draftPeriods }),
      complete,
    };
  },
});

/** Where one employee stands today, for the reviewer's team view. */
export type TeamTodayStatus =
  | "NOT_IN"
  | "OPEN_EARLIER"
  | "WORKING"
  | "NOT_YET"
  | "DONE"
  | "ON_LEAVE"
  | "OFF";
const TEAM_ORDER: readonly TeamTodayStatus[] = [
  "NOT_IN",
  "OPEN_EARLIER",
  "WORKING",
  "NOT_YET",
  "DONE",
  "ON_LEAVE",
  "OFF",
];

/**
 * Who is in, not yet in, on leave or off today (UX-030), read live for one
 * site (HR) or the actor's direct reports (a supervisor, optionally one
 * site). Read-only and bounded by the site employee limit; a team above it
 * answers LIMIT_EXCEEDED rather than a partial roster. "Not in" means the
 * planned start has passed without a clock-in today; an earlier day still
 * clocked in but not out is shown as such (it is never closed here). Rows
 * are ordered by what needs attention first.
 */
export const teamToday = queryWithOrg({
  args: {
    clockRefresh: v.optional(v.number()),
    // A string, so a stale or edited URL answers SITE_UNAVAILABLE.
    warehouseId: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: REVIEW,
  target: { table: "hrAttendanceDays" },
  handler: async (ctx, args) => {
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    const scope = await reviewScope(ctx);
    const today = clock.today;
    if (
      args.warehouseId !== undefined &&
      (await siteOf(ctx, scope.sites, args.warehouseId)) === null
    )
      return { ok: false as const, code: "SITE_UNAVAILABLE" };
    let candidates: readonly Employee[] | null;
    if (scope.admin) {
      if (args.warehouseId === undefined)
        return { ok: false as const, code: "SITE_REQUIRED" };
      candidates = await siteEmployeesInRange(
        ctx,
        args.warehouseId,
        today,
        today,
        MAX_SITE_EMPLOYEES,
      );
    } else {
      const reports = await employeesInRange(
        ctx.tenantDb.byIndex<Employee>(
          "hrEmployees",
          "by_orgId_supervisorUserId",
          [{ field: "supervisorUserId", value: scope.actorUserId }],
        ),
        today,
        today,
        MAX_SITE_EMPLOYEES,
      );
      candidates =
        reports === null
          ? null
          : reports.filter(
              (employee) =>
                args.warehouseId === undefined ||
                employee.warehouseId === args.warehouseId,
            );
    }
    if (candidates === null)
      return { ok: false as const, code: "LIMIT_EXCEEDED" };
    const grants = new Map<string, Promise<boolean>>();
    const rows = [];
    for (const employee of candidates) {
      if (
        employee.status !== "ACTIVE" ||
        !isEmployedOn(employmentOf(employee), today)
      )
        continue;
      const blocker = await reviewAccess(ctx, scope, employee, grants);
      if (blocker === "LIMIT_EXCEEDED")
        return { ok: false as const, code: "LIMIT_EXCEEDED" };
      if (blocker !== null) continue;
      const day = await dayOf(ctx, employee._id, today);
      const plan = day
        ? planFromStored(day.plan)
        : await livePlan(ctx, employee, today, clock.offset);
      const earlier = day?.clockInAt
        ? undefined
        : (await openDays(ctx, employee._id)).find(
            (open) =>
              compareDates(open.businessDate, today) < 0 &&
              open.clockInAt !== undefined &&
              open.clockOutAt === undefined,
          );
      const status: TeamTodayStatus =
        day?.approvedLeaveRequestId !== undefined
          ? "ON_LEAVE"
          : day?.clockInAt !== undefined
            ? day.clockOutAt === undefined
              ? "WORKING"
              : "DONE"
            : earlier !== undefined
              ? "OPEN_EARLIER"
              : plan.kind === "NONWORKING"
                ? "OFF"
                : plan.startAt <= clock.now
                  ? "NOT_IN"
                  : "NOT_YET";
      rows.push({
        employeeId: employee._id,
        code: employee.code,
        name: employee.displayName,
        status,
        plan:
          plan.kind === "SCHEDULED"
            ? {
                kind: plan.kind,
                startAt: plan.startAt,
                endAt: plan.endAt,
              }
            : {
                kind: plan.kind,
                reason: plan.reason,
                ...(plan.holidayName === undefined
                  ? {}
                  : { holidayName: plan.holidayName }),
              },
        ...(day?.clockInAt === undefined ? {} : { clockInAt: day.clockInAt }),
        ...(day?.clockOutAt === undefined
          ? {}
          : { clockOutAt: day.clockOutAt }),
        ...(earlier === undefined ? {} : { openDate: earlier.businessDate }),
      });
    }
    rows.sort(
      (a, b) =>
        TEAM_ORDER.indexOf(a.status) - TEAM_ORDER.indexOf(b.status) ||
        (a.code < b.code ? -1 : a.code > b.code ? 1 : 0),
    );
    return {
      ok: true as const,
      today,
      timezone: clock.timezone,
      rows,
    };
  },
});

/** Approvals types: leave, cancellation, time correction, other open day. */
export type ApprovalType = "LEAVE" | "CANCELLATION" | "CORRECTION" | "OPEN_DAY";
const APPROVAL_TYPES: readonly ApprovalType[] = [
  "LEAVE",
  "CANCELLATION",
  "CORRECTION",
  "OPEN_DAY",
];
/** Days the Approvals day list covers when no range is given. */
export const APPROVALS_DEFAULT_DAYS = 14;
type ApprovalSource = "leave" | "days";
type ApprovalCursor = { readonly s: ApprovalSource; readonly c: string };

const sourcesFor = (type: ApprovalType | undefined): ApprovalSource[] =>
  type === undefined
    ? ["leave", "days"]
    : type === "LEAVE" || type === "CANCELLATION"
      ? ["leave"]
      : ["days"];

function readApprovalCursor(
  value: string | undefined,
  sources: readonly ApprovalSource[],
): ApprovalCursor | null | "invalid" {
  if (value === undefined || value === "") return null;
  try {
    const parsed = JSON.parse(value) as Partial<ApprovalCursor>;
    if (
      (parsed.s !== "leave" && parsed.s !== "days") ||
      !sources.includes(parsed.s) ||
      typeof parsed.c !== "string"
    )
      return "invalid";
    return { s: parsed.s, c: parsed.c };
  } catch {
    return "invalid";
  }
}
const approvalCursor = (s: ApprovalSource, c: string) =>
  JSON.stringify({ s, c } satisfies ApprovalCursor);

/**
 * The unified Approvals inbox (UX-028): leave and cancellation requests
 * (soonest leave first), then open days of the date range (pending time
 * corrections and other open issues), as one paged list with shared site
 * and employee-search filters and an optional type. Each source is the
 * exact existing queue (same authorization, cursor binding and bounds);
 * a page never mixes sources, and the cursor names the source it
 * continues, so an exhausted source hands over to the next one. Opening a
 * row uses the existing detail routes.
 */
export const approvalsPage = queryWithOrg({
  args: {
    clockRefresh: v.optional(v.number()),
    ...hrPageArgs,
    type: v.optional(v.string()),
    warehouseId: v.optional(v.string()),
    search: v.optional(v.string()),
    from: v.optional(v.string()),
    to: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: REVIEW,
  target: { table: "hrLeaveRequests" },
  handler: async (ctx, args) => {
    if (
      args.type !== undefined &&
      !APPROVAL_TYPES.includes(args.type as ApprovalType)
    )
      return { ok: false as const, code: "APPROVAL_TYPE_INVALID" };
    const type = args.type as ApprovalType | undefined;
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    const sources = sourcesFor(type);
    const cursor = readApprovalCursor(args.cursor, sources);
    const scan = readApprovalCursor(args.scanCursor, sources);
    const reset = {
      ok: true as const,
      status: "reset" as const,
      page: [],
      isDone: false,
      continueCursor: "",
      scanned: 0,
      today: clock.today,
    };
    if (cursor === "invalid" || scan === "invalid") return reset;
    // A resumed scan may already have moved on to the next source.
    const position = scan ?? cursor ?? { s: sources[0]!, c: "" };
    const from =
      args.from ?? addDays(clock.today, -(APPROVALS_DEFAULT_DAYS - 1));
    const to = args.to ?? clock.today;
    const next = sources[sources.indexOf(position.s) + 1];
    const common = {
      pageSize: args.pageSize,
      ...(scan === null
        ? position.c === ""
          ? {}
          : { cursor: position.c }
        : {
            ...(cursor !== null && cursor.s === scan.s && cursor.c !== ""
              ? { cursor: cursor.c }
              : {}),
            ...(scan.c === "" ? {} : { scanCursor: scan.c }),
          }),
      warehouseId: args.warehouseId,
      search: args.search,
    };
    const answer =
      position.s === "leave"
        ? await leaveQueueScan(
            ctx,
            common,
            type === "LEAVE"
              ? (["PENDING"] satisfies LeaveQueueStatus[])
              : type === "CANCELLATION"
                ? (["CANCELLATION_REQUESTED"] satisfies LeaveQueueStatus[])
                : undefined,
          )
        : await reviewQueueScan(
            ctx,
            { ...common, from, to, tab: "OPEN" },
            type === "CORRECTION" || type === "OPEN_DAY" ? type : undefined,
          );
    if (!answer.ok) return answer;
    const page = answer as unknown as {
      readonly status: "ready" | "scanning" | "reset";
      readonly page: readonly Record<string, unknown>[];
      readonly isDone: boolean;
      readonly continueCursor: string;
      readonly scanCursor?: string;
      readonly scanned: number;
    };
    const rows = page.page.map((row) =>
      position.s === "leave"
        ? {
            kind:
              row.status === "CANCELLATION_REQUESTED"
                ? ("CANCELLATION" as const)
                : ("LEAVE" as const),
            ...row,
          }
        : { kind: "DAYS" as const, ...row },
    );
    if (page.status === "reset") return { ...reset };
    if (page.status === "scanning")
      return {
        ok: true as const,
        status: "scanning" as const,
        page: [],
        isDone: false,
        continueCursor: args.cursor ?? "",
        scanCursor: approvalCursor(position.s, page.scanCursor ?? ""),
        scanned: page.scanned,
        today: clock.today,
      };
    // This source is finished: an empty page hands straight over to the
    // next one, a page with rows ends here and the next page starts there.
    if (page.isDone && next !== undefined && rows.length === 0)
      return {
        ok: true as const,
        status: "scanning" as const,
        page: [],
        isDone: false,
        continueCursor: args.cursor ?? "",
        scanCursor: approvalCursor(next, ""),
        scanned: page.scanned,
        today: clock.today,
      };
    return {
      ok: true as const,
      status: "ready" as const,
      page: rows,
      isDone: page.isDone && next === undefined,
      continueCursor: page.isDone
        ? next === undefined
          ? ""
          : approvalCursor(next, "")
        : approvalCursor(position.s, page.continueCursor),
      scanned: page.scanned,
      today: clock.today,
      from,
      to,
    };
  },
});
