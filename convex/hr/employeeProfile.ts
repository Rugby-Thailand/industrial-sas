/**
 * Employee profile (personal, contact, emergency contact), private payment
 * details and the effective-dated employment lifecycle.
 *
 * Profile and payment details need the private details permission, lifecycle
 * the employees one. Every function re-checks the employee's site against the
 * administrator's scope; a record outside it answers NOT_FOUND.
 * Profile and payment details are only returned by these per-employee reads,
 * and what identifies or reaches the person only as dots: `reveal` shows one
 * value and records who looked. The registry list, search and self-service
 * never include them, and audit events name fields, never their values.
 */
import { v, type ObjectType } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { isIsoDate } from "../model/hr/calendar";
import { employmentState } from "../model/hr/lifecycle";
import { dropLeavings, scheduleChange } from "./plannedChanges";
import {
  paymentFields,
  profileFields,
  profileUpdateArgs,
  separationType,
} from "./schema/employeeProfile";
import {
  MASKED_PAYMENT_FIELDS,
  MASKED_PROFILE_FIELDS,
  maskedFieldIn,
  maskValue,
  mergeUpdate,
  type PaymentDraft,
  type ProfileDraft,
  validatePayment,
  validateProfile,
} from "../model/hr/profile";
import { ACCOUNT_SAVED } from "./accountEditors";
import { planLifecycleChange } from "./employeeLifecycle";
import { recordedRead } from "./recordedRead";
import {
  employmentDateBounds,
  fail,
  holds,
  hrCommand,
  memberName,
  type MemberNameCache,
  orgClock,
  siteAllowed,
  siteScope,
  type Employee,
} from "./shared";

const MAX_EVENTS = 100;

type Profile = Doc<"hrEmployeeProfiles">;
type Payment = Doc<"hrEmployeePayments">;

/** The employee when it exists inside the actor's site scope. */
export async function scopedEmployee(
  ctx: TenantFunctionContext,
  employeeId: string,
): Promise<Employee | null> {
  const record = await ctx.tenantDb.get<Employee>("hrEmployees", employeeId);
  if (record === null) return null;
  return (await siteAllowed(ctx, await siteScope(ctx), record.warehouseId))
    ? record
    : null;
}

async function onePer<Row extends Profile | Payment>(
  ctx: TenantFunctionContext,
  table: "hrEmployeeProfiles" | "hrEmployeePayments",
  employeeId: Id<"hrEmployees">,
): Promise<Row | null> {
  return await ctx.tenantDb
    .byIndex<Row>(table, "by_orgId_employeeId", [
      { field: "employeeId", value: employeeId },
    ])
    .unique();
}

export const storedProfile = (
  ctx: TenantFunctionContext,
  employeeId: Id<"hrEmployees">,
) => onePer<Profile>(ctx, "hrEmployeeProfiles", employeeId);

const PROFILE_KEYS = Object.keys(
  profileFields,
) as (keyof typeof profileFields)[];
const PAYMENT_KEYS = Object.keys(
  paymentFields,
) as (keyof typeof paymentFields)[];

/** Changed field names only: private values never enter the audit trail. */
function changedFields(
  keys: readonly string[],
  before: Record<string, unknown> | null,
  after: Record<string, unknown>,
) {
  return keys
    .filter((key) => (before?.[key] ?? undefined) !== (after[key] ?? undefined))
    .map((field) => ({ field }));
}

function pick<Key extends string>(
  row: Record<string, unknown> | null,
  keys: readonly Key[],
): Partial<Record<Key, unknown>> {
  const out: Partial<Record<Key, unknown>> = {};
  if (row === null) return out;
  for (const key of keys) if (row[key] !== undefined) out[key] = row[key];
  return out;
}

/** Stored details as a query may answer them, and which of them are dots. */
function masked<Key extends string, Hidden extends Key>(
  row: Record<string, unknown> | null,
  keys: readonly Key[],
  hidden: readonly Hidden[],
  mask: (field: Hidden, value: string) => string,
) {
  const values = pick(row, keys);
  const dots = hidden.filter((key) => values[key] !== undefined);
  for (const key of dots) values[key] = mask(key, values[key] as string);
  return { values, masked: dots };
}

/* Profile ----------------------------------------------------------------- */

