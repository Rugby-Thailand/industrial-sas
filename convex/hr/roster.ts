/**
 * Named FIXED shifts and the monthly employee roster.
 *
 * Shift definitions belong to one site; codes are unique per site. A roster
 * command assigns one shift, an explicit OFF or a clear (weekly fallback) to
 * one or more employee dates of one site in a single atomic, idempotent and
 * audited write. Every cell carries the revision the editor saw; rows are
 * never deleted, so revisions stay monotonic across clears (ABA-safe).
 *
 * Immutable recorded plan rule: a date that already has an attendance day
 * (its plan was captured) or lies in a closed period is refused for every
 * action, including clear, and the whole command writes nothing. A date
 * claimed by an active leave request (whose submission captured the plan)
 * is refused the same way until the request is withdrawn or returned. There
 * is no retroactive recalculation here (S04-21 stays deferred).
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  datesInRange,
  inclusiveDayCount,
  isIsoDate,
  isoWeekday,
  type IsoDate,
} from "../model/hr/calendar";
import {
  MAX_ROSTER_CELLS,
  MAX_ROSTER_EMPLOYEES,
  MAX_SITE_SHIFTS,
  monthDates,
  rosterPlanFor,
  validateShiftDraft,
} from "../model/hr/roster";
import {
  HR_MAX_CHUNK,
  hrPageArgs,
  hrScanPage,
  isHrPageSize,
} from "./pagination";
import {
  assignCells,
  cellChanges,
  frozenCovering,
  leaveClaimedDates,
  rosterCellEligible,
  type RosterTarget,
} from "./rosterAssign";
import {
  shiftExtraArgs,
  shiftExtras,
  shiftExtrasView,
  shiftSnapshot,
} from "./shiftSnapshots";
import {
  hasCapturedPlan,
  diff,
  employedInRange,
  employeeRosterRowsInRange,
  fail,
  frozenPlanReader,
  holidaysInRange,
  hrCommand,
  isRefusal,
  orgClock,
  planView,
  rosterAssignment,
  siteEmployeesInRange,
  sitePeriodsEndingFrom,
  siteOf,
  siteScope,
  planFromStored,
  type Employee,
} from "./shared";

export { rosterCellEligible };
/** Employees of one roster page hydrated at once (each issues 4 reads). */
const ROSTER_HYDRATE_CONCURRENCY = 10;
type Shift = Doc<"hrShifts">;

const shiftColor = v.union(
  v.literal("sky"),
  v.literal("teal"),
  v.literal("green"),
  v.literal("amber"),
  v.literal("rose"),
  v.literal("violet"),
  v.literal("slate"),
);

const shiftView = (shift: Shift) => ({
  id: shift._id,
  code: shift.code,
  name: shift.name,
  ...(shift.description === undefined
    ? {}
    : { description: shift.description }),
  color: shift.color,
  status: shift.status,
  startTime: shift.startTime,
  endTime: shift.endTime,
  endsNextDay: shift.endsNextDay,
  breakMinutes: shift.breakMinutes,
  ...shiftExtrasView(shift),
  version: shift.version,
});

async function siteShifts(
  ctx: TenantFunctionContext,
  warehouseId: string,
): Promise<{ readonly items: readonly Shift[]; readonly complete: boolean }> {
  const rows = await ctx.tenantDb
    .byIndex<Shift>("hrShifts", "by_orgId_warehouseId_code", [
      { field: "warehouseId", value: warehouseId },
    ])
    .take(MAX_SITE_SHIFTS + 1);
  return {
    items: rows.slice(0, MAX_SITE_SHIFTS),
    complete: rows.length <= MAX_SITE_SHIFTS,
  };
}

