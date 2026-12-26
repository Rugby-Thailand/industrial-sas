/**
 * Fingerprint terminals: the register, who each device user is, and an
 * import of punches already read from a device. Talking to a terminal is
 * not built, because no device model has been chosen; the same import is
 * where such a link would deliver.
 *
 * A terminal does not say "in" or "out": the first punch of a business date
 * starts the day and every later one moves its end. A punch that can only be
 * the end of a shift whose start was missed is refused as PUNCH_UNMATCHED, so
 * one missed scan never shifts every later day. Each row is kept with what
 * became of it, so one bad row never blocks the rest.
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
  MS_PER_MINUTE,
  addDays,
  toLocal,
  type IsoDate,
} from "../model/hr/calendar";
import {
  EARLY_ARRIVAL_MINUTES,
  MAX_PLAUSIBLE_MINUTES,
  isEmployedOn,
  openDayDeadline,
  resolveClockInDate,
  type DayPlan,
} from "../model/hr/schedule";
import { comingPlan } from "./arrivals";
import { workRulesOn } from "./dayResults";
import { clockOutOvertime, recordClock } from "./clockRecord";
import { workedIntervalBlocker } from "./intervalIntegrity";
import { isRunning } from "./plans";
import { clockActiveStatus } from "./schema/clock";
import {
  dayOf,
  diff,
  employeeReviewIdentities,
  employmentOf,
  ensureDay,
  fail,
  hrCommand,
  isRefusal,
  livePlan,
  orgClock,
  periodLockCode,
  planFromStored,
  recordedDay,
  siteOf,
  siteScope,
  type AttendanceDay,
  type Employee,
  type OrgClock,
} from "./shared";

type Device = Doc<"hrClockDevices">;
type Punch = Doc<"hrDevicePunches">;
export const MAX_SITE_DEVICES = 99;
export const MAX_DEVICE_USERS = 2000;
/** Each row may read and write a whole day, so an import stays small. */
export const MAX_IMPORT_ROWS = 40;
const DEVICE_TEXT = /^[A-Za-z0-9_.:-]{1,60}$/;

async function scopedDevice(ctx: TenantFunctionContext, deviceId: string) {
  const device = await ctx.tenantDb.get<Device>("hrClockDevices", deviceId);
  return device !== null &&
    (await siteOf(ctx, await siteScope(ctx), device.warehouseId)) !== null
    ? device
    : null;
}

/**
 * SELF_REVIEW when the actor is, or was, this employee's account: an
 * administrator may not link or import punches for their own attendance.
 */
async function selfDealing(
  ctx: TenantFunctionContext,
  employee: Employee,
): Promise<"SELF_REVIEW" | "LIMIT_EXCEEDED" | null> {
  const identities = await employeeReviewIdentities(ctx, employee);
  if (identities === null) return "LIMIT_EXCEEDED";
  return identities.has(ctx.tenant.actor._id) ? "SELF_REVIEW" : null;
}

const enrollmentsOf = async (ctx: TenantFunctionContext, deviceId: string) =>
  await ctx.tenantDb
    .byIndex<Doc<"hrDeviceEnrollments">>(
      "hrDeviceEnrollments",
      "by_orgId_deviceId_deviceUserCode",
      [{ field: "deviceId", value: deviceId }],
    )
    .all(MAX_DEVICE_USERS);

