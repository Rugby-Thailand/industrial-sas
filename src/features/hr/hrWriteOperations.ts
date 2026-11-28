/**
 * Intent prefix → the exact registered operation its command writes, so an
 * uncertain write reconciles against the same idempotency record. Every
 * operation must also be in `convex/hr/recovery.ts`; a test enforces both.
 */
export const HR_WRITE_OPERATIONS: readonly (readonly [string, string])[] = [
  ["shortcut-preferences", "hr.preferences.save"],
  ["employee:", "hr.employee.save"],
  ["employee-profile:", "hr.employee.profile.save"],
  ["employee-payment:", "hr.employee.payment.save"],
  ["employee-lifecycle:", "hr.employee.lifecycle"],
  ["holiday:delete:", "hr.holiday.delete"],
  ["holiday:", "hr.holiday.save"],
  ["shift:", "hr.shift.save"],
  ["roster:", "hr.roster.assign"],
  ["access:", "hr.access.set"],
  ["decision:", "hr.correction.decide"],
  ["dispose:", "hr.attendance.dispose"],
  ["correction:", "hr.correction.submit"],
  ["period:create:", "hr.period.create"],
  ["period:close:", "hr.period.beginClose"],
  ["period:publish:", "hr.period.closeVersion"],
  ["period:cancel:", "hr.period.cancelClose"],
  ["period:revise:", "hr.period.revise"],
  ["period:export:", "hr.period.exportVersion"],
  ["policy-draft:", "hr.policy.saveDraft"],
  ["policy-activate:", "hr.policy.activate"],
  ["opening:", "hr.leave.reconcileOpening"],
  ["leave-resubmit:", "hr.leave.resubmit"],
  ["leave-submit:", "hr.leave.submit"],
  ["leave-cancel:", "hr.leave.cancel"],
  ["leave-renewal:", "hr.leave.renewEntitlements"],
  ["leave-review:", "hr.leave.decide"],
  ["leave-adjust:", "hr.leave.adjust"],
  ["announcement-cancel-schedule:", "hr.announcements.cancelSchedule"],
  ["announcement-receipt:", "hr.announcements.recordReceipt"],
  ["notifications-mark-all", "hr.notifications.markAll"],
  ["notification-read:", "hr.notifications.markOne"],
  ["review-notice-read:", "hr.reviewNotices.markOne"],
  ["payslip-import-stage", "hr.payslip.stage"],
  ["payslip-publish:", "hr.payslip.publish"],
  ["org-company", "hr.org.company.save"],
  ["org-logo", "hr.org.logo.save"],
  ["org-branch:", "hr.org.branch.save"],
  ["org-department:", "hr.org.hrDepartments.save"],
  ["org-position:", "hr.org.hrPositions.save"],
  ["org-level:", "hr.org.hrPositionLevels.save"],
];

/** The exact registered operation whose legacy/opaque command needs recovery. */
export function operationFor(intent: string): string | undefined {
  return HR_WRITE_OPERATIONS.find(([prefix]) => intent.startsWith(prefix))?.[1];
}