/** One site's shift catalogue in code order, optionally by status. */
export const shifts = queryWithOrg({
  args: {
    warehouseId: v.string(),
    status: v.optional(
      v.union(v.literal("ACTIVE"), v.literal("INACTIVE"), v.literal("ALL")),
    ),
  },
  returns: v.any(),
  anyPermissionCodes: [HR_PERMISSION.scheduleManage, HR_PERMISSION.peopleRead],
  target: { table: "hrShifts" },
  handler: async (ctx, args) => {
    const site = await siteOf(ctx, await siteScope(ctx), args.warehouseId);
    if (site === null) return { ok: false as const, code: "SITE_UNAVAILABLE" };
    const list = await siteShifts(ctx, site._id);
    const status = args.status ?? "ALL";
    return {
      ok: true as const,
      site: { id: site._id, code: site.code, name: site.name },
      complete: list.complete,
      items: list.items
        .filter((shift) => status === "ALL" || shift.status === status)
        .map(shiftView),
    };
  },
});

export const saveShift = mutationWithOrg({
  args: {
    requestId: v.string(),
    warehouseId: v.id("warehouses"),
    shiftId: v.optional(v.id("hrShifts")),
    expectedVersion: v.optional(v.number()),
    code: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    color: shiftColor,
    status: v.union(v.literal("ACTIVE"), v.literal("INACTIVE")),
    startTime: v.string(),
    endTime: v.string(),
    endsNextDay: v.boolean(),
    breakMinutes: v.number(),
    ...shiftExtraArgs,
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.scheduleManage,
  target: { table: "hrShifts", id: (args) => args.shiftId },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.shift.save",
      requestId: args.requestId,
      payload: { ...args, requestId: undefined },
      table: "hrShifts",
      warehouseId: args.warehouseId,
      run: async () => {
        const draft = validateShiftDraft(args);
        if (!draft.ok)
          return fail(
            draft.error.code,
            "field" in draft.error ? draft.error.field : "startTime",
          );
        const site = await siteOf(ctx, await siteScope(ctx), args.warehouseId);
        if (site === null) return fail("SITE_UNAVAILABLE", "warehouseId");
        const before =
          args.shiftId === undefined
            ? null
            : await ctx.tenantDb.get<Shift>("hrShifts", args.shiftId);
        if (args.shiftId !== undefined) {
          // A shift never moves between sites; another site's ID is absent.
          if (before === null || before.warehouseId !== site._id)
            return fail("NOT_FOUND", "shiftId");
          if (before.version !== args.expectedVersion)
            return fail("SHIFT_STALE");
        }
        const sameCode = await ctx.tenantDb
          .byIndex<Shift>("hrShifts", "by_orgId_warehouseId_code", [
            { field: "warehouseId", value: site._id },
            { field: "code", value: draft.value.code },
          ])
          .unique();
        if (sameCode !== null && sameCode._id !== before?._id)
          return fail("SHIFT_CODE_TAKEN", "code");
        const extras = shiftExtras(draft.value, args, before);
        if (isRefusal(extras)) return extras;
        if (before === null) {
          const catalogue = await siteShifts(ctx, site._id);
          if (catalogue.items.length >= MAX_SITE_SHIFTS)
            return fail("SHIFT_LIMIT_EXCEEDED");
        }
        const fields = {
          code: draft.value.code,
          name: draft.value.name,
          description: draft.value.description,
          color: draft.value.color,
          status: args.status,
          startTime: draft.value.startTime,
          endTime: draft.value.endTime,
          endsNextDay: draft.value.endsNextDay,
          breakMinutes: draft.value.breakMinutes,
          ...extras,
        };
        const now = Date.now();
        const actor = ctx.tenant.actor._id;
        let id: Id<"hrShifts">;
        if (before === null) {
          id = (await ctx.tenantDb.insert("hrShifts", {
            warehouseId: site._id,
            ...fields,
            version: 1,
            createdAt: now,
            createdByUserId: actor,
            updatedAt: now,
            updatedByUserId: actor,
          })) as Id<"hrShifts">;
        } else {
          id = before._id;
          // Assigned dates keep their snapshot; this edit applies only to
          // later assignments.
          await ctx.tenantDb.patch("hrShifts", before._id, {
            ...fields,
            version: before.version + 1,
            updatedAt: now,
            updatedByUserId: actor,
          });
        }
        return {
          documentId: id,
          warehouseId: site._id,
          changes: diff(before as Record<string, unknown> | null, fields),
        };
      },
    }),
});

/* Roster ------------------------------------------------------------------- */