export const list = queryWithOrg({
  args: { warehouseId: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrClockDevices" },
  handler: async (ctx, args) => {
    const site = await siteOf(ctx, await siteScope(ctx), args.warehouseId);
    if (site === null) return { ok: false as const, code: "SITE_UNAVAILABLE" };
    const devices = await ctx.tenantDb
      .byIndex<Device>("hrClockDevices", "by_orgId_warehouseId", [
        { field: "warehouseId", value: site._id },
      ])
      .all(MAX_SITE_DEVICES);
    return {
      ok: true as const,
      items: devices.map((device) => ({
        id: device._id,
        name: device.name,
        serial: device.serial,
        status: device.status,
        // No live link exists: the last import is all that is known.
        lastImportAt: device.lastImportAt ?? null,
        lastPunchAt: device.lastPunchAt ?? null,
        version: device.version,
      })),
    };
  },
});

export const saveDevice = mutationWithOrg({
  args: {
    requestId: v.string(),
    warehouseId: v.id("warehouses"),
    deviceId: v.optional(v.id("hrClockDevices")),
    expectedVersion: v.number(),
    name: v.string(),
    serial: v.string(),
    status: clockActiveStatus,
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrClockDevices", id: (args) => args.deviceId },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.clockDevice.save",
      requestId: args.requestId,
      payload: { ...args, requestId: undefined },
      table: "hrClockDevices",
      warehouseId: args.warehouseId,
      run: async () => {
        const site = await siteOf(ctx, await siteScope(ctx), args.warehouseId);
        if (site === null) return fail("SITE_UNAVAILABLE", "warehouseId");
        const name = args.name.trim();
        const serial = args.serial.trim().toUpperCase();
        if (name.length < 1 || name.length > 120)
          return fail("DEVICE_NAME_INVALID", "name");
        if (!DEVICE_TEXT.test(serial))
          return fail("DEVICE_SERIAL_INVALID", "serial");
        const before =
          args.deviceId === undefined
            ? null
            : await scopedDevice(ctx, args.deviceId);
        if (
          args.deviceId !== undefined &&
          (before === null || before.warehouseId !== site._id)
        )
          return fail("NOT_FOUND", "deviceId");
        if ((before?.version ?? 0) !== args.expectedVersion)
          return fail("DEVICE_STALE");
        const taken = await ctx.tenantDb
          .byIndex<Device>("hrClockDevices", "by_orgId_serial", [
            { field: "serial", value: serial },
          ])
          .unique();
        if (taken !== null && taken._id !== before?._id)
          return fail("DEVICE_SERIAL_TAKEN", "serial");
        if (
          before === null &&
          (
            await ctx.tenantDb
              .byIndex<Device>("hrClockDevices", "by_orgId_warehouseId", [
                { field: "warehouseId", value: site._id },
              ])
              .take(MAX_SITE_DEVICES)
          ).length >= MAX_SITE_DEVICES
        )
          return fail("LIMIT_EXCEEDED");
        const now = Date.now();
        const actor = ctx.tenant.actor._id;
        const fields = { name, serial, status: args.status };
        const audit = { updatedAt: now, updatedByUserId: actor };
        let id: string;
        if (before === null)
          id = await ctx.tenantDb.insert("hrClockDevices", {
            warehouseId: site._id,
            ...fields,
            version: 1,
            createdAt: now,
            createdByUserId: actor,
            ...audit,
          });
        else {
          id = before._id;
          await ctx.tenantDb.patch("hrClockDevices", before._id, {
            ...fields,
            version: before.version + 1,
            ...audit,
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

/** The device's user numbers and the employees behind them. */
export const enrollments = queryWithOrg({
  args: { deviceId: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrDeviceEnrollments" },
  handler: async (ctx, args) => {
    const device = await scopedDevice(ctx, args.deviceId);
    if (device === null) return { ok: false as const, code: "NOT_FOUND" };
    const rows = await enrollmentsOf(ctx, device._id);
    return {
      ok: true as const,
      items: await Promise.all(
        rows.map(async (row) => {
          const employee = await ctx.tenantDb.get<Employee>(
            "hrEmployees",
            row.employeeId,
          );
          return {
            id: row._id,
            deviceUserCode: row.deviceUserCode,
            employeeId: row.employeeId,
            employeeCode: employee?.code ?? "",
            employeeName: employee?.displayName ?? "",
          };
        }),
      ),
    };
  },
});

/** Say which employee a device user is; no employee removes the link. */
export const enroll = mutationWithOrg({
  args: {
    requestId: v.string(),
    deviceId: v.id("hrClockDevices"),
    deviceUserCode: v.string(),
    employeeId: v.optional(v.id("hrEmployees")),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrClockDevices", id: (args) => args.deviceId },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.clockDevice.enroll",
      requestId: args.requestId,
      payload: { ...args, requestId: undefined },
      table: "hrClockDevices",
      run: async () => {
        const device = await scopedDevice(ctx, args.deviceId);
        if (device === null) return fail("NOT_FOUND", "deviceId");
        const deviceUserCode = args.deviceUserCode.trim();
        if (!DEVICE_TEXT.test(deviceUserCode))
          return fail("DEVICE_USER_INVALID", "deviceUserCode");
        const rows = await enrollmentsOf(ctx, device._id);
        const before = rows.find(
          (row) => row.deviceUserCode === deviceUserCode,
        );
        if (args.employeeId === undefined) {
          if (before === undefined) return fail("NOT_FOUND", "deviceUserCode");
          await ctx.tenantDb.delete("hrDeviceEnrollments", before._id);
        } else {
          const employee = await ctx.tenantDb.get<Employee>(
            "hrEmployees",
            args.employeeId,
          );
          if (employee === null || employee.warehouseId !== device.warehouseId)
            return fail("NOT_FOUND", "employeeId");
          // Whoever imports punches must not be the person they count for.
          const refusal = await selfDealing(ctx, employee);
          if (refusal !== null) return fail(refusal, "employeeId");
          if (
            rows.some(
              (row) =>
                row.employeeId === employee._id && row._id !== before?._id,
            )
          )
            return fail("DEVICE_EMPLOYEE_TAKEN", "employeeId");
          if (before === undefined && rows.length >= MAX_DEVICE_USERS)
            return fail("LIMIT_EXCEEDED");
          if (before === undefined)
            await ctx.tenantDb.insert("hrDeviceEnrollments", {
              deviceId: device._id,
              deviceUserCode,
              employeeId: employee._id,
              createdAt: Date.now(),
              createdByUserId: ctx.tenant.actor._id,
            });
          else
            await ctx.tenantDb.patch("hrDeviceEnrollments", before._id, {
              employeeId: employee._id,
              createdAt: Date.now(),
              createdByUserId: ctx.tenant.actor._id,
            });
        }
        return {
          documentId: device._id,
          warehouseId: device.warehouseId,
          changes: [
            {
              field: `user:${deviceUserCode}`,
              ...(before === undefined ? {} : { from: before.employeeId }),
              ...(args.employeeId === undefined ? {} : { to: args.employeeId }),
            },
          ],
        };
      },
    }),
});

type Outcome = Pick<Punch, "outcome" | "refusal" | "businessDate">;

type Scheduled = Extract<DayPlan, { kind: "SCHEDULED" }>;

/**
 * The earliest clock-in a punch may still end: the early-arrival window, or
 * earlier while the whole day stays within the plausible 16 hours, so
 * pre-shift overtime keeps working. A start before it is no arrival for this
 * shift; most likely it ended the shift before.
 */
const earliestStart = (plan: Scheduled) =>
  Math.min(
    plan.startAt - EARLY_ARRIVAL_MINUTES * MS_PER_MINUTE,
    plan.endAt - MAX_PLAUSIBLE_MINUTES * MS_PER_MINUTE,
  );

/**
 * The business date a punch starts, as a clock-in at that time would, and
 * whether it is unmatched: the end of a shift whose start was missed. Such a
 * punch is at or after that date's planned end, or it comes after
 * yesterday's planned end, while yesterday is still waiting for its end and
 * today's shift is too far off for an arrival. Its date is the shift it ends.
 */
async function startOf(
  ctx: TenantFunctionContext,
  employee: Employee,
  at: number,
  offset: number,
): Promise<{ readonly date: IsoDate; readonly unmatched: boolean }> {
  const today = toLocal(at, offset).date;
  const yesterday = addDays(today, -1);
  const load = async (date: IsoDate) => {
    const day = await dayOf(ctx, employee._id, date);
    const plan: DayPlan =
      (day === null ? undefined : recordedDay(day, offset))?.plan ??
      (await livePlan(ctx, employee, date, offset));
    return { day, plan };
  };
  const [previous, current] = await Promise.all([load(yesterday), load(today)]);
  const upcoming = await comingPlan(ctx, employee, at, offset, current, load);
  const date = resolveClockInDate({
    now: at,
    offsetMinutes: offset,
    planOf: (date) => (date === today ? current.plan : previous.plan),
    hasClockIn: (date) =>
      (date === today ? current.day : previous.day)?.clockInAt !== undefined,
    upcoming,
  });
  const own =
    date === today
      ? current.plan
      : date === yesterday
        ? previous.plan
        : upcoming;
  if (own?.kind === "SCHEDULED" && at >= own.endAt)
    return { date, unmatched: true };
  const before = previous.plan;
  if (
    date === today &&
    before.kind === "SCHEDULED" &&
    previous.day?.clockOutAt === undefined &&
    before.endAt <= at &&
    // The same allowance after the planned end as an open day gets.
    at < openDayDeadline(before, before.startAt, undefined) &&
    isEmployedOn(employmentOf(employee), yesterday) &&
    !(current.plan.kind === "SCHEDULED" && at >= earliestStart(current.plan))
  )
    return { date: yesterday, unmatched: true };
  return { date, unmatched: false };
}

/**
 * A started day this punch can still end. A day whose clock-in came too
 * early for its shift is not ended here: that start most likely ended the
 * shift before, and ending it with this punch would join two shifts' scans.
 */
async function dayToEnd(
  ctx: TenantFunctionContext,
  employee: Employee,
  at: number,
  offset: number,
): Promise<AttendanceDay | null> {
  const today = toLocal(at, offset).date;
  for (const date of [today, addDays(today, -1)]) {
    const day = await dayOf(ctx, employee._id, date);
    if (day?.clockInAt === undefined) continue;
    const plan = planFromStored(day.plan);
    if (
      day.clockInAt < at &&
      isRunning(day, at) &&
      (plan.kind !== "SCHEDULED" || day.clockInAt >= earliestStart(plan))
    )
      return day;
  }
  return null;
}

async function applyPunch(
  ctx: TenantFunctionContext,
  device: Device,
  employee: Employee,
  at: number,
  requestId: string,
  clock: OrgClock,
): Promise<Outcome> {
  const refused = (refusal: string, businessDate?: string): Outcome => ({
    outcome: "REFUSED",
    refusal,
    ...(businessDate === undefined ? {} : { businessDate }),
  });
  const ending = await dayToEnd(ctx, employee, at, clock.offset);
  const start =
    ending === null ? await startOf(ctx, employee, at, clock.offset) : null;
  const date = ending?.businessDate ?? start!.date;
  const rules = await workRulesOn(ctx, date);
  if (rules?.attendance.mobileOnly === true)
    return refused("CLOCK_MOBILE_ONLY", date);
  if (
    employee.status !== "ACTIVE" ||
    !isEmployedOn(employmentOf(employee), date)
  )
    return refused("HR_OUTSIDE_EMPLOYMENT", date);
  const locked = await periodLockCode(ctx, employee.warehouseId, date);
  if (locked !== null) return refused(locked, date);
  const day = ending ?? (await dayOf(ctx, employee._id, date));
  if (day?.approvedLeaveRequestId !== undefined)
    return refused("HR_DAY_ON_APPROVED_LEAVE", date);
  // A reviewer's decision stands; a late import must not undo it.
  if (
    day?.certification !== undefined ||
    day?.pendingCorrectionId !== undefined
  )
    return refused("DAY_ALREADY_REVIEWED", date);
  const evidence = { method: "FINGERPRINT" as const, deviceId: device._id };
  const guard = (rules?.attendance.repeatScanSeconds ?? 0) * 1000;
  if (ending !== null) {
    const last = ending.clockOutAt ?? ending.clockInAt!;
    if (at <= last) return refused("PUNCH_OUT_OF_ORDER", date);
    if (at - last < guard) return refused("CLOCK_REPEATED", date);
    const conflict = await workedIntervalBlocker(
      ctx,
      employee,
      date,
      ending,
      ending.clockInAt!,
      at,
      clock.now,
    );
    if (conflict) return refused(conflict, date);
    const overtime = await clockOutOvertime(ctx, employee, ending, at, clock);
    if (isRefusal(overtime)) return refused(overtime.error.code, date);
    await overtime();
    await recordClock(
      ctx,
      employee,
      ending,
      "CLOCK_OUT",
      requestId,
      at,
      evidence,
      "DEVICE_IMPORT",
    );
    return { outcome: "CLOCK_OUT", businessDate: date };
  }
  if (day?.clockInAt !== undefined) return refused("PUNCH_OUT_OF_ORDER", date);
  // Opening a day with it would start every later day at the wrong scan.
  if (start?.unmatched === true) return refused("PUNCH_UNMATCHED", date);
  const conflict = await workedIntervalBlocker(
    ctx,
    employee,
    date,
    day,
    at,
    at + 1,
    clock.now,
  );
  if (conflict) return refused(conflict, date);
  const opened = await ensureDay(ctx, employee, date, clock.offset);
  await recordClock(
    ctx,
    employee,
    opened,
    "CLOCK_IN",
    requestId,
    at,
    evidence,
    "DEVICE_IMPORT",
  );
  return { outcome: "CLOCK_IN", businessDate: date };
}

export const importPunches = mutationWithOrg({
  args: {
    requestId: v.string(),
    deviceId: v.id("hrClockDevices"),
    rows: v.array(
      v.object({ deviceUserCode: v.string(), occurredAt: v.number() }),
    ),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.requestsManage,
  target: { table: "hrClockDevices", id: (args) => args.deviceId },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.clockDevice.import",
      requestId: args.requestId,
      payload: { ...args, requestId: undefined },
      table: "hrClockDevices",
      run: async () => {
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        const device = await scopedDevice(ctx, args.deviceId);
        if (device === null) return fail("NOT_FOUND", "deviceId");
        if (device.status !== "ACTIVE") return fail("DEVICE_INACTIVE");
        if (args.rows.length < 1 || args.rows.length > MAX_IMPORT_ROWS)
          return fail("IMPORT_ROWS_INVALID", "rows");
        for (const [index, row] of args.rows.entries())
          if (
            !DEVICE_TEXT.test(row.deviceUserCode) ||
            !Number.isSafeInteger(row.occurredAt) ||
            row.occurredAt <= 0 ||
            row.occurredAt > clock.now
          )
            return fail("IMPORT_ROW_INVALID", `rows.${index}`);
        const users = new Map(
          (await enrollmentsOf(ctx, device._id)).map((row) => [
            row.deviceUserCode,
            row.employeeId,
          ]),
        );
        const summary = { clockIn: 0, clockOut: 0, refused: 0, duplicate: 0 };
        const refusals: { row: number; code: string }[] = [];
        // A row for the actor's own employee record is refused and reported.
        const selfRefusals = new Map<string, Promise<string | null>>();
        const punchOf = async (
          employee: Employee,
          occurredAt: number,
        ): Promise<Outcome> => {
          let self = selfRefusals.get(employee._id);
          if (self === undefined) {
            self = selfDealing(ctx, employee);
            selfRefusals.set(employee._id, self);
          }
          const refusal = await self;
          return refusal !== null
            ? { outcome: "REFUSED", refusal }
            : await applyPunch(
                ctx,
                device,
                employee,
                occurredAt,
                args.requestId,
                clock,
              );
        };
        const ordered = args.rows
          .map((row, index) => ({ ...row, index }))
          .sort((a, b) => a.occurredAt - b.occurredAt);
        for (const { deviceUserCode, occurredAt, index } of ordered) {
          const seen = await ctx.tenantDb
            .byIndex<Punch>(
              "hrDevicePunches",
              "by_orgId_deviceId_deviceUserCode_occurredAt",
              [
                { field: "deviceId", value: device._id },
                { field: "deviceUserCode", value: deviceUserCode },
                { field: "occurredAt", value: occurredAt },
              ],
            )
            .unique();
          // Applied before. A refused row may succeed now, so it runs again.
          if (seen !== null && seen.outcome !== "REFUSED") {
            summary.duplicate += 1;
            continue;
          }
          const employeeId = users.get(deviceUserCode);
          const employee =
            employeeId === undefined
              ? null
              : await ctx.tenantDb.get<Employee>("hrEmployees", employeeId);
          const outcome: Outcome =
            employee === null || employee.warehouseId !== device.warehouseId
              ? { outcome: "REFUSED", refusal: "DEVICE_USER_UNKNOWN" }
              : await punchOf(employee, occurredAt);
          const fields = {
            employeeId: employee?._id as Id<"hrEmployees"> | undefined,
            businessDate: outcome.businessDate,
            outcome: outcome.outcome,
            refusal: outcome.refusal,
            importedAt: clock.now,
            importedByUserId: ctx.tenant.actor._id,
          };
          if (seen === null)
            await ctx.tenantDb.insert("hrDevicePunches", {
              deviceId: device._id,
              deviceUserCode,
              occurredAt,
              ...fields,
            });
          else await ctx.tenantDb.patch("hrDevicePunches", seen._id, fields);
          if (outcome.outcome === "CLOCK_IN") summary.clockIn += 1;
          else if (outcome.outcome === "CLOCK_OUT") summary.clockOut += 1;
          else {
            summary.refused += 1;
            refusals.push({ row: index, code: outcome.refusal ?? "REFUSED" });
          }
        }
        await ctx.tenantDb.patch("hrClockDevices", device._id, {
          lastImportAt: clock.now,
          lastPunchAt: Math.max(
            device.lastPunchAt ?? 0,
            ordered.at(-1)!.occurredAt,
          ),
        });
        return {
          documentId: device._id,
          warehouseId: device.warehouseId,
          extra: { summary: { ...summary, refusals } },
          changes: Object.entries(summary).map(([field, count]) => ({
            field,
            to: String(count),
          })),
        };
      },
    }),
});

/** Imported punches of a device, newest first. */
export const punches = queryWithOrg({
  args: { deviceId: v.string(), cursor: v.optional(v.string()) },
  returns: v.any(),
  permissionCode: HR_PERMISSION.requestsManage,
  target: { table: "hrDevicePunches" },
  handler: async (ctx, args) => {
    const device = await scopedDevice(ctx, args.deviceId);
    if (device === null) return { ok: false as const, code: "NOT_FOUND" };
    const page = await ctx.tenantDb
      .byIndex<Punch>("hrDevicePunches", "by_orgId_deviceId_occurredAt", [
        { field: "deviceId", value: device._id },
      ])
      .page({
        limit: 50,
        order: "desc",
        ...(args.cursor === undefined ? {} : { cursor: args.cursor }),
      });
    return {
      ok: true as const,
      items: page.page.map((row) => ({
        id: row._id,
        deviceUserCode: row.deviceUserCode,
        occurredAt: row.occurredAt,
        employeeId: row.employeeId ?? null,
        businessDate: row.businessDate ?? null,
        outcome: row.outcome,
        refusal: row.refusal ?? null,
        importedAt: row.importedAt,
      })),
      nextCursor: page.isDone ? null : page.continueCursor,
    };
  },
});
