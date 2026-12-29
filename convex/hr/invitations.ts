/**
 * Inviting employees to the app. The browser asks our own server
 * (`src/lib/invitations`), which holds the Clerk key: it opens a row here,
 * lets Clerk mail the invitation and settles the row with what Clerk said.
 * Whoever joins is linked by `invitationJoin.joined`.
 */
import { v } from "convex/values";
import { ACCESS_PERMISSION, HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { toLocal } from "../model/hr/calendar";
import {
  INVITATION_DAYS,
  invitationEmail,
  isOpen,
  MOST_INVITED,
  type InvitationState,
} from "../model/hr/invitation";
import { scopedEmployee } from "./employeeProfile";
import { hasLeft } from "./plannedChanges";
import {
  inUse,
  joinPerson,
  stillEmployed,
  type Invitation,
} from "./invitationJoin";
import { hrRoles } from "./basicRoles";
import {
  fail,
  holds,
  hrCommand,
  orgClock,
  type Employee,
  type Refusal,
} from "./shared";

const TABLE = { table: "hrInvitations" } as const;
const DAY_MS = 86_400_000;

/** Inviting gives an account and a role, so it takes both rights. */
const mayInvite = (ctx: TenantFunctionContext) =>
  holds(ctx, ACCESS_PERMISSION.basicRolesAssign);

const latestOf = async (ctx: TenantFunctionContext, employeeId: string) =>
  (
    await ctx.tenantDb
      .byIndex<Invitation>("hrInvitations", "by_orgId_employeeId", [
        { field: "employeeId", value: employeeId },
      ])
      .take(1, "desc")
  )[0];

/** Whether somebody without an account has an invitation out now. */
export async function invitedNow(
  ctx: TenantFunctionContext,
  employee: Employee,
): Promise<boolean> {
  const row = await latestOf(ctx, employee._id);
  return row !== undefined && isOpen(row, Date.now());
}

/** The invitation, for somebody who may invite that person. */
async function mine(ctx: TenantFunctionContext, id: string) {
  const row = await ctx.tenantDb.get<Invitation>("hrInvitations", id);
  if (row === null || !(await mayInvite(ctx))) return null;
  const employee = await scopedEmployee(ctx, row.employeeId);
  return employee === null ? null : { row, employee };
}

async function stateOf(
  ctx: TenantFunctionContext,
  employee: Employee,
  row: Invitation | undefined,
  today: string,
): Promise<InvitationState> {
  if (await inUse(ctx, employee.userId)) return "ACCOUNT";
  if (
    employee.status !== "ACTIVE" ||
    (await hasLeft(ctx, employee, today)) ||
    !stillEmployed(employee, today)
  )
    return "LEFT";
  if (row === undefined) return "NONE";
  switch (row.status) {
    case "SENDING":
    case "SENT":
      return isOpen(row, Date.now()) ? row.status : "EXPIRED";
    case "FAILED":
      return row.status;
    case "UNLINKED":
      // Without that account there is nobody to link: invite them again.
      return (await inUse(ctx, row.joinedUserId)) ? "UNLINKED" : "NONE";
    default:
      return "NONE";
  }
}

/** How these people stand with the app: for their page and for ticked ones. */
export const people = queryWithOrg({
  args: { employeeIds: v.array(v.string()) },
  returns: v.any(),
  permissionCode: HR_PERMISSION.peopleManage,
  target: TABLE,
  handler: async (ctx, args) => {
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    if (args.employeeIds.length > MOST_INVITED)
      return { ok: false as const, code: "LIMIT_EXCEEDED" };
    if (!(await mayInvite(ctx)))
      return { ok: false as const, code: "NOT_FOUND" };
    const items = [];
    for (const id of new Set(args.employeeIds)) {
      const employee = await scopedEmployee(ctx, id);
      if (employee === null) continue;
      const row = await latestOf(ctx, employee._id);
      const state = await stateOf(ctx, employee, row, clock.today);
      const shown =
        row !== undefined && !["ACCOUNT", "LEFT", "NONE"].includes(state)
          ? {
              invitationId: row._id,
              email: row.email,
              until: toLocal(row.expiresAt, clock.offset).date,
              problem: row.problem,
            }
          : {};
      items.push({
        id: employee._id,
        code: employee.code,
        displayName: employee.displayName,
        state,
        ...shown,
      });
    }
    return { ok: true as const, items };
  },
});

/** Open a row before Clerk is asked, so whoever joins always finds it. */
export const begin = mutationWithOrg({
  args: { requestId: v.string(), employeeId: v.string(), email: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.peopleManage,
  target: TABLE,
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.invitation.begin",
      requestId: args.requestId,
      payload: args,
      table: TABLE.table,
      replay: async (id) => {
        const found = await mine(ctx, id);
        return found?.row.email === undefined
          ? null
          : clerkFacts(ctx, found.row);
      },
      run: async () => {
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        if (!(await mayInvite(ctx))) return fail("INVITE_NOT_ALLOWED");
        const employee = await scopedEmployee(ctx, args.employeeId);
        if (employee === null) return fail("NOT_FOUND", "employeeId");
        const email = invitationEmail(args.email);
        if (email === null) return fail("INVITE_EMAIL_INVALID", "email");
        if (await inUse(ctx, employee.userId))
          return fail("INVITE_HAS_ACCOUNT");
        const before = await latestOf(ctx, employee._id);
        if ((await stateOf(ctx, employee, before, clock.today)) === "LEFT")
          return fail("INVITE_PERSON_LEFT");
        const now = Date.now();
        if (before !== undefined && isOpen(before, now))
          return fail("INVITE_OPEN");
        const sameEmail = await ctx.tenantDb
          .byIndex<Invitation>("hrInvitations", "by_orgId_email", [
            { field: "email", value: email },
          ])
          .take(MOST_INVITED, "desc");
        if (
          sameEmail.some(
            (row) => row.employeeId !== employee._id && isOpen(row, now),
          )
        )
          return fail("INVITE_EMAIL_USED", "email");
        if ((await hrRoles(ctx)).get("HR_EMPLOYEE")?.status !== "ACTIVE")
          return fail("HR_ROLES_NOT_PROVISIONED");
        // An older one is over: it links nobody and its address may go.
        if (before?.email !== undefined)
          await ctx.tenantDb.patch("hrInvitations", before._id, {
            email: undefined,
            ...(before.status === "FAILED" ? {} : { status: "TAKEN_BACK" }),
            version: before.version + 1,
            updatedAt: now,
          });
        const row = {
          employeeId: employee._id,
          warehouseId: employee.warehouseId,
          status: "SENDING" as const,
          email,
          expiresAt: now + INVITATION_DAYS * DAY_MS,
          version: 1,
          createdAt: now,
          createdByUserId: ctx.tenant.actor._id,
          updatedAt: now,
        };
        const id = await ctx.tenantDb.insert("hrInvitations", row);
        return {
          documentId: id,
          warehouseId: employee.warehouseId,
          extra: clerkFacts(ctx, row),
          // The address stays out of the history.
          changes: [{ field: "employeeId", to: employee._id }],
        };
      },
    }),
});