/**
 * Site-level facts of one roster month: holidays, the shift catalogue, the
 * dates a closed or closing period freezes, and the runs of other dates
 * (where a frozen plan decides the lock). Only periods ending in or after
 * the month can cover one of its dates, whatever their length or overlap.
 */
async function rosterSiteFacts(
  ctx: TenantFunctionContext,
  siteId: string,
  dates: readonly IsoDate[],
) {
  const first = dates[0]!;
  const [holidays, periods, catalogue] = await Promise.all([
    holidaysInRange(ctx, siteId, first, dates[dates.length - 1]!),
    sitePeriodsEndingFrom(ctx, siteId, first),
    siteShifts(ctx, siteId),
  ]);
  const closed = new Set(
    dates.filter((date) => frozenCovering(periods, date) !== undefined),
  );
  const open: [IsoDate, IsoDate][] = [];
  let previous = false;
  for (const date of dates) {
    const isOpen = !closed.has(date);
    if (isOpen && previous) open[open.length - 1]![1] = date;
    else if (isOpen) open.push([date, date]);
    previous = isOpen;
  }
  return { holidays, catalogue, closed, open };
}

/** The dates one answer covers: a month, or a run of days such as a week. */
const MAX_RANGE_DAYS = 31;
function rosterDates(args: {
  readonly month?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}): readonly IsoDate[] | "MONTH_INVALID" | "DATE_INVALID" {
  const { month, from, to } = args;
  if (from === undefined && to === undefined)
    return monthDates(month ?? "") ?? "MONTH_INVALID";
  if (
    month !== undefined ||
    from === undefined ||
    to === undefined ||
    !isIsoDate(from) ||
    !isIsoDate(to) ||
    to < from ||
    inclusiveDayCount(from, to) > MAX_RANGE_DAYS
  )
    return "DATE_INVALID";
  return datesInRange(from, to);
}

const includes = (value: string, search: string) =>
  value.toLocaleLowerCase().includes(search.toLocaleLowerCase());

/**
 * One site's roster: a page of employee rows × every date of a month, or of
 * the days `from`–`to` (a week can cross two months), in site employee-code
 * order (`hrScanPage`, one index lane).
 *
 * Employment in those dates, search and department are matched while
 * scanning, so a filter narrows pages instead of applying after a cap. A
 * page reads only its own employees' attendance days, roster rows, leave
 * claims and frozen plans (one range read each, ten employees at a time);
 * holidays, the periods that can cover the dates and the shift catalogue
 * are read once per answered page.
 *
 * Callers that predate paging omit `pageSize`: they get one 50-employee page
 * (the former grid size) with its rows also under `employees`.
 */
