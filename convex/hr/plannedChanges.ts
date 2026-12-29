/**
 * Changes HR planned for a later day, and which leaving a person has now.
 * `peopleJobs` carries them out: a leaving the day after the last day.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { addDays, inclusiveDayCount, isIsoDate } from "../model/hr/calendar";
import { normalizeReason } from "../model/hr/employee";
import { planRolesBack } from "./basicRoles";
import { excludedAttendance } from "./employmentDays";
import type { HrRole } from "./leaverAccess";
import { fail, type Employee, type OrgClock, type Refusal } from "./shared";

type Schedule = Doc<"hrLifecycleSchedules">;
type Ctx = Pick<TenantFunctionContext, "tenantDb">;
/** One person's planned changes; `plan` keeps far fewer waiting. */
const MAX_SCHEDULES = 50;
/** Planned changes of the whole company read at once for a list. */
const MAX_LISTED = 100;
/** How long the list still names a leaving that could not be saved. */
const LISTED_DAYS = 90;

const MAX_PLANNED = 20;
const MAX_DAYS_AHEAD = 366;

/**
 * Keep one change for its day. `check` looks at it as of now, if it can;
 * `replace` puts it in the place of a leaving that is already planned.
 */
export async function scheduleChange(
  ctx: TenantFunctionContext,
  employee: Employee,
  change: Schedule["change"],
  effectiveDate: string,
  clock: OrgClock,
  {
    check,
    replace = false,
  }: {
    readonly check?: () => Promise<Refusal | null>;
    readonly replace?: boolean;
  } = {},
): Promise<Refusal | { readonly id: string }> {
  if (!isIsoDate(effectiveDate)) return fail("DATE_INVALID", "effectiveDate");
  const dueDate =
    change.kind === "OFFBOARD" ? addDays(effectiveDate, 1) : effectiveDate;
  // Past and present changes are recorded directly.
  if (dueDate <= clock.today) return fail("CHANGE_NOT_FUTURE", "effectiveDate");
  if (inclusiveDayCount(clock.today, dueDate) > MAX_DAYS_AHEAD)
    return fail("DATE_TOO_FAR", "effectiveDate");
  if ("reason" in change && normalizeReason(change.reason) === null)
    return fail("REASON_REQUIRED", "reason");
  if (change.kind === "OFFBOARD") {
    if (employee.separation !== undefined)
      return fail("LIFECYCLE_ALREADY_SEPARATED", "change");
    if (effectiveDate < employee.employmentStartDate)
      return fail("LIFECYCLE_DATE_BEFORE_START", "effectiveDate");
    // Leave or work after it would keep the job from saving it that night.
    const code = await leavingBlocker(ctx, employee, effectiveDate);
    if (code !== null) return fail(code, "effectiveDate");
  }
  const planned = (
    await ctx.tenantDb
      .byIndex<Schedule>(
        "hrLifecycleSchedules",
        "by_orgId_employeeId_dueDate",
        [{ field: "employeeId", value: employee._id }],
        { field: "dueDate", lower: { value: clock.today, inclusive: true } },
      )
      .all(1000)
  ).filter((row) => row.status === "SCHEDULED");
  if (planned.length >= MAX_PLANNED) return fail("LIMIT_EXCEEDED");
  if (
    !replace &&
    planned.some(
      (row) =>
        row.change.kind === change.kind &&
        (change.kind !== "ASSIGNMENT" || row.effectiveDate === effectiveDate),
    )
  )
    return fail("CHANGE_ALREADY_PLANNED", "effectiveDate");
  const refused = await check?.();
  if (refused) return refused;
  // One that could not be saved makes room for the new last day, and gives
  // back the access it ended: they work until then.
  let endedRoles: readonly HrRole[] = [];
  if (change.kind === "OFFBOARD") {
    const { back, left } = await planRolesBack(
      ctx,
      employee,
      await rolesTaken(ctx, employee._id),
    );
    await dropLeavings(ctx, employee._id);
    for (const { write } of back) await write();
    endedRoles = left;
  }
  return {
    id: await ctx.tenantDb.insert("hrLifecycleSchedules", {
      employeeId: employee._id,
      warehouseId: employee.warehouseId,
      change,
      effectiveDate,
      dueDate,
      status: "SCHEDULED",
      ...(endedRoles.length === 0 ? {} : { endedRoles: [...endedRoles] }),
      version: 1,
      createdAt: clock.now,
      createdByUserId: ctx.tenant.actor._id,
      updatedAt: clock.now,
      updatedByUserId: ctx.tenant.actor._id,
    }),
  };
}

/**
 * What keeps a leaving on this day from being saved: approved leave or
 * recorded work after it.
 */
export const leavingBlocker = async (
  ctx: TenantFunctionContext,
  employee: Employee,
  lastDay: string,
) =>
  (
    await excludedAttendance(
      ctx,
      employee,
      employee.employmentStartDate,
      lastDay,
    )
  )?.code ?? null;