const clerkFacts = (
  ctx: TenantFunctionContext,
  row: Pick<Invitation, "email" | "status">,
) => ({
  clerkOrganizationId: ctx.tenant.organization.clerkOrganizationId,
  email: row.email!,
  status: row.status as string,
});

/** What the server needs to take one back at Clerk. */
export const open = queryWithOrg({
  args: { invitationId: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.peopleManage,
  target: TABLE,
  handler: async (ctx, args) => {
    const found = await mine(ctx, args.invitationId);
    if (found === null) return { ok: false as const, code: "NOT_FOUND" };
    const { row } = found;
    return {
      ok: true as const,
      status: row.status,
      clerkInvitationId: row.clerkInvitationId,
      clerkOrganizationId: ctx.tenant.organization.clerkOrganizationId,
    };
  },
});

/** Why Clerk would not send it; anything else is not ours to store. */
const REFUSED = [
  "INVITE_ALREADY_MEMBER",
  "INVITE_EMAIL_INVALID",
  "INVITE_EMAIL_USED",
  "INVITE_LIMIT",
  "INVITE_TOO_MANY",
  "INVITE_REFUSED",
] as const;

/** What Clerk said. Whoever joined in the meantime stays joined. */
export const settle = mutationWithOrg({
  args: {
    requestId: v.string(),
    invitationId: v.string(),
    outcome: v.union(
      v.object({
        kind: v.literal("SENT"),
        clerkInvitationId: v.string(),
        expiresAt: v.number(),
      }),
      v.object({
        kind: v.literal("FAILED"),
        problem: v.union(...REFUSED.map((code) => v.literal(code))),
      }),
      v.object({ kind: v.literal("TAKEN_BACK") }),
    ),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.peopleManage,
  target: TABLE,
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.invitation.settle",
      requestId: args.requestId,
      payload: args,
      table: TABLE.table,
      run: async () => {
        const found = await mine(ctx, args.invitationId);
        if (found === null) return fail("NOT_FOUND");
        const { row } = found;
        const { outcome } = args;
        if (row.status === "JOINED" || row.status === "UNLINKED")
          return outcome.kind === "TAKEN_BACK"
            ? fail("INVITE_JOINED")
            : { documentId: row._id, changes: [] };
        if (row.status === "TAKEN_BACK" || row.status === "FAILED")
          return outcome.kind === "SENT"
            ? fail("INVITE_STALE")
            : { documentId: row._id, changes: [] };
        if (outcome.kind === "FAILED" && row.status === "SENT")
          return fail("INVITE_STALE");
        await ctx.tenantDb.patch("hrInvitations", row._id, {
          status: outcome.kind,
          ...(outcome.kind === "SENT"
            ? {
                clerkInvitationId: outcome.clerkInvitationId,
                expiresAt: outcome.expiresAt,
              }
            : {}),
          ...(outcome.kind === "FAILED" ? { problem: outcome.problem } : {}),
          ...(outcome.kind === "TAKEN_BACK" ? { email: undefined } : {}),
          version: row.version + 1,
          updatedAt: Date.now(),
        });
        return {
          documentId: row._id,
          warehouseId: row.warehouseId,
          changes: [{ field: "status", from: row.status, to: outcome.kind }],
        };
      },
    }),
});

/** Link somebody who came in and could not be linked then, once it is solved. */
export const link = mutationWithOrg({
  args: { requestId: v.string(), invitationId: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.peopleManage,
  target: TABLE,
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.invitation.link",
      requestId: args.requestId,
      payload: args,
      table: TABLE.table,
      run: async (): Promise<
        Refusal | Awaited<ReturnType<typeof joinPerson>>
      > => {
        const found = await mine(ctx, args.invitationId);
        if (found === null) return fail("NOT_FOUND");
        const { row } = found;
        if (row.status !== "UNLINKED" || row.joinedUserId === undefined)
          return fail("INVITE_STALE");
        return await joinPerson(ctx, row, row.joinedUserId);
      },
    }),
});
