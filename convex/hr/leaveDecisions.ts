/** The decision on one leave request: attendance, balances and history. */
import { v, type ObjectType } from "convex/values";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { DISCRETIONARY_LEAVE_TYPES } from "../model/hr/policy";
import {
  advanceStep,
  canReadLeave,
  leaveBlocker,
  notifyLeaveApprovers,
} from "./leaveApproval";
import {
  charge,
  cleanReason,
  releaseClaims,
  type LeaveRequest as Request,
} from "./leaveLedger";
import { pendingConflict } from "./leavePlan";
import { deliverNotification } from "./notifications";
import { leaveScope, noReach } from "./reach";
import {
  dayOf,
  ensureDay,
  fail,
  hrCommand,
  orgClock,
  periodLockReader,
  retainReviewer,
  reviewAccess,
  type Employee,
} from "./shared";

export const leaveDecisionArgs = {
  requestId: v.string(),
  leaveRequestId: v.string(),
  expectedVersion: v.number(),
  decision: v.union(
    v.literal("APPROVE"),
    v.literal("RETURN"),
    /** Final, unlike a return the employee may edit. */
    v.literal("REJECT"),
    v.literal("CONFIRM_CANCEL"),
    v.literal("KEEP"),
  ),
  reason: v.optional(v.string()),
};
type DecisionArgs = ObjectType<typeof leaveDecisionArgs>;

export async function reviewReceipt(ctx: TenantFunctionContext, id: string) {
  const row = await ctx.tenantDb.get<Request>("hrLeaveRequests", id);
  const employee = row
    ? await ctx.tenantDb.get<Employee>("hrEmployees", row.employeeId)
    : null;
  if (!row || !employee) return fail("NOT_FOUND");
  const scope = await leaveScope(ctx);
  if (await canReadLeave(ctx, scope, employee, row))
    return { version: row.version, status: row.status };
  return fail(
    (row.steps === undefined
      ? await reviewAccess(ctx, scope, employee)
      : null) ?? "NOT_FOUND",
  );
}

/**
 * What somebody decided stays theirs to hear again. A receipt is found only
 * for the person who saved it, so a stand-in who has ended since, or a lead
 * who lost the role, still learns that their decision went through.
 */
async function decisionReceipt(ctx: TenantFunctionContext, id: string) {
  const row = await ctx.tenantDb.get<Request>("hrLeaveRequests", id);
  return row === null
    ? fail("NOT_FOUND")
    : { version: row.version, status: row.status };
}

