/*
 * Older names for registry codes, kept for their many callers. New code
 * names a cell as `CODE.<feature>.<action>` from the feature registry.
 */
import { CODE } from "./featureRegistry";

export const NAVIGATION_PERMISSION = Object.freeze({
  aiUsage: CODE.aiUsage.read,
  aiUsageConfigure: CODE.aiUsage.update,
  storageLayouts: CODE.buildings.read,
  storageLayoutActivate: CODE.buildings.activate,
  /** Edit a building's layout: zones, importers and named layouts. */
  storageLayoutManage: CODE.buildingLayouts.update,
  /** Daily Finished Goods work: packing, pallets, scanning and products. */
  finishedGoodsOperations: CODE.finishedGoodsOperations.update,
  customers: CODE.customers.read,
  customerManage: CODE.customers.update,
} as const);
export type NavigationPermissionCode =
  (typeof NAVIGATION_PERMISSION)[keyof typeof NAVIGATION_PERMISSION];
export const NAVIGATION_PERMISSION_CODES: readonly NavigationPermissionCode[] =
  Object.freeze(Object.values(NAVIGATION_PERMISSION));

/**
 * Customer LINE group grants. Each also requires the customer read grant.
 * Deliberately absent from DEFAULT_ROLES: an organization opts in through
 * `customerLine/provision:grantOrgAdminLineAccess`, so no existing role is
 * broadened by deployment.
 */
export const CUSTOMER_LINE_PERMISSION = Object.freeze({
  read: CODE.customerLine.read,
  manageGroups: CODE.customerLine.update,
  send: CODE.customerLine.sendReply,
  manageConnection: CODE.customerLine.manageConnection,
} as const);

/**
 * HR module permission codes. Organization-scoped grants; each HR handler
 * additionally checks site scope and the reporting relationship.
 */
export const HR_PERMISSION = Object.freeze({
  /** Reach the HR module and the actor's own linked attendance. */
  selfAccess: CODE.hrSelfService.read,
  /** Review exceptions and corrections of assigned direct reports. */
  teamReview: CODE.hrTeamReview.reviewTeam,
  /** Maintain employees, schedules, holidays and HR access; review in scope. */
  adminManage: CODE.hrAdministration.update,
  /** Create, close and revise attendance periods. */
  periodClose: CODE.hrPeriods.closePeriod,
  /** Download a closed attendance period version. */
  periodExport: CODE.hrPeriods.exportPeriod,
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
  requestOwn: CODE.purchaseRequestsOwn.read,
  /** Read and decide purchase requests routed to the actor. */
  approvalDecide: CODE.purchaseApprovals.approve,
  /** Maintain suppliers, approval rules, the policy owner and delegations. */
  policyManage: CODE.purchasingPolicy.update,
  /**
   * Publish automatic release rules in dry run or off, read their decisions,
   * and pause supplier dispatch. Enabling sends or resuming dispatch also
   * needs the policy owner or `procurement.policy.manage`.
   */
  releaseManage: CODE.purchasingReleaseRules.update,
  sourcingManage: CODE.purchaseSourcing.update,
  orderRelease: CODE.purchaseOrderRelease.releaseOrder,
  receiptRecord: CODE.purchaseReceiving.recordReceipt,
  financeRead: CODE.purchaseFinance.read,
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
type ProcurementPermissionCode =
  (typeof PROCUREMENT_PERMISSION)[keyof typeof PROCUREMENT_PERMISSION];
export const PROCUREMENT_PERMISSION_CODES: readonly ProcurementPermissionCode[] =
  Object.freeze(Object.values(PROCUREMENT_PERMISSION));
/** The module entitlement every Purchasing function also requires. */
export const PROCUREMENT_ENTITLEMENT = "procurement";

/** Gates Staff LINE and the Chat column, separately from Customer LINE. */
export const STAFF_LINE_ENTITLEMENT = "staffLine";
