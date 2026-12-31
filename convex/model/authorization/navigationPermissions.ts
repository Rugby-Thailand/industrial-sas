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
  /** Apply a building's layout from code. */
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
 * Quotation grants, one for each step. Absent from every role that existed
 * before them, Organization administrator included.
 */
export const SALES_PERMISSION = Object.freeze({
  contact: CODE.quotations.contactCustomer,
  cost: CODE.quotations.workOutCost,
  price: CODE.quotations.setPrice,
  approve: CODE.quotations.approvePrice,
} as const);
export const SALES_PERMISSION_CODES: readonly string[] = Object.freeze(
  Object.values(SALES_PERMISSION),
);
/**
 * The grants of the customer's orders. The Planner has no part in quotations:
 * their code opens no function that knows a price.
 */
export const ORDER_PERMISSION = Object.freeze({
  contact: CODE.quotations.contactCustomer,
  price: CODE.quotations.setPrice,
  approve: CODE.quotations.approvePrice,
  plan: CODE.quotations.planDeliveries,
} as const);
export const ORDER_PERMISSION_CODES: readonly string[] = Object.freeze(
  Object.values(ORDER_PERMISSION),
);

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
 *
 * Everything here goes to the HR administrator and the organization
 * administrator (`HR_ADMIN_PERMISSION_CODES`), so never add a payroll code.
 */
export const HR_PERMISSION = Object.freeze({
  /** Reach the HR module and the actor's own linked attendance. */
  selfAccess: CODE.hrSelfService.read,
  /** Review exceptions and corrections of assigned direct reports. */
  teamReview: CODE.hrTeamReview.reviewTeam,
  /** Read the employee list, work details and organization structure. */
  peopleRead: CODE.hrPeople.read,
  /** Add, change, import and plan changes to employees. */
  peopleManage: CODE.hrPeople.update,
  /** Read private details, documents and payment details. */
  privateRead: CODE.hrPrivate.read,
  privateManage: CODE.hrPrivate.update,
  /** Everyone's time and requests; decides the HR step. */
  requestsManage: CODE.hrRequests.update,
  /** Shifts, rosters, patterns and recalculation. */
  scheduleManage: CODE.hrSchedule.update,
  warningsManage: CODE.hrWarnings.update,
  announcementsManage: CODE.hrAnnouncements.update,
  /** Uploaded payslips, which show pay, and salary advances. */
  payslipsManage: CODE.hrPayslipFiles.update,
  /** Policies, work rules, approval flows and company settings. */
  rulesManage: CODE.hrRules.update,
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

/** Reading and changing roles, and giving the two basic HR roles. */
export const ACCESS_PERMISSION = Object.freeze({
  rolesRead: CODE.accessAdministration.read,
  rolesManage: CODE.accessAdministration.update,
  /** Give Staff and Team lead from HR settings; no other role. */
  basicRolesAssign: CODE.hrBasicRoles.update,
} as const);

/**
 * What HR administration used to be, before it became the ten HR codes from
 * `peopleRead` to `rulesManage`. No function asks for it and no role grid
 * lists it. Screens still ask for it until they name the new codes, so
 * whoever holds all ten is told they hold it (`withRetiredHrAdmin`).
 */
export const RETIRED_HR_ADMIN = "hr.admin.manage";

/** The ten codes HR administration became, without the basic roles code. */
export const HR_AREA_CODES: readonly HrPermissionCode[] = Object.freeze([
  HR_PERMISSION.peopleRead,
  HR_PERMISSION.peopleManage,
  HR_PERMISSION.privateRead,
  HR_PERMISSION.privateManage,
  HR_PERMISSION.requestsManage,
  HR_PERMISSION.scheduleManage,
  HR_PERMISSION.warningsManage,
  HR_PERMISSION.announcementsManage,
  HR_PERMISSION.payslipsManage,
  HR_PERMISSION.rulesManage,
]);

/**
 * The held codes as open tabs and unchanged screens know them. Computed from
 * what the member holds, never from a stored row, so somebody with only some
 * of the areas is not shown the screens of all of them.
 */
export const withRetiredHrAdmin = (held: readonly string[]): string[] =>
  HR_AREA_CODES.every((code) => held.includes(code))
    ? [...held, RETIRED_HR_ADMIN]
    : [...held];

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

/**
 * Gates paying from here: the bank file and recording a payment. Off until
 * the organization has compared this payroll with the one it pays from now.
 */
export const PAYROLL_PAYMENTS_ENTITLEMENT = "hr.payrollPayments";
