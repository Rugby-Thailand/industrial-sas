/**
 * Leave for approvers who are not HR reviewers, and the files on a leave
 * request. A configured step may name anyone, so these need only HR self
 * access; the step itself decides who may act.
 */
import { v } from "convex/values";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  attachmentRefusal,
  attachmentViews,
  claimAttachments,
  MAX_RECORD_ATTACHMENTS,
  signAttachment,
} from "./attachments";
import { canReadLeave, leaveBlocker } from "./leaveApproval";
import { decideLeaveRequest, leaveDecisionArgs } from "./leaveDecisions";
import type { LeaveRequest } from "./leaveLedger";
import { leaveScope } from "./reach";
import {
  fail,
  hrCommand,
  linkedEmployee,
  orgClock,
  type Employee,
} from "./shared";

const SELF = HR_PERMISSION.selfAccess;

const requestOf = (ctx: TenantFunctionContext, id: string) =>
  ctx.tenantDb.get<LeaveRequest>("hrLeaveRequests", id);
const employeeOf = (ctx: TenantFunctionContext, id: string) =>
  ctx.tenantDb.get<Employee>("hrEmployees", id);

/** Leave waiting for the actor's step, oldest first. */
export const queue = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: SELF,
  target: { table: "hrLeaveRequests" },
  handler: async (ctx) => {
    const scope = await leaveScope(ctx);
    const items = [];
    let complete = true;
    for (const status of ["PENDING", "CANCELLATION_REQUESTED"] as const) {
      const rows = await ctx.tenantDb
        .byIndex<LeaveRequest>(
          "hrLeaveRequests",
          "by_orgId_status_submittedAt",
          [{ field: "status", value: status }],
        )
        .take(100);
      if (rows.length === 100) complete = false;
      for (const row of rows) {
        if (row.steps === undefined) continue;
        const employee = await employeeOf(ctx, row.employeeId);
        if (
          employee !== null &&
          (await leaveBlocker(ctx, scope, employee, row)) === null
        )
          items.push({
            id: row._id,
            type: row.type,
            from: row.from,
            to: row.to,
            days: row.days,
            partial: row.partial,
            reason: row.reason,
            status: row.status,
            version: row.version,
            currentStep: row.currentStep ?? 0,
            stepCount: row.steps.length,
            submittedAt: row.submittedAt,
            employeeName: employee.displayName,
            employeeCode: employee.code,
            attachments: await attachmentViews(ctx, row.attachmentIds ?? []),
          });
      }
    }
    return { items, complete };
  },
});

export const decide = mutationWithOrg({
  args: leaveDecisionArgs,
  returns: v.any(),
  permissionCode: SELF,
  target: { table: "hrLeaveRequests" },
  handler: async (ctx, args) => {
    const row = await requestOf(ctx, args.leaveRequestId);
    // Single-decision leave keeps its own review permission.
    return row?.steps === undefined
      ? fail("NOT_FOUND", "leaveRequestId")
      : await decideLeaveRequest(ctx, args);
  },
});

/** The employee adds files, such as a certificate promised at submission. */
export const addAttachments = mutationWithOrg({
  args: {
    requestId: v.string(),
    leaveRequestId: v.id("hrLeaveRequests"),
    attachmentIds: v.array(v.id("hrAttachments")),
  },
  returns: v.any(),
  permissionCode: SELF,
  target: { table: "hrLeaveRequests", id: (args) => args.leaveRequestId },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.leave.addAttachments",
      requestId: args.requestId,
      payload: args,
      table: "hrLeaveRequests",
      run: async () => {
        const own = await linkedEmployee(ctx);
        const row = await requestOf(ctx, args.leaveRequestId);
        if (own === null || row?.employeeId !== own._id)
          return fail("NOT_FOUND", "leaveRequestId");
        if (row.status !== "PENDING" && row.status !== "APPROVED")
          return fail("LEAVE_STALE");
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        const files = [...(row.attachmentIds ?? []), ...args.attachmentIds];
        if (
          args.attachmentIds.length === 0 ||
          files.length > MAX_RECORD_ATTACHMENTS
        )
          return fail("ATTACHMENT_INVALID", "attachmentIds");
        const refused = await attachmentRefusal(ctx, files, "REQUEST", row._id);
        if (refused) return refused;
        await claimAttachments(ctx, args.attachmentIds, row._id);
        await ctx.tenantDb.patch("hrLeaveRequests", row._id, {
          attachmentIds: files,
          ...(row.certificate === undefined
            ? {}
            : { certificate: "PROVIDED" as const }),
          version: row.version + 1,
          updatedAt: clock.now,
          history: [
            ...row.history,
            {
              action: "ATTACHMENTS_ADDED",
              at: clock.now,
              actorUserId: ctx.tenant.actor._id,
            },
          ],
        });
        return {
          documentId: row._id,
          warehouseId: row.warehouseId,
          extra: { version: row.version + 1 },
        };
      },
    }),
});

export const openAttachment = mutationWithOrg({
  args: {
    leaveRequestId: v.id("hrLeaveRequests"),
    attachmentId: v.id("hrAttachments"),
  },
  returns: v.any(),
  permissionCode: SELF,
  target: { table: "hrAttachments" },
  handler: async (ctx, args) => {
    const row = await requestOf(ctx, args.leaveRequestId);
    const employee =
      row === null ? null : await employeeOf(ctx, row.employeeId);
    if (row === null || employee === null)
      return fail("NOT_FOUND", "leaveRequestId");
    const own = await linkedEmployee(ctx);
    if (
      own?._id !== employee._id &&
      !(await canReadLeave(ctx, await leaveScope(ctx), employee, row))
    )
      return fail("NOT_FOUND", "leaveRequestId");
    return await signAttachment(
      ctx,
      args.attachmentId,
      row._id,
      row.attachmentIds ?? [],
    );
  },
});
