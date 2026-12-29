/**
 * The rules of saving one employee record. `planEmployeeSave` makes every
 * check and returns the write, so an import can check a whole file before
 * it changes anything and a dry run needs no rules of its own.
 */
import { v, type ObjectType } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import {
  permissionHolders,
  tenantAccessAdministratorReader,
} from "../lib/accessAdministrators";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { HR_PERMISSION } from "../model/authorization/navigationPermissions";
import { validateEmployeeDraft } from "../model/hr/employee";
import {
  replaceEmploymentBounds,
  separationPreserved,
  validateEmploymentChronology,
} from "../model/hr/lifecycle";
import { annualPeriod } from "../model/hr/policy";
import { validateSchedule } from "../model/hr/schedule";
import { foreignOpenBlocker } from "./intervalIntegrity";
import { validateEmployeeOrgReferences } from "./org";
import { planRequestMoves } from "./requestMoves";
import { employeeOrgFields } from "./schema/org";
import { excludedAttendance } from "./employmentDays";
import {
  closingPeriodAt,
  diff,
  employeeReviewIdentities,
  employmentDateBounds,
  fail,
  reviewedByActor,
  siteAllowed,
  siteOf,
  siteScope,
  type AuditChange,
  type Employee,
  type Refusal,
} from "./shared";

const scheduleValidator = v.object({
  workDays: v.array(v.number()),
  startTime: v.string(),
  endTime: v.string(),
  endsNextDay: v.boolean(),
  breakMinutes: v.number(),
});
export const employeeSaveArgs = {
  ...employeeOrgFields,
  // Modern callers replace this complete six-field group; legacy omission
  // preserves each saved value while still accepting supplied updates.
  replaceOrgFields: v.optional(v.literal(true)),
  /**
   * A new person whose department and position follow later. Only for a new
   * record: one that has them cannot lose them this way.
   */
  assignLater: v.optional(v.literal(true)),
  employeeId: v.optional(v.id("hrEmployees")),
  expectedVersion: v.optional(v.number()),
  warehouseId: v.id("warehouses"),
  code: v.string(),
  displayName: v.string(),
  userId: v.optional(v.id("users")),
  supervisorUserId: v.optional(v.id("users")),
  employmentStartDate: v.string(),
  preserveLeaveAnniversary: v.optional(v.literal(true)),
  employmentEndDate: v.optional(v.string()),
  status: v.union(v.literal("ACTIVE"), v.literal("INACTIVE")),
  schedule: v.optional(scheduleValidator),
};
export type EmployeeSave = ObjectType<typeof employeeSaveArgs>;

export interface PlannedSave {
  readonly write: () => Promise<{
    documentId: Id<"hrEmployees">;
    warehouseId: Id<"warehouses">;
    changes: AuditChange[];
  }>;
}

/**
 * Whether anybody besides the caller can save employee records. A record
 * opens its payslips and warnings to the linked account, and imports find it
 * by its code. So while a colleague can do it for them, nobody links a record
 * to themselves, new or existing, or changes the code of their own. A sole HR
 * administrator still can, and the change is in the record's history.
 */
async function othersManageEmployees(
  ctx: TenantFunctionContext,
): Promise<boolean> {
  const holders = await permissionHolders(
    tenantAccessAdministratorReader(ctx.tenantDb),
    HR_PERMISSION.peopleManage,
    Date.now(),
  );
  return [...holders.keys()].some((id) => id !== ctx.tenant.membership._id);
}