export const roster = queryWithOrg({
  args: {
    warehouseId: v.string(),
    /** A whole month, or `from` and `to` (at most 31 days) instead. */
    month: v.optional(v.string()),
    from: v.optional(v.string()),
    to: v.optional(v.string()),
    search: v.optional(v.string()),
    departmentId: v.optional(v.string()),
    ...hrPageArgs,
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.scheduleManage,
  target: { table: "hrRosterAssignments" },
  handler: async (ctx, args) => {
    const legacy = args.pageSize === undefined;
    const pageSize = args.pageSize ?? MAX_ROSTER_EMPLOYEES;
    if (!isHrPageSize(pageSize))
      return { ok: false as const, code: "PAGE_SIZE_INVALID" };
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    const dates = rosterDates(args);
    if (typeof dates === "string") return { ok: false as const, code: dates };
    const site = await siteOf(ctx, await siteScope(ctx), args.warehouseId);
    if (site === null) return { ok: false as const, code: "SITE_UNAVAILABLE" };
    const first = dates[0]!;
    const last = dates[dates.length - 1]!;
    const search = args.search?.trim() ?? "";
    const departmentId =
      args.departmentId === undefined || args.departmentId === ""
        ? null
        : args.departmentId;

    // Site-level facts, read once and only for an answered page.
    let facts: ReturnType<typeof rosterSiteFacts> | undefined;
    const siteFacts = () => (facts ??= rosterSiteFacts(ctx, site._id, dates));
    const departments = new Map<string, Promise<string | null>>();
    const departmentName = (id: string | undefined) => {
      if (id === undefined) return null;
      let name = departments.get(id);
      if (name === undefined) {
        name = ctx.tenantDb
          .get<Doc<"hrDepartments">>("hrDepartments", id)
          .then((row) => row?.name ?? null);
        departments.set(id, name);
      }
      return name;
    };

    // Preserve the unpaged contract: cap employed staff before applying UI
    // filters, and finish the bounded site scan across former-employee rows.
    // Refuse before loading any employee's monthly cells.
    const legacyEmployees = legacy
      ? await siteEmployeesInRange(
          ctx,
          site._id,
          first,
          last,
          MAX_ROSTER_EMPLOYEES,
        )
      : undefined;
    if (legacyEmployees === null)
      return { ok: false as const, code: "LIMIT_EXCEEDED" };
    const match = (employee: Employee) =>
      employee.warehouseId === site._id &&
      employedInRange(employee, first, last) &&
      (search === "" ||
        includes(employee.code, search) ||
        includes(employee.displayName, search)) &&
      (departmentId === null || employee.departmentId === departmentId);
    const hydrate = async (employee: Employee) => {
      const [{ holidays, closed, open }, department] = await Promise.all([
        siteFacts(),
        departmentName(employee.departmentId),
      ]);
      return await rosterRow(ctx, {
        employee,
        siteId: site._id,
        dates,
        holidays,
        closed,
        open,
        offset: clock.offset,
        departmentName: department,
      });
    };
    const legacyPage = async (employees: readonly Employee[]) => {
      const selected = employees.filter(match);
      const rows: Awaited<ReturnType<typeof hydrate>>[] = [];
      for (
        let offset = 0;
        offset < selected.length;
        offset += ROSTER_HYDRATE_CONCURRENCY
      )
        rows.push(
          ...(await Promise.all(
            selected
              .slice(offset, offset + ROSTER_HYDRATE_CONCURRENCY)
              .map(hydrate),
          )),
        );
      return {
        status: "ready" as const,
        page: rows,
        isDone: true,
        continueCursor: "",
      };
    };
    const page =
      legacyEmployees !== undefined
        ? await legacyPage(legacyEmployees)
        : await hrScanPage(ctx, {
            surface: "roster",
            criteria: {
              site: site._id,
              from: first,
              to: last,
              search,
              departmentId,
            },
            pageSize,
            cursor: args.cursor,
            scanCursor: args.scanCursor,
            table: "hrEmployees",
            lanes: [
              {
                key: site._id,
                index: "by_orgId_warehouseId_code",
                equality: [{ field: "warehouseId", value: site._id }],
              },
            ],
            chunk:
              search !== "" || departmentId !== null ? HR_MAX_CHUNK : pageSize,
            match,
            hydrate,
            // Bounded, as elsewhere, so a page never issues hundreds of reads
            // at once.
            concurrency: ROSTER_HYDRATE_CONCURRENCY,
          });
    if (page.status !== "ready") return { ok: true as const, ...page };
    const { holidays, catalogue } = await siteFacts();
    return {
      ok: true as const,
      today: clock.today,
      ...(args.month === undefined ? {} : { month: args.month }),
      site: { id: site._id, code: site.code, name: site.name },
      dates: dates.map((date) => ({
        date,
        weekday: isoWeekday(date),
        ...(holidays.has(date) ? { holidayName: holidays.get(date) } : {}),
      })),
      shifts: catalogue.items.map(shiftView),
      shiftsComplete: catalogue.complete,
      // Old clients read `employees`; send the rows once, not twice.
      ...(legacy
        ? (({ page: rows, ...rest }) => ({ ...rest, employees: rows }))(page)
        : page),
    };
  },
});

/**
 * One employee's roster row for the dates: per-employee index reads only.
 * Days and live assignment times count only at this site (a moved
 * employee's old-site rows keep just their global revision).
 */
async function rosterRow(
  ctx: TenantFunctionContext,
  input: {
    readonly employee: Employee;
    readonly siteId: string;
    readonly dates: readonly IsoDate[];
    readonly holidays: ReadonlyMap<IsoDate, string>;
    /** Dates frozen by a closed or closing period. */
    readonly closed: ReadonlySet<IsoDate>;
    /** The runs of the other dates, where frozen plans are read. */
    readonly open: readonly (readonly [IsoDate, IsoDate])[];
    readonly offset: number;
    readonly departmentName: string | null;
  },
) {
  const { employee, siteId, dates, holidays, closed } = input;
  const first = dates[0]!;
  const last = dates[dates.length - 1]!;
  const [rows, recorded, claimed, frozen] = await Promise.all([
    employeeRosterRowsInRange(ctx, employee._id, first, last),
    ctx.tenantDb
      .byIndex<Doc<"hrAttendanceDays">>(
        "hrAttendanceDays",
        "by_orgId_employeeId_businessDate",
        [{ field: "employeeId", value: employee._id }],
        {
          field: "businessDate",
          lower: { value: first, inclusive: true },
          upper: { value: last, inclusive: true },
        },
      )
      .all(dates.length * 2),
    leaveClaimedDates(ctx, employee._id, first, last, dates.length * 2),
    frozenPlanReader(ctx, employee._id, input.open),
  ]);
  const days = new Map<IsoDate, Doc<"hrAttendanceDays">>();
  for (const day of recorded)
    if (day.warehouseId === siteId && hasCapturedPlan(day, input.offset))
      days.set(day.businessDate, day);
  const cells = await Promise.all(
    dates.map(async (date) => {
      const revisionRow = rows.get(date);
      // Old-site times never transfer implicitly. Keep only the global
      // employee/date revision so a new authorized decision can replace
      // the old row without an unresolvable stale revision or an ABA reset.
      const row = revisionRow?.warehouseId === siteId ? revisionRow : undefined;
      const day = days.get(date);
      const eligibility = rosterCellEligible(employee, siteId, date);
      const plan = day
        ? undefined
        : rosterPlanFor({
            date,
            schedule: employee.schedule,
            assignment: rosterAssignment(row),
            holidayName: holidays.get(date),
            offsetMinutes: input.offset,
          });
      const lock = day
        ? "RECORDED"
        : closed.has(date)
          ? "PERIOD_CLOSED"
          : (await frozen(date))
            ? "FROZEN"
            : claimed.has(date)
              ? "LEAVE_CLAIMED"
              : eligibility !== "OK"
                ? eligibility
                : null;
      return {
        date,
        revision: revisionRow?.revision ?? 0,
        assignment:
          row === undefined || row.kind === "CLEARED"
            ? null
            : row.kind === "OFF"
              ? { kind: "OFF" as const }
              : {
                  kind: "SHIFT" as const,
                  shiftId: row.shift?.shiftId,
                  code: row.shift?.code ?? "",
                  name: row.shift?.name ?? "",
                  color: row.shift?.color ?? "slate",
                  version: row.shift?.version ?? 0,
                  startTime: row.shift?.startTime ?? "",
                  endTime: row.shift?.endTime ?? "",
                  endsNextDay: row.shift?.endsNextDay ?? false,
                },
        // The captured plan of a recorded day is shown as recorded.
        plan: planView(day ? planFromStored(day.plan) : plan!),
        recorded: day !== undefined,
        lock,
      };
    }),
  );
  return {
    id: employee._id,
    code: employee.code,
    displayName: employee.displayName,
    status: employee.status,
    departmentId: employee.departmentId ?? null,
    departmentName: input.departmentName,
    cells,
  };
}

const cellValidator = v.object({
  employeeId: v.id("hrEmployees"),
  date: v.string(),
  /** The cell revision the editor saw; 0 when it had never been assigned. */
  expectedRevision: v.number(),
});

const writtenRevisions = (
  cells: readonly {
    readonly employeeId: string;
    readonly date: string;
    readonly expectedRevision: number;
  }[],
) =>
  cells.map(({ employeeId, date, expectedRevision }) => ({
    employeeId,
    date,
    revision: expectedRevision + 1,
  }));

/**
 * Assign one shift, an explicit OFF or a clear to the selected cells.
 * Every cell is validated before anything is written; one refusal refuses
 * the whole command and writes no assignment and no attendance. The answer
 * names each written cell with its new revision, so an Undo can tell whether
 * somebody changed the cell since.
 */
export const assignRoster = mutationWithOrg({
  args: {
    requestId: v.string(),
    warehouseId: v.id("warehouses"),
    action: v.union(
      v.object({
        kind: v.literal("SHIFT"),
        shiftId: v.id("hrShifts"),
        expectedShiftVersion: v.number(),
      }),
      v.object({ kind: v.literal("OFF") }),
      v.object({ kind: v.literal("CLEAR") }),
    ),
    cells: v.array(cellValidator),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.scheduleManage,
  target: { table: "hrRosterAssignments" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.roster.assign",
      requestId: args.requestId,
      payload: { ...args, requestId: undefined },
      table: "hrRosterAssignments",
      warehouseId: args.warehouseId,
      // A written cell is always one past the revision the editor saw, so a
      // replay answers the same without storing it.
      replay: async () =>
        (await siteOf(ctx, await siteScope(ctx), args.warehouseId)) === null
          ? fail("SITE_UNAVAILABLE", "warehouseId")
          : { cells: writtenRevisions(args.cells) },
      run: async () => {
        if (args.cells.length < 1 || args.cells.length > MAX_ROSTER_CELLS)
          return fail("ROSTER_SELECTION_INVALID", "cells");
        const seen = new Set<string>();
        const employeeIds = new Set<string>();
        const month = args.cells[0]!.date.slice(0, 7);
        const dates = monthDates(month);
        if (dates === null) return fail("DATE_INVALID", "cells");
        for (const cell of args.cells) {
          if (!isIsoDate(cell.date)) return fail("DATE_INVALID", "cells");
          employeeIds.add(cell.employeeId);
          if (
            cell.date.slice(0, 7) !== month ||
            employeeIds.size > MAX_ROSTER_EMPLOYEES
          )
            return fail("ROSTER_SELECTION_INVALID", "cells");
          if (!Number.isSafeInteger(cell.expectedRevision))
            return fail("ROSTER_SELECTION_INVALID", "cells");
          const key = `${cell.employeeId}:${cell.date}`;
          if (seen.has(key)) return fail("ROSTER_SELECTION_INVALID", "cells");
          seen.add(key);
        }
        const site = await siteOf(ctx, await siteScope(ctx), args.warehouseId);
        if (site === null) return fail("SITE_UNAVAILABLE", "warehouseId");

        const { action } = args;
        let shift: Shift | null = null;
        if (action.kind === "SHIFT") {
          shift = await ctx.tenantDb.get<Shift>("hrShifts", action.shiftId);
          if (shift === null || shift.warehouseId !== site._id)
            return fail("NOT_FOUND", "shiftId");
          if (shift.status !== "ACTIVE")
            return fail("SHIFT_INACTIVE", "shiftId");
          if (shift.version !== action.expectedShiftVersion)
            return fail("SHIFT_STALE", "shiftId");
          for (const cell of args.cells)
            if (shiftSnapshot(shift, cell.date) === null)
              return fail(
                "SHIFT_NOT_ON_DATE",
                "cells",
                `${cell.employeeId}:${cell.date}`,
              );
        }
        const kind =
          action.kind === "CLEAR" ? ("CLEARED" as const) : action.kind;
        const targetOn = (date: IsoDate): RosterTarget =>
          shift === null
            ? { kind }
            : { kind, shift: shiftSnapshot(shift, date)! };

        const written = await assignCells(ctx, {
          siteId: site._id,
          dates,
          cells: args.cells.map((cell) => ({
            ...cell,
            target: targetOn(cell.date),
          })),
        });
        if (isRefusal(written)) return written;
        return {
          documentId: written.firstId,
          warehouseId: site._id,
          extra: { cells: writtenRevisions(args.cells) },
          changes: [
            { field: "action", to: kind },
            { field: "cells", to: String(written.cells.length) },
            ...(shift === null
              ? []
              : [{ field: "shift", to: `${shift.code}@${shift.version}` }]),
            ...cellChanges(written.cells),
          ],
        };
      },
    }),
});