export const employeeProfile = queryWithOrg({
  args: { employeeId: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.privateRead,
  target: { table: "hrEmployeeProfiles" },
  handler: async (ctx, args) => {
    const employee = await scopedEmployee(ctx, args.employeeId);
    if (employee === null) return { ok: false as const, code: "NOT_FOUND" };
    const row = await onePer<Profile>(ctx, "hrEmployeeProfiles", employee._id);
    const { values, masked: dots } = masked(
      row as Record<string, unknown> | null,
      PROFILE_KEYS,
      MASKED_PROFILE_FIELDS,
      maskValue,
    );
    return {
      ok: true as const,
      profile: values,
      masked: dots,
      version: row?.version ?? 0,
    };
  },
});

/**
 * Check one profile update; the caller writes after all its checks. Pass
 * null for an employee the same command still has to create.
 */
export async function planProfileSave(
  ctx: TenantFunctionContext,
  employee: Employee | null,
  args: Partial<ObjectType<typeof profileUpdateArgs>> & {
    /** Omit when the caller does not edit a version it has shown. */
    readonly expectedVersion?: number;
  },
) {
  const clock = orgClock(ctx);
  if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
  const dots = maskedFieldIn(PROFILE_KEYS, args);
  if (dots !== undefined) return fail("MASKED_VALUE", dots);
  const before =
    employee === null
      ? null
      : await onePer<Profile>(ctx, "hrEmployeeProfiles", employee._id);
  if (
    args.expectedVersion !== undefined &&
    (before?.version ?? 0) !== args.expectedVersion
  )
    return fail("PROFILE_STALE");
  const merged = mergeUpdate(
    PROFILE_KEYS,
    before as Record<string, unknown> | null,
    args,
  );
  const valid = validateProfile(merged as ProfileDraft, clock.today);
  if (!valid.ok) return fail(valid.error.code, valid.error.field);
  const fields: Record<string, unknown> = {};
  for (const key of PROFILE_KEYS)
    fields[key] = (valid.value as Record<string, unknown>)[key];
  const changes = changedFields(
    PROFILE_KEYS,
    before as Record<string, unknown> | null,
    fields,
  );
  return {
    write: async (target: Pick<Employee, "_id" | "warehouseId">) => {
      const now = Date.now();
      const actor = ctx.tenant.actor._id;
      let id: string;
      if (before === null) {
        id = await ctx.tenantDb.insert("hrEmployeeProfiles", {
          ...fields,
          employeeId: target._id,
          version: 1,
          createdAt: now,
          createdByUserId: actor,
          updatedAt: now,
          updatedByUserId: actor,
        });
      } else {
        id = before._id;
        await ctx.tenantDb.patch("hrEmployeeProfiles", before._id, {
          ...fields,
          version: before.version + 1,
          updatedAt: now,
          updatedByUserId: actor,
        });
      }
      return {
        documentId: id,
        warehouseId: target.warehouseId,
        changes,
      };
    },
  };
}

export const saveEmployeeProfile = mutationWithOrg({
  args: {
    /** Omitted fields are kept; an empty string clears a field. */
    ...profileUpdateArgs,
    requestId: v.string(),
    employeeId: v.id("hrEmployees"),
    /** 0 before the first save. */
    expectedVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.privateManage,
  target: { table: "hrEmployeeProfiles" },
  handler: async (ctx, args) => {
    const employee = await scopedEmployee(ctx, args.employeeId);
    return hrCommand(ctx, {
      operation: "hr.employee.profile.save",
      requestId: args.requestId,
      payload: { ...args, requestId: undefined },
      table: "hrEmployeeProfiles",
      warehouseId: employee?.warehouseId,
      run: async () => {
        if (employee === null) return fail("NOT_FOUND", "employeeId");
        const plan = await planProfileSave(ctx, employee, args);
        return "write" in plan ? await plan.write(employee) : plan;
      },
    });
  },
});

/* Payment ----------------------------------------------------------------- */

export const employeePayment = queryWithOrg({
  args: { employeeId: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.privateRead,
  target: { table: "hrEmployeePayments" },
  handler: async (ctx, args) => {
    const employee = await scopedEmployee(ctx, args.employeeId);
    if (employee === null) return { ok: false as const, code: "NOT_FOUND" };
    const row = await onePer<Payment>(ctx, "hrEmployeePayments", employee._id);
    const { values, masked: dots } = masked(
      row as Record<string, unknown> | null,
      PAYMENT_KEYS,
      MASKED_PAYMENT_FIELDS,
      maskValue,
    );
    return {
      ok: true as const,
      payment: row === null ? null : values,
      masked: dots,
      version: row?.version ?? 0,
    };
  },
});

export const saveEmployeePayment = mutationWithOrg({
  args: {
    ...paymentFields,
    requestId: v.string(),
    employeeId: v.id("hrEmployees"),
    expectedVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.privateManage,
  target: { table: "hrEmployeePayments" },
  handler: async (ctx, args) => {
    const employee = await scopedEmployee(ctx, args.employeeId);
    return hrCommand(ctx, {
      operation: ACCOUNT_SAVED,
      requestId: args.requestId,
      payload: { ...args, requestId: undefined },
      table: "hrEmployeePayments",
      warehouseId: employee?.warehouseId,
      run: async () => {
        if (employee === null) return fail("NOT_FOUND", "employeeId");
        const dots = maskedFieldIn(PAYMENT_KEYS, args);
        if (dots !== undefined) return fail("MASKED_VALUE", dots);
        const before = await onePer<Payment>(
          ctx,
          "hrEmployeePayments",
          employee._id,
        );
        if ((before?.version ?? 0) !== args.expectedVersion)
          return fail("PAYMENT_STALE");
        // Omitted bank fields are kept; choosing cash explicitly clears them.
        const merged = mergeUpdate(
          PAYMENT_KEYS,
          before as Record<string, unknown> | null,
          args as Record<string, unknown>,
        );
        const valid = validatePayment(merged as unknown as PaymentDraft);
        if (!valid.ok) return fail(valid.error.code, valid.error.field);
        const fields: Record<string, unknown> = {};
        for (const key of PAYMENT_KEYS)
          fields[key] = (valid.value as unknown as Record<string, unknown>)[
            key
          ];
        const now = Date.now();
        const actor = ctx.tenant.actor._id;
        let id: string;
        if (before === null) {
          id = await ctx.tenantDb.insert("hrEmployeePayments", {
            ...fields,
            method: valid.value.method,
            employeeId: employee._id,
            version: 1,
            createdAt: now,
            createdByUserId: actor,
            updatedAt: now,
            updatedByUserId: actor,
          });
        } else {
          id = before._id;
          await ctx.tenantDb.patch("hrEmployeePayments", before._id, {
            ...fields,
            version: before.version + 1,
            updatedAt: now,
            updatedByUserId: actor,
          });
        }
        return {
          documentId: id,
          warehouseId: employee.warehouseId,
          changes: changedFields(
            PAYMENT_KEYS,
            before as Record<string, unknown> | null,
            fields,
          ),
        };
      },
    });
  },
});

/* One value ---------------------------------------------------------------- */

const [firstMasked, ...otherMasked] = [
  ...MASKED_PROFILE_FIELDS,
  ...MASKED_PAYMENT_FIELDS,
];
const isPaymentField = (field: string) =>
  MASKED_PAYMENT_FIELDS.some((key) => key === field);

/**
 * Show one masked value. It leaves only through this recorded command, never
 * a subscription; the record names the field and the employee, not the value.
 */
export const reveal = mutationWithOrg({
  args: {
    requestId: v.string(),
    employeeId: v.string(),
    field: v.union(
      v.literal(firstMasked!),
      ...otherMasked.map((field) => v.literal(field)),
    ),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.privateRead,
  target: { table: "hrEmployeeProfiles" },
  handler: async (ctx, { requestId, employeeId, field }) => {
    const table = isPaymentField(field)
      ? "hrEmployeePayments"
      : "hrEmployeeProfiles";
    return await recordedRead(ctx, {
      operation: "hr.employee.private.reveal",
      requestId,
      payload: { employeeId, field },
      table,
      read: async () => {
        const employee = await scopedEmployee(ctx, employeeId);
        if (employee === null) return fail("NOT_FOUND", "employeeId");
        const row = await onePer<Profile | Payment>(ctx, table, employee._id);
        const value = (row as Record<string, unknown> | null)?.[field];
        return row === null || typeof value !== "string"
          ? fail("NOT_FOUND", field)
          : { documentId: row._id, employee, field, extra: { field, value } };
      },
    });
  },
});

/* Lifecycle --------------------------------------------------------------- */

export const employeeLifecycle = queryWithOrg({
  args: { employeeId: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.peopleRead,
  target: { table: "hrEmploymentEvents" },
  handler: async (ctx, args) => {
    const employee = await scopedEmployee(ctx, args.employeeId);
    if (employee === null) return { ok: false as const, code: "NOT_FOUND" };
    const clock = orgClock(ctx);
    const rows = await ctx.tenantDb
      .byIndex<Doc<"hrEmploymentEvents">>(
        "hrEmploymentEvents",
        "by_orgId_employeeId_recordedAt",
        [{ field: "employeeId", value: employee._id }],
      )
      .page({ limit: MAX_EVENTS, order: "desc" });
    const bounds = await employmentDateBounds(ctx, employee);
    const names: MemberNameCache = new Map();
    // Why somebody left is for those who manage people; the employee list
    // leaves it out too.
    const reasons = await holds(ctx, HR_PERMISSION.peopleManage);
    const { separation } = employee;
    return {
      ok: true as const,
      today: clock?.today ?? null,
      state: employmentState(employee),
      version: employee.version,
      employmentStartDate: employee.employmentStartDate,
      firstEffectiveDate: bounds.first,
      latestEffectiveDate: bounds.last,
      employmentIntervals: employee.employmentIntervals,
      probationEndDate: employee.probationEndDate,
      probationConfirmedDate: employee.probationConfirmedDate,
      separation:
        separation === undefined || reasons
          ? separation
          : { ...separation, reason: undefined },
      complete: rows.isDone,
      events: await Promise.all(
        rows.page.map(async (row) => ({
          id: row._id,
          type: row.type,
          effectiveDate: row.effectiveDate,
          reason: reasons ? row.reason : undefined,
          fromState: row.fromState,
          toState: row.toState,
          recordedAt: row.recordedAt,
          recordedByName: await memberName(ctx, row.recordedByUserId, names),
        })),
      ),
    };
  },
});

export const recordEmploymentEvent = mutationWithOrg({
  args: {
    requestId: v.string(),
    employeeId: v.id("hrEmployees"),
    expectedVersion: v.number(),
    kind: v.union(
      v.literal("CONFIRM_PROBATION"),
      v.literal("OFFBOARD"),
      v.literal("REINSTATE"),
    ),
    effectiveDate: v.string(),
    separationType: v.optional(separationType),
    reason: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.peopleManage,
  target: { table: "hrEmployees", id: (args) => args.employeeId },
  handler: async (ctx, args) => {
    const employee = await scopedEmployee(ctx, args.employeeId);
    return hrCommand(ctx, {
      operation: "hr.employee.lifecycle",
      requestId: args.requestId,
      payload: { ...args, requestId: undefined },
      table: "hrEmployees",
      warehouseId: employee?.warehouseId,
      run: async () => {
        if (employee === null) return fail("NOT_FOUND", "employeeId");
        if (employee.version !== args.expectedVersion)
          return fail("EMPLOYEE_STALE");
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        // Today is still a working day: the daily job records the leaving once
        // it is over. A new last day takes the place of the planned one.
        if (
          args.kind === "OFFBOARD" &&
          isIsoDate(args.effectiveDate) &&
          args.effectiveDate >= clock.today
        ) {
          if (args.separationType === undefined)
            return fail("LIFECYCLE_TYPE_REQUIRED", "separationType");
          const bounds = await employmentDateBounds(ctx, employee);
          if (bounds.last !== undefined && args.effectiveDate < bounds.last)
            return fail("LIFECYCLE_DATE_BEFORE_EVENT", "effectiveDate");
          const planned = await scheduleChange(
            ctx,
            employee,
            {
              kind: args.kind,
              separationType: args.separationType,
              reason: args.reason ?? "",
            },
            args.effectiveDate,
            clock,
            { replace: true },
          );
          return "id" in planned
            ? {
                documentId: employee._id,
                warehouseId: employee.warehouseId,
                changes: [{ field: "lastDay", to: args.effectiveDate }],
              }
            : planned;
        }
        const plan = await planLifecycleChange(ctx, employee, args);
        if (!("write" in plan)) return plan;
        if (args.kind === "OFFBOARD") await dropLeavings(ctx, employee._id);
        return {
          documentId: employee._id,
          warehouseId: employee.warehouseId,
          changes: await plan.write(),
        };
      },
    });
  },
});