/** It waits for its day, or it was due and could not be saved. */
const isOpen = (row: Schedule) =>
  row.change.kind === "OFFBOARD" &&
  (row.status === "SCHEDULED" || row.status === "FAILED");

async function openLeavings(
  { tenantDb }: Ctx,
  employeeId: Id<"hrEmployees">,
): Promise<readonly Schedule[]> {
  const rows = await tenantDb
    .byIndex<Schedule>("hrLifecycleSchedules", "by_orgId_employeeId_dueDate", [
      { field: "employeeId", value: employeeId },
    ])
    .take(MAX_SCHEDULES, "desc");
  return rows.filter(isOpen);
}

/** The roles that open leavings of this person have taken already. */
export const rolesTaken = async (
  ctx: Ctx,
  employeeId: Id<"hrEmployees">,
): Promise<readonly HrRole[]> => [
  ...new Set(
    (await openLeavings(ctx, employeeId)).flatMap(
      (row) => row.endedRoles ?? [],
    ),
  ),
];

/** They have left, whether or not their leaving could be saved. */
export const hasLeft = async (ctx: Ctx, employee: Employee, today: string) =>
  employee.separation !== undefined ||
  (await openLeavings(ctx, employee._id)).some(
    (row) => row.effectiveDate < today,
  );

/** A new last day, or a leaving saved by hand, takes the place of those. */
export async function dropLeavings(
  ctx: Pick<TenantFunctionContext, "tenantDb" | "tenant">,
  employeeId: Id<"hrEmployees">,
) {
  for (const row of await openLeavings(ctx, employeeId))
    await ctx.tenantDb.patch("hrLifecycleSchedules", row._id, {
      status: "CANCELLED",
      version: row.version + 1,
      updatedAt: Date.now(),
      updatedByUserId: ctx.tenant.actor._id,
    });
}

function shown(employee: Employee, rows: readonly Schedule[]) {
  if (employee.separation !== undefined) return undefined;
  const row = rows.find(({ status }) => status === "SCHEDULED") ?? rows[0];
  if (row?.change.kind !== "OFFBOARD") return undefined;
  return {
    id: row._id,
    version: row.version,
    type: row.change.separationType,
    lastDay: row.effectiveDate,
    /** It was due and could not be saved; `problem` says why. */
    failed: row.status === "FAILED",
    problem: row.errorCode,
  };
}

const leavingOf = async (ctx: Ctx, employee: Employee) =>
  shown(employee, await openLeavings(ctx, employee._id));

/**
 * The leaving one person's page shows, with what a list leaves out: leave
 * approved since that would keep it from being saved, and access it has ended.
 */
export async function leavingDetail(
  ctx: TenantFunctionContext,
  employee: Employee,
) {
  const leaving = await leavingOf(ctx, employee);
  if (leaving === undefined) return undefined;
  const blocker =
    leaving.failed || leaving.problem !== undefined
      ? null
      : await leavingBlocker(ctx, employee, leaving.lastDay);
  const { back, left } = await planRolesBack(
    ctx,
    employee,
    await rolesTaken(ctx, employee._id),
  );
  return {
    ...leaving,
    ...(blocker === null ? {} : { problem: blocker, blocked: true as const }),
    ...(back.length + left.length === 0
      ? {}
      : { accessEnded: true as const, accessReturns: left.length === 0 }),
  };
}

/** The same for a list: read once for everybody, or one by one past a limit. */
export function leavingReader(ctx: Ctx, today: string | undefined) {
  const read = async (status: Schedule["status"], lower?: string) =>
    await ctx.tenantDb
      .byIndex<Schedule>(
        "hrLifecycleSchedules",
        "by_orgId_status_dueDate",
        [{ field: "status", value: status }],
        ...(lower === undefined
          ? []
          : [{ field: "dueDate", lower: { value: lower, inclusive: true } }]),
      )
      .take(MAX_LISTED);
  let listed: Promise<Map<string, Schedule[]> | null> | undefined;
  const load = async () => {
    const [waiting, failed] = await Promise.all([
      read("SCHEDULED"),
      today === undefined ? [] : read("FAILED", addDays(today, -LISTED_DAYS)),
    ]);
    if (waiting.length >= MAX_LISTED || failed.length >= MAX_LISTED)
      return null;
    const people = new Map<string, Schedule[]>();
    for (const row of [...waiting, ...failed].filter(isOpen))
      people.set(row.employeeId, [...(people.get(row.employeeId) ?? []), row]);
    return people;
  };
  return async (employee: Employee) => {
    const people = await (listed ??= load());
    return people === null
      ? await leavingOf(ctx, employee)
      : shown(employee, people.get(employee._id) ?? []);
  };
}