export const decideLeaveRequest = async (
  ctx: TenantFunctionContext,
  args: DecisionArgs,
  /** Holds Team review, or stands in for somebody who does. */
  { reviewersOnly = false }: { readonly reviewersOnly?: boolean } = {},
) =>
  hrCommand(ctx, {
    operation: "hr.leave.decide",
    requestId: args.requestId,
    payload: args,
    table: "hrLeaveRequests",
    replay: async (id) => decisionReceipt(ctx, id),
    run: async () => {
      const scope = await leaveScope(ctx);
      if (reviewersOnly && !scope.reviews && scope.standIns.length === 0)
        return noReach();
      const row = await ctx.tenantDb.get<Request>(
        "hrLeaveRequests",
        args.leaveRequestId,
      );
      if (!row) return fail("NOT_FOUND");
      const employee = await ctx.tenantDb.get<Employee>(
        "hrEmployees",
        row.employeeId,
      );
      if (!employee) return fail("NOT_FOUND");
      const blocker = await leaveBlocker(ctx, scope, employee, row);
      if (blocker) return fail(blocker);
      if (row.version !== args.expectedVersion) return fail("LEAVE_STALE");
      const clock = orgClock(ctx);
      if (!clock) return fail("TIMEZONE_UNSUPPORTED");
      const reason = args.reason ? cleanReason(args.reason) : null;
      const declined = args.decision === "RETURN" || args.decision === "REJECT";
      if ((declined || args.decision === "KEEP") && !reason)
        return fail("REASON_REQUIRED");
      if (row.status === "PENDING" && args.decision !== "APPROVE" && !declined)
        return fail("LEAVE_STALE");
      if (
        row.status === "CANCELLATION_REQUESTED" &&
        args.decision !== "CONFIRM_CANCEL" &&
        args.decision !== "KEEP"
      )
        return fail("LEAVE_STALE");
      if (row.status !== "PENDING" && row.status !== "CANCELLATION_REQUESTED")
        return fail("LEAVE_STALE");
      let status: Request["status"];
      const attendanceRevisions = [];
      const conflict =
        row.status === "PENDING"
          ? await pendingConflict(ctx, employee, row, clock.offset)
          : null;
      if (args.decision === "APPROVE" && conflict) return fail(conflict);
      const step =
        row.status === "PENDING"
          ? advanceStep(
              ctx,
              row,
              args.decision === "RETURN"
                ? "RETURNED"
                : args.decision === "REJECT"
                  ? "REJECTED"
                  : "APPROVED",
              clock.now,
              reason,
            )
          : { fields: {}, final: true };
      if (declined) {
        // Statutory notification/evidence types cannot be rejected like discretionary annual leave.
        if (!DISCRETIONARY_LEAVE_TYPES.has(row.type) && !conflict)
          return fail("STATUTORY_LEAVE_EVIDENCE_REVIEW_REQUIRED");
        status = args.decision === "RETURN" ? "RETURNED" : "REJECTED";
        await releaseClaims(ctx, row);
        await charge(ctx, row, "RELEASE", reason!);
      } else if (!step.final) {
        // Only the last approval reaches attendance and the balance.
        status = "PENDING";
      } else if (args.decision === "KEEP") {
        status = "APPROVED";
      } else {
        if (args.decision === "CONFIRM_CANCEL" && row.from <= clock.today)
          return fail("LEAVE_STARTED_HR_ADJUSTMENT_REQUIRED");
        const lockForDate = periodLockReader(
          ctx,
          employee.warehouseId,
          row.dates,
        );
        for (const date of row.dates) {
          const periodLock = await lockForDate(date);
          if (periodLock !== null) return fail(periodLock);
          if (args.decision === "CONFIRM_CANCEL" && row.partial === undefined) {
            const day = await dayOf(ctx, employee._id, date);
            const applied = row.attendanceRevisions?.find(
              (item) => item.date === date,
            );
            if (
              !day ||
              day.revision !== applied?.revision ||
              day.approvedLeaveRequestId !== row._id
            )
              return fail("LEAVE_ATTENDANCE_CONFLICT");
            if ((day.certificationHistory?.length ?? 0) >= 50)
              return fail("CERTIFICATION_HISTORY_LIMIT");
          }
        }
        // All checks complete before any attendance mutation; refusals cannot leave partial writes.
        // Hourly leave leaves the day open for clocking; its claim stands.
        for (const date of row.partial === undefined ? row.dates : []) {
          const day = await ensureDay(ctx, employee, date, clock.offset);
          const revision = day.revision + 1;
          await ctx.tenantDb.patch("hrAttendanceDays", day._id, {
            revision,
            plan: row.daySnapshots.find((snapshot) => snapshot.date === date)!
              .plan,
            approvedLeaveRequestId:
              args.decision === "APPROVE" ? row._id : undefined,
            open: false,
            updatedAt: clock.now,
            certification:
              args.decision === "APPROVE"
                ? {
                    disposition: "LEAVE",
                    revision,
                    reason: `Leave request ${row._id}`,
                    decidedByUserId: ctx.tenant.actor._id,
                    decidedAt: clock.now,
                  }
                : undefined,
            ...(args.decision === "CONFIRM_CANCEL" && day.certification
              ? {
                  certificationHistory: [
                    ...(day.certificationHistory ?? []),
                    {
                      disposition: day.certification.disposition,
                      reason: day.certification.reason,
                      decidedByUserId: day.certification.decidedByUserId,
                      decidedAt: day.certification.decidedAt,
                    },
                  ],
                }
              : {}),
          });
          attendanceRevisions.push({ date, revision });
        }
        status = args.decision === "APPROVE" ? "APPROVED" : "CANCELLED";
        if (status === "CANCELLED") await releaseClaims(ctx, row);
        await charge(
          ctx,
          row,
          args.decision === "APPROVE" ? "CONSUME" : "RESTORE",
          reason ?? args.decision,
        );
      }
      await ctx.tenantDb.patch("hrLeaveRequests", row._id, {
        status,
        ...step.fields,
        version: row.version + 1,
        updatedAt: clock.now,
        ...(attendanceRevisions.length ? { attendanceRevisions } : {}),
        history: [
          ...row.history,
          {
            action: step.final ? status : "STEP_APPROVED",
            at: clock.now,
            actorUserId: ctx.tenant.actor._id,
            ...(reason ? { reason } : {}),
          },
        ],
      });
      await retainReviewer(ctx, employee);
      if (!step.final)
        await notifyLeaveApprovers(ctx, row._id, "STEP_APPROVED");
      await deliverNotification(ctx, {
        employeeId: row.employeeId,
        event: "LEAVE_DECIDED",
        // The page puts it in words.
        title: !step.final
          ? "STEP_APPROVED"
          : args.decision === "KEEP"
            ? "CANCELLATION_REFUSED"
            : status,
        resourceId: row._id,
        eventKey: `leave:${row._id}:${row.version + 1}`,
      });
      return {
        documentId: row._id,
        warehouseId: employee.warehouseId,
        extra: { version: row.version + 1, status },
        changes: [{ field: "status", from: row.status, to: status }],
      };
    },
  });
