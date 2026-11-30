export const NAVIGATION_PERMISSION = Object.freeze({
  aiUsage: "aiUsage.read",
  aiUsageConfigure: "aiUsage.configure",
  storageLayouts: "masterData.storageLayout.read",
  storageLayoutActivate: "masterData.storageLayout.activate",
  storageLayoutManage: "masterData.storageLayout.manage",
  customers: "masterData.customer.read",
  customerManage: "masterData.customer.manage",
} as const);
export type NavigationPermissionCode =
  (typeof NAVIGATION_PERMISSION)[keyof typeof NAVIGATION_PERMISSION];
export const NAVIGATION_PERMISSION_CODES: readonly NavigationPermissionCode[] =
  Object.freeze(Object.values(NAVIGATION_PERMISSION));

/**
 * HR module permission codes. Organization-scoped grants; each HR handler
 * additionally checks site scope and the reporting relationship.
 */
export const HR_PERMISSION = Object.freeze({
  /** Reach the HR module and the actor's own linked attendance. */
  selfAccess: "hr.self.access",
  /** Review exceptions and corrections of assigned direct reports. */
  teamReview: "hr.team.review",
  /** Maintain employees, schedules, holidays and HR access; review in scope. */
  adminManage: "hr.admin.manage",
  /** Create, close and revise attendance periods. */
  periodClose: "hr.period.close",
  /** Download a closed attendance period version. */
  periodExport: "hr.period.export",
} as const);
export type HrPermissionCode =
  (typeof HR_PERMISSION)[keyof typeof HR_PERMISSION];
export const HR_PERMISSION_CODES: readonly HrPermissionCode[] = Object.freeze(
  Object.values(HR_PERMISSION),
);

/**
 * Purchasing (PR/PO) grants, organization-scoped. Fresh `procurement.*`
 * codes: the retired purchasing and receiving codes are never reused, so a
 * deployment that still holds old grants cannot reactivate them.
 */
export const PROCUREMENT_PERMISSION = Object.freeze({
  /** Raise, edit, submit and read one's own purchase requests. */
  requestOwn: "procurement.request.own",
  /** Read and decide purchase requests routed to the actor. */
  approvalDecide: "procurement.approval.decide",
  /** Maintain suppliers, approval rules, the policy owner and delegations. */
  policyManage: "procurement.policy.manage",
  /**
   * Publish automatic release rules in dry run or off, read their decisions,
   * and pause supplier dispatch. Enabling sends or resuming dispatch also
   * needs the policy owner or `procurement.policy.manage`.
   */
  releaseManage: "procurement.release.manage",
  /** Later slices: buyer sourcing, order release, receipt and finance read. */
  sourcingManage: "procurement.sourcing.manage",
  orderRelease: "procurement.order.release",
  receiptRecord: "procurement.receipt.record",
  financeRead: "procurement.finance.read",
} as const);
/**
 * Any one of these grants opens Purchasing: the sidebar entry, the hub
 * gate and the server's `procurement/requests:access` all read this list.
 */
export const PROCUREMENT_ENTRY_PERMISSION_CODES = Object.freeze([
  PROCUREMENT_PERMISSION.requestOwn,
  PROCUREMENT_PERMISSION.approvalDecide,
  PROCUREMENT_PERMISSION.sourcingManage,
  PROCUREMENT_PERMISSION.orderRelease,
  PROCUREMENT_PERMISSION.receiptRecord,
  PROCUREMENT_PERMISSION.financeRead,
  // Settings only: suppliers, and automatic release.
  PROCUREMENT_PERMISSION.policyManage,
  PROCUREMENT_PERMISSION.releaseManage,
] as const);
export type ProcurementPermissionCode =
  (typeof PROCUREMENT_PERMISSION)[keyof typeof PROCUREMENT_PERMISSION];
export const PROCUREMENT_PERMISSION_CODES: readonly ProcurementPermissionCode[] =
  Object.freeze(Object.values(PROCUREMENT_PERMISSION));
/** The module entitlement every Purchasing function also requires. */
export const PROCUREMENT_ENTITLEMENT = "procurement";
