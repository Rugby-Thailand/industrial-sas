/** What somebody's leaving brings about, for whoever enters the last day. */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { MEMBERSHIP_ROLE_LIMIT } from "../lib/authorization";
import { HR_PERMISSION } from "../lib/permissions";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { addDays, isIsoDate } from "../model/hr/calendar";
import { planRolesBack } from "./basicRoles";
import { scopedEmployee } from "./employeeProfile";
import { HR_ROLES } from "./leaverAccess";
import { DEFAULT_PEOPLE_POLICY, policyRow } from "./peoplePolicy";
import { leavingBlocker, rolesTaken } from "./plannedChanges";
import { orgClock, siteAllowed, siteScope, type Employee } from "./shared";

type Ctx = Pick<TenantFunctionContext, "tenantDb">;
/** More is said as "more than". */
const MOST = 50;
/** Read to find them: some have left themselves. */
const MAX_TEAM = 100;

const counted = (rows: readonly unknown[]) => ({
  count: Math.min(rows.length, MOST),
  more: rows.length > MOST,
});

/** Their own requests that nobody has answered, of every kind. */
async function ownWaiting({ tenantDb }: Ctx, employee: Employee) {
  const newest = <Row extends Doc<"hrRequests"> | Doc<"hrLeaveRequests">>(
    table: "hrRequests" | "hrLeaveRequests",
  ) =>
    tenantDb
      .byIndex<Row>(table, "by_orgId_employeeId_submittedAt", [
        { field: "employeeId", value: employee._id },
      ])
      .take(2 * MOST, "desc");
  const [requests, leave, fixes] = await Promise.all([
    newest<Doc<"hrRequests">>("hrRequests"),
    newest<Doc<"hrLeaveRequests">>("hrLeaveRequests"),
    tenantDb
      .byIndex<Doc<"hrCorrectionRequests">>(
        "hrCorrectionRequests",
        "by_orgId_warehouseId_status_businessDate",
        [
          { field: "warehouseId", value: employee.warehouseId },
          { field: "status", value: "PENDING" },
        ],
      )
      .take(2 * MOST, "desc"),
  ]);
  return counted([
    ...[...requests, ...leave].filter(({ status }) => status === "PENDING"),
    ...fixes.filter(({ employeeId }) => employeeId === employee._id),
  ]);
}

/** Which roles end by themselves and how many others somebody must take. */
async function accessOf(
  ctx: Pick<TenantFunctionContext, "tenantDb" | "members">,
  employee: Employee,
) {
  const member =
    employee.userId === undefined
      ? null
      : await ctx.members.get(employee.userId);
  if (member === null || !member.active) return null;
  const grants = await ctx.tenantDb
    .byIndex<Doc<"membershipRoles">>(
      "membershipRoles",
      "by_orgId_membershipId_roleId",
      [{ field: "membershipId", value: member.membershipId }],
    )
    .take(MEMBERSHIP_ROLE_LIMIT);
  let ends = 0;
  let stays = 0;
  for (const { roleId } of grants) {
    const role = await ctx.tenantDb.get<Doc<"roles">>("roles", roleId);
    if (role === null || role.status !== "ACTIVE") continue;
    if (HR_ROLES.some((key) => key === role.key)) ends += 1;
    else stays += 1;
  }
  return { ends: ends > 0, stays };
}

/** Who still has this person as their team lead; moved a part at a time. */
async function teamOf(ctx: TenantFunctionContext, employee: Employee) {
  if (employee.userId === undefined) return { people: [], more: false };
  const { rows, truncated } = await ctx.tenantDb
    .byIndex<Employee>("hrEmployees", "by_orgId_supervisorUserId", [
      { field: "supervisorUserId", value: employee.userId },
    ])
    .upTo(MAX_TEAM);
  const scope = await siteScope(ctx);
  const people = [];
  for (const row of rows)
    if (
      row.separation === undefined &&
      (await siteAllowed(ctx, scope, row.warehouseId))
    )
      people.push({
        id: row._id,
        version: row.version,
        name: row.displayName,
        userId: row.userId,
      });
  return {
    people: people.slice(0, MOST),
    more: truncated || people.length > MOST,
  };
}

export const preview = queryWithOrg({
  args: { employeeId: v.string(), lastDay: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.peopleManage,
  target: { table: "hrEmployees" },
  handler: async (ctx, args) => {
    if (!isIsoDate(args.lastDay))
      return { ok: false as const, code: "DATE_INVALID" };
    const employee = await scopedEmployee(ctx, args.employeeId);
    if (employee === null) return { ok: false as const, code: "NOT_FOUND" };
    const { leaverAccessDays } =
      (await policyRow(ctx)) ?? DEFAULT_PEOPLE_POLICY;
    const today = orgClock(ctx)?.today;
    const [access, blocked, back, team, requests, answers, shifts] =
      await Promise.all([
        accessOf(ctx, employee),
        // One that is saved already has nothing left to keep it.
        employee.separation === undefined
          ? leavingBlocker(ctx, employee, args.lastDay)
          : null,
        // A failed leaving took them; a new day that is still ahead gives them
        // back until then.
        today === undefined || args.lastDay < today
          ? []
          : rolesTaken(ctx, employee._id).then(
              async (taken) => (await planRolesBack(ctx, employee, taken)).back,
            ),
        teamOf(ctx, employee),
        ownWaiting(ctx, employee),
        employee.userId === undefined
          ? []
          : ctx.tenantDb
              .byIndex<Doc<"hrRequestAssignments">>(
                "hrRequestAssignments",
                "by_orgId_approverKey_submittedAt",
                [{ field: "approverKey", value: employee.userId }],
              )
              .take(MOST + 1),
        ctx.tenantDb
          .byIndex<Doc<"hrRosterAssignments">>(
            "hrRosterAssignments",
            "by_orgId_employeeId_businessDate",
            [{ field: "employeeId", value: employee._id }],
            {
              field: "businessDate",
              lower: { value: args.lastDay, inclusive: false },
            },
          )
          .take(2 * MOST),
      ]);
    return {
      ok: true as const,
      /** Why this last day cannot be saved. */
      ...(blocked === null ? {} : { blocked }),
      /** Null without an account in use. */
      access:
        access === null
          ? null
          : {
              ...access,
              ends: access.ends || back.length > 0,
              until: addDays(args.lastDay, leaverAccessDays),
            },
      team,
      requests,
      /** Other people's requests that wait for this person's answer. */
      answers: counted(answers),
      shifts: counted(shifts.filter(({ kind }) => kind === "SHIFT")),
    };
  },
});