export async function planEmployeeSave(
  ctx: TenantFunctionContext,
  args: EmployeeSave,
): Promise<Refusal | PlannedSave> {
  const draft = validateEmployeeDraft(args);
  if (!draft.ok) return fail(draft.error.code, draft.error.field);
  let schedule = undefined;
  if (args.schedule !== undefined) {
    const valid = validateSchedule(args.schedule);
    if (!valid.ok)
      return fail(
        valid.error.code,
        "field" in valid.error ? valid.error.field : "schedule",
      );
    schedule = {
      workDays: [...valid.value.workDays],
      startTime: valid.value.startTime,
      endTime: valid.value.endTime,
      endsNextDay: valid.value.endsNextDay,
      breakMinutes: valid.value.breakMinutes,
    };
  }
  const scope = await siteScope(ctx);
  const site = await siteOf(ctx, scope, args.warehouseId);
  if (site === null) return fail("SITE_UNAVAILABLE", "warehouseId");

  const before =
    args.employeeId === undefined
      ? null
      : await ctx.tenantDb.get<Employee>("hrEmployees", args.employeeId);
  if (args.employeeId !== undefined) {
    if (before === null || !(await siteAllowed(ctx, scope, before.warehouseId)))
      return fail("NOT_FOUND", "employeeId");
    if (before.version !== args.expectedVersion) return fail("EMPLOYEE_STALE");
    if (before.warehouseId !== args.warehouseId) {
      const [recorded, activeLeave, frozenPeriod] = await Promise.all([
        ctx.tenantDb
          .byIndex<Doc<"hrAttendanceDays">>(
            "hrAttendanceDays",
            "by_orgId_employeeId_businessDate",
            [{ field: "employeeId", value: before._id }],
          )
          .first(),
        ctx.tenantDb
          .byIndex<Doc<"hrLeaveDayClaims">>(
            "hrLeaveDayClaims",
            "by_orgId_employeeId_businessDate",
            [{ field: "employeeId", value: before._id }],
          )
          .first(),
        ctx.tenantDb
          .byIndex<Doc<"hrPeriodRows">>(
            "hrPeriodRows",
            "by_orgId_employeeId_businessDate",
            [{ field: "employeeId", value: before._id }],
          )
          .first(),
      ]);
      if (recorded !== null || activeLeave !== null || frozenPeriod !== null)
        return fail("EMPLOYEE_SITE_LOCKED", "warehouseId");
    }
  }

  // An offboarded record stays INACTIVE with its last working day
  // until it is reinstated through the lifecycle.
  if (before !== null && !separationPreserved(before, args))
    return fail(
      "EMPLOYEE_SEPARATED",
      args.status === "INACTIVE" ? "employmentEndDate" : "status",
    );

  // A staged close reads the roster in code order from one snapshot:
  // no employee of its site may change until it publishes or cancels.
  for (const warehouseId of new Set([
    site._id,
    ...(before === null ? [] : [before.warehouseId]),
  ]))
    if ((await closingPeriodAt(ctx, warehouseId)) !== null)
      return fail("HR_PERIOD_CLOSING", "warehouseId");

  const sameCode = await ctx.tenantDb
    .byIndex<Employee>("hrEmployees", "by_orgId_code", [
      { field: "code", value: draft.value.code },
    ])
    .unique();
  if (sameCode !== null && sameCode._id !== before?._id)
    return fail("EMPLOYEE_CODE_TAKEN", "code");

  const orgFields = {
    branchId:
      args.branchId ?? (args.replaceOrgFields ? undefined : before?.branchId),
    departmentId:
      args.departmentId ??
      (args.replaceOrgFields ? undefined : before?.departmentId),
    positionId:
      args.positionId ??
      (args.replaceOrgFields ? undefined : before?.positionId),
    levelId:
      args.levelId ?? (args.replaceOrgFields ? undefined : before?.levelId),
    employmentType:
      args.employmentType ??
      (args.replaceOrgFields ? undefined : before?.employmentType),
    probationEndDate:
      args.probationEndDate ??
      (args.replaceOrgFields ? undefined : before?.probationEndDate),
  };
  // Validate the same effective values we persist, including retained
  // probation dates and tenant/current-inactive reference constraints.
  const effectiveDraft = validateEmployeeDraft({ ...args, ...orgFields });
  if (!effectiveDraft.ok)
    return fail(effectiveDraft.error.code, effectiveDraft.error.field);
  if (before !== null) {
    const invalidDates = validateEmploymentChronology(
      before,
      { ...args, ...orgFields },
      await employmentDateBounds(ctx, before),
    );
    if (invalidDates) return fail(invalidDates.code, invalidDates.field);
    const excluded = await excludedAttendance(
      ctx,
      before,
      args.employmentStartDate,
      args.employmentEndDate,
    );
    if (excluded) return fail(excluded.code, excluded.field);
  }
  const invalidOrg = await validateEmployeeOrgReferences(
    ctx,
    { ...args, ...orgFields },
    before,
    before === null && args.assignLater === true,
  );
  if (invalidOrg) return invalidOrg;

  if (before?.userId !== args.userId && before?.userId) {
    const open = await ctx.tenantDb
      .byIndex("hrAttendanceDays", "by_orgId_employeeId_open", [
        { field: "employeeId", value: before._id },
        { field: "open", value: true },
      ])
      .first();
    if (open) return fail("HR_LINK_OPEN_PUNCH", "userId");
  }
  if (args.userId !== undefined) {
    const member = await ctx.members.get(args.userId);
    if (member === null || !member.active)
      return fail("MEMBER_UNAVAILABLE", "userId");
    const linked = await ctx.tenantDb
      .byIndex<Employee>("hrEmployees", "by_orgId_userId", [
        { field: "userId", value: args.userId },
      ])
      .unique();
    if (linked !== null && linked._id !== before?._id)
      return fail("MEMBER_ALREADY_LINKED", "userId");
    if (before?.userId !== args.userId) {
      const conflict = await foreignOpenBlocker(ctx, before?._id, args.userId);
      if (conflict) return fail(conflict, "userId");
    }
  }
  if (args.supervisorUserId !== undefined) {
    const supervisor = await ctx.members.get(args.supervisorUserId);
    if (supervisor === null || !supervisor.active)
      return fail("SUPERVISOR_UNAVAILABLE", "supervisorUserId");
  }

  const identities =
    before === null
      ? new Set<Id<"users">>()
      : await employeeReviewIdentities(ctx, before);
  if (identities === null) return fail("LIMIT_EXCEEDED", "userId");
  if (
    args.userId === ctx.tenant.actor._id &&
    !identities.has(args.userId) &&
    before !== null
  ) {
    const reviewed = await reviewedByActor(ctx, before);
    if (reviewed === null) return fail("LIMIT_EXCEEDED", "userId");
    if (reviewed) return fail("EMPLOYEE_SELF_LINK_REVIEWED", "userId");
  }
  if (args.userId === ctx.tenant.actor._id) {
    const links = before?.userId !== args.userId;
    const recodes = before !== null && before.code !== draft.value.code;
    if ((links || recodes) && (await othersManageEmployees(ctx)))
      return links
        ? fail("EMPLOYEE_SELF_LINK_NOT_ALONE", "userId")
        : fail("EMPLOYEE_OWN_CODE_NOT_ALONE", "code");
  }
  if (args.userId !== undefined) identities.add(args.userId);

  let leaveServiceStartDate = before?.leaveServiceStartDate;
  if (
    before &&
    !leaveServiceStartDate &&
    args.employmentStartDate !== before.employmentStartDate
  ) {
    const annualAccounts = await ctx.tenantDb
      .byIndex<Doc<"hrLeaveAccounts">>(
        "hrLeaveAccounts",
        "by_orgId_employeeId_type_periodStart",
        [
          { field: "employeeId", value: before._id },
          { field: "type", value: "ANNUAL" },
        ],
      )
      .all(1000);
    const affected = annualAccounts.some((account) => {
      const proposed = annualPeriod(args.employmentStartDate, account.asOf);
      return (
        proposed.start !== account.periodStart ||
        proposed.end !== account.periodEnd ||
        proposed.eligible !==
          annualPeriod(before.employmentStartDate, account.asOf).eligible
      );
    });
    if (affected) {
      const establishedYearMatches = annualAccounts.every((account) => {
        const established = annualPeriod(
          before.employmentStartDate,
          account.asOf,
        );
        return (
          established.start === account.periodStart &&
          established.end === account.periodEnd
        );
      });
      if (!establishedYearMatches)
        return fail("LEAVE_PERIOD_OVERLAP", "employmentStartDate");
      if (!args.preserveLeaveAnniversary)
        return fail(
          "LEAVE_ANNIVERSARY_CONFIRMATION_REQUIRED",
          "employmentStartDate",
        );
      leaveServiceStartDate = before.employmentStartDate;
    }
  }
  const requestMoves =
    before === null || before.warehouseId === site._id
      ? null
      : await planRequestMoves(ctx, before._id, site._id);
  if (requestMoves !== null && !("write" in requestMoves)) return requestMoves;
  const fields = {
    warehouseId: site._id,
    code: draft.value.code,
    displayName: draft.value.displayName,
    userId: args.userId,
    reviewExcludedUserIds: [...identities],
    supervisorUserId: args.supervisorUserId,
    employmentStartDate: args.employmentStartDate,
    ...(leaveServiceStartDate ? { leaveServiceStartDate } : {}),
    employmentEndDate: args.employmentEndDate,
    ...(before?.employmentIntervals === undefined
      ? {}
      : {
          employmentIntervals: replaceEmploymentBounds(
            before,
            args.employmentStartDate,
            args.employmentEndDate,
          ),
        }),
    ...orgFields,
    status: args.status,
    schedule,
  };
  return {
    write: async () => {
      const now = Date.now();
      const actor = ctx.tenant.actor._id;
      let id: Id<"hrEmployees">;
      if (before === null) {
        id = (await ctx.tenantDb.insert("hrEmployees", {
          ...fields,
          version: 1,
          createdAt: now,
          createdByUserId: actor,
          updatedAt: now,
          updatedByUserId: actor,
        })) as Id<"hrEmployees">;
      } else {
        id = before._id;
        await ctx.tenantDb.patch("hrEmployees", before._id, {
          ...fields,
          version: before.version + 1,
          updatedAt: now,
          updatedByUserId: actor,
        });
        await requestMoves?.write();
      }
      return {
        documentId: id,
        warehouseId: site._id,
        changes: diff(before as Record<string, unknown> | null, fields),
      };
    },
  };
}

/** The record as it stands, with some fields replaced: a full save. */
export const employeeSaveOf = (
  employee: Employee,
  changes: Partial<EmployeeSave>,
): EmployeeSave => ({
  employeeId: employee._id,
  expectedVersion: employee.version,
  warehouseId: employee.warehouseId,
  code: employee.code,
  displayName: employee.displayName,
  employmentStartDate: employee.employmentStartDate,
  status: employee.status,
  ...(employee.userId && { userId: employee.userId }),
  ...(employee.supervisorUserId && {
    supervisorUserId: employee.supervisorUserId,
  }),
  ...(employee.employmentEndDate && {
    employmentEndDate: employee.employmentEndDate,
  }),
  ...(employee.schedule && { schedule: employee.schedule }),
  ...changes,
});
