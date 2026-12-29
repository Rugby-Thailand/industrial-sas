/** Resolve an ID-only uncertain write without replaying data or navigation. */
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import { ACCESS_PERMISSION, HR_PERMISSION } from "../lib/permissions";
import { mutationWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { REVIEW_GATE } from "./reach";
import { hrRequestFenceOperation, validHrRequestId } from "./shared";

/** Each write's own gate: any one of these may ask what became of it. */
const OPERATIONS = new Map<string, readonly string[]>([
  ["hr.attendance.clockIn", [HR_PERMISSION.selfAccess]],
  ["hr.attendance.clockOut", [HR_PERMISSION.selfAccess]],
  ["hr.correction.submit", [HR_PERMISSION.selfAccess]],
  ["hr.correction.withdraw", [HR_PERMISSION.selfAccess]],
  ["hr.preferences.save", [HR_PERMISSION.selfAccess]],
  ["hr.employee.save", [HR_PERMISSION.peopleManage]],
  ["hr.employee.bulkUpdate", [HR_PERMISSION.peopleManage]],
  ["hr.employee.profile.save", [HR_PERMISSION.privateManage]],
  ["hr.employee.payment.save", [HR_PERMISSION.privateManage]],
  ["hr.employee.lifecycle", [HR_PERMISSION.peopleManage]],
  ["hr.lifecycleSchedule.cancel", [HR_PERMISSION.peopleManage]],
  ["hr.employeeDocument.save", [HR_PERMISSION.privateManage]],
  ["hr.employeeDocument.remove", [HR_PERMISSION.privateManage]],
  ["hr.warning.issue", [HR_PERMISSION.warningsManage]],
  ["hr.warning.cancel", [HR_PERMISSION.warningsManage]],
  ["hr.warning.acknowledge", [HR_PERMISSION.selfAccess]],
  ["hr.org.company.save", [HR_PERMISSION.rulesManage]],
  ["hr.org.logo.save", [HR_PERMISSION.rulesManage]],
  ["hr.org.branch.save", [HR_PERMISSION.rulesManage]],
  ["hr.org.hrDepartments.save", [HR_PERMISSION.rulesManage]],
  ["hr.org.hrPositions.save", [HR_PERMISSION.rulesManage]],
  ["hr.org.hrPositionLevels.save", [HR_PERMISSION.rulesManage]],
  ["hr.workRules.save", [HR_PERMISSION.rulesManage]],
  ["hr.workRules.void", [HR_PERMISSION.rulesManage]],
  ["hr.approvalFlow.save", [HR_PERMISSION.rulesManage]],
  ["hr.requestSettings.save", [HR_PERMISSION.rulesManage]],
  ["hr.expenseCategory.save", [HR_PERMISSION.rulesManage]],
  ["hr.advanceSettings.save", [HR_PERMISSION.rulesManage]],
  ["hr.peoplePolicy.save", [HR_PERMISSION.rulesManage]],
  ["hr.clockPlace.save", [HR_PERMISSION.rulesManage]],
  ["hr.clockSettings.save", [HR_PERMISSION.rulesManage]],
  ["hr.documentFormat.save", [HR_PERMISSION.rulesManage]],
  ["hr.clockDevice.save", [HR_PERMISSION.rulesManage]],
  ["hr.clockDevice.enroll", [HR_PERMISSION.rulesManage]],
  // Saving a new date needs Create; over an existing date, Update.
  [
    "hr.holiday.save",
    [CODE.companyHolidays.create, CODE.companyHolidays.update],
  ],
  ["hr.holiday.delete", [CODE.companyHolidays.delete]],
  ["hr.holidayYear.save", [CODE.companyHolidays.create]],
  ["hr.shift.save", [HR_PERMISSION.scheduleManage]],
  ["hr.roster.assign", [HR_PERMISSION.scheduleManage]],
  ["hr.shiftPattern.save", [HR_PERMISSION.scheduleManage]],
  ["hr.shiftPattern.apply", [HR_PERMISSION.scheduleManage]],
  ["hr.attendance.recalculate", [HR_PERMISSION.scheduleManage]],
  ["hr.access.set", [ACCESS_PERMISSION.basicRolesAssign]],
  ["hr.correction.decide", REVIEW_GATE],
  ["hr.attendance.dispose", REVIEW_GATE],
  ["hr.teamToday.remind", REVIEW_GATE],
  ["hr.period.create", [HR_PERMISSION.periodClose]],
  ["hr.period.beginClose", [HR_PERMISSION.periodClose]],
  ["hr.period.closeVersion", [HR_PERMISSION.periodClose]],
  ["hr.period.cancelClose", [HR_PERMISSION.periodClose]],
  ["hr.period.discardRevision", [HR_PERMISSION.periodClose]],
  ["hr.period.revise", [HR_PERMISSION.periodClose]],
  ["hr.period.exportVersion", [HR_PERMISSION.periodExport]],
  ["hr.leave.submit", [HR_PERMISSION.selfAccess]],
  ["hr.leave.resubmit", [HR_PERMISSION.selfAccess]],
  ["hr.leave.cancel", [HR_PERMISSION.selfAccess]],
  ["hr.request.submit", [HR_PERMISSION.selfAccess]],
  ["hr.request.resubmit", [HR_PERMISSION.selfAccess]],
  ["hr.request.cancel", [HR_PERMISSION.selfAccess]],
  ["hr.leave.renewEntitlements", [HR_PERMISSION.selfAccess]],
  ["hr.leave.decide", REVIEW_GATE],
  ["hr.leave.adjust", [HR_PERMISSION.requestsManage]],
  ["hr.request.decide", [HR_PERMISSION.selfAccess]],
  ["hr.request.decideCancellation", [HR_PERMISSION.selfAccess]],
  ["hr.request.reassign", [HR_PERMISSION.requestsManage]],
  ["hr.approvalDelegation.create", [HR_PERMISSION.selfAccess]],
  ["hr.approvalDelegation.revoke", [HR_PERMISSION.selfAccess]],
  ["hr.leave.saveRules", [HR_PERMISSION.rulesManage]],
  ["hr.leave.saveUsed", [HR_PERMISSION.rulesManage]],
  ["hr.news.saveSwitch", [HR_PERMISSION.rulesManage]],
  ["hr.leave.confirmCarryover", [HR_PERMISSION.rulesManage]],
  ["hr.leave.reconcileOpening", [HR_PERMISSION.rulesManage]],
  ["hr.payslip.stage", [HR_PERMISSION.payslipsManage]],
  ["hr.payslip.discard", [HR_PERMISSION.payslipsManage]],
  ["hr.payslip.publish", [HR_PERMISSION.payslipsManage]],
  ["hr.salary.save", [CODE.hrPayroll.update]],
  ["hr.salary.remove", [CODE.hrPayroll.update]],
  ["hr.payroll.profile.save", [CODE.hrPayroll.update]],
  ["hr.payroll.settings.save", [CODE.hrPayroll.update]],
  ["hr.payroll.run.create", [CODE.hrPayroll.update]],
  ["hr.payroll.run.update", [CODE.hrPayroll.update]],
  ["hr.payroll.run.calculate", [CODE.hrPayroll.update]],
  ["hr.payroll.run.cancel", [CODE.hrPayroll.update]],
  ["hr.payroll.unpaid.settle", [CODE.hrPayroll.update]],
  ["hr.payroll.run.confirm", [CODE.hrPayroll.approve]],
  ["hr.payroll.run.sendBack", [CODE.hrPayroll.approve]],
  ["hr.payroll.run.reopen", [CODE.hrPayroll.approve]],
  ["hr.payroll.accounts.approve", [CODE.hrPayroll.approve]],
  ["hr.payroll.payment.record", [CODE.hrPayroll.recordPayment]],
  ["hr.payroll.run.advance", [CODE.hrPayroll.update, CODE.hrPayroll.approve]],
  ["hr.policy.saveDraft", [HR_PERMISSION.rulesManage]],
  ["hr.policy.activate", [HR_PERMISSION.rulesManage]],
  ["hr.announcements.saveDraft", [HR_PERMISSION.announcementsManage]],
  ["hr.announcements.publish", [HR_PERMISSION.announcementsManage]],
  ["hr.announcements.archive", [HR_PERMISSION.announcementsManage]],
  ["hr.announcements.setPinned", [HR_PERMISSION.announcementsManage]],
  ["hr.announcements.schedule", [HR_PERMISSION.announcementsManage]],
  ["hr.announcements.cancelSchedule", [HR_PERMISSION.announcementsManage]],
  ["hr.announcements.recordReceipt", [HR_PERMISSION.selfAccess]],
  ["hr.notifications.markOne", [HR_PERMISSION.selfAccess]],
  ["hr.notifications.markAll", [HR_PERMISSION.selfAccess]],
]);

export const reconcileRequest = mutationWithOrg({
  args: { operation: v.string(), requestId: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "idempotencyRecords" },
  handler: async (ctx, args) => {
    const permissions = OPERATIONS.get(args.operation);
    if (permissions === undefined)
      return { resolved: false as const, code: "OPERATION_INVALID" };
    if ((await grantedPermissionsAmong(ctx, permissions)).length === 0)
      return { resolved: false as const, code: "PERMISSION_DENIED" };
    if (!validHrRequestId(args.requestId))
      return { resolved: false as const, code: "REQUEST_IDENTITY_INVALID" };
    const actorUserId = ctx.tenant.actor._id;
    const existing = await ctx.tenantDb
      .byIndex<Doc<"idempotencyRecords">>(
        "idempotencyRecords",
        "by_orgId_operation_requestId",
        [
          { field: "operation", value: args.operation },
          { field: "requestId", value: args.requestId },
        ],
      )
      .unique();
    // This is deliberately status-only. It cannot rebuild another actor's
    // receipt, bypass site/report access, or report a generic write success.
    if (existing !== null && existing.expiresAt > Date.now()) {
      if (
        existing.actorUserId !== actorUserId ||
        existing.status !== "SUCCEEDED"
      )
        return { resolved: false as const, code: "NOT_FOUND" };
      return { resolved: true as const, status: "COMMITTED" as const };
    }
    const operation = hrRequestFenceOperation(args.operation, actorUserId);
    const fence = await ctx.tenantDb
      .byIndex<Doc<"idempotencyRecords">>(
        "idempotencyRecords",
        "by_orgId_operation_requestId",
        [
          { field: "operation", value: operation },
          { field: "requestId", value: args.requestId },
        ],
      )
      .unique();
    if (fence === null) {
      const now = Date.now();
      await ctx.tenantDb.insert("idempotencyRecords", {
        operation,
        requestId: args.requestId,
        actorUserId,
        status: "FAILED",
        requestHash: "HR_REQUEST_RETIRED",
        firstSeenAt: now,
        completedAt: now,
        // A late command must never outlive its cancellation fence.
        expiresAt: Number.MAX_SAFE_INTEGER,
      });
    }
    // Both this mutation and hrCommand read the command/fence indexes in one
    // transaction. Convex OCC serializes either commit-before-fence (above)
    // or fence-before-command; the latter can never apply the old command.
    // FENCED guarantees no future execution, not that no earlier execution
    // occurred: an expired receipt may already have been removed by retention.
    return { resolved: true as const, status: "FENCED" as const };
  },
});
