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
 * Customer LINE group grants. Each also requires the customer read grant.
 * Deliberately absent from DEFAULT_ROLES: an organization opts in through
 * `customerLine/provision:grantOrgAdminLineAccess`, so no existing role is
 * broadened by deployment.
 */
export const CUSTOMER_LINE_PERMISSION = Object.freeze({
  read: "customerLine.groups.read",
  manageGroups: "customerLine.groups.manage",
  send: "customerLine.reply.send",
  manageConnection: "customerLine.connection.manage",
} as const);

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

/*
 * Granular grid codes (flexible roles, E1.1 and E1.2). Each offered action on
 * Customers, Buildings, Scanned records, Company holidays, Purchase requests
 * (own) and Access administration checks its own code. None is in
 * DEFAULT_ROLES or module provisioning yet: the backfill adds them to roles
 * whose current codes already allow the same actions, so no existing role
 * is broadened by deployment.
 */
export const CUSTOMER_RECORD_PERMISSION = Object.freeze({
  create: "masterData.customer.create",
  /** Archive and Restore (Q2). */
  archive: "masterData.customer.archive",
} as const);
export const BUILDING_PERMISSION = Object.freeze({
  create: "masterData.storageLayout.create",
  /** Buildings edits only; never finished-goods or layout operations (Q9). */
  update: "masterData.storageLayout.update",
  /** Archive only: Reactivate and Return to Draft stay on Activate (Q2). */
  archive: "masterData.storageLayout.archive",
} as const);
export const SCAN_RECORDS_PERMISSION = Object.freeze({
  read: "finishedGoods.scanRecords.read",
  create: "finishedGoods.scanRecords.create",
  update: "finishedGoods.scanRecords.update",
  delete: "finishedGoods.scanRecords.delete",
} as const);
export const HOLIDAY_PERMISSION = Object.freeze({
  read: "hr.holidays.read",
  create: "hr.holidays.create",
  /** Saving over an existing date renames it, so it needs Update (E3.3). */
  update: "hr.holidays.update",
  delete: "hr.holidays.delete",
} as const);
/** Own purchase requests; reading them stays on `procurement.request.own` (Q5). */
export const PROCUREMENT_REQUEST_PERMISSION = Object.freeze({
  /** Create and submit. */
  create: "procurement.request.create",
  /** Edit one's own draft. */
  update: "procurement.request.update",
} as const);
/** The organization-scoped Access page (Q1), decoupled from `aiUsage.read`. */
export const ACCESS_PERMISSION = Object.freeze({
  rolesRead: "access.roles.read",
  rolesManage: "access.roles.manage",
} as const);

/** Warehouse-scoped granular codes; every other granular code is ORG. */
export const WAREHOUSE_GRANULAR_PERMISSION_CODES: readonly string[] =
  Object.freeze([
    ...Object.values(BUILDING_PERMISSION),
    ...Object.values(SCAN_RECORDS_PERMISSION),
  ]);
export const GRANULAR_PERMISSION_CODES: readonly string[] = Object.freeze([
  ...Object.values(CUSTOMER_RECORD_PERMISSION),
  ...Object.values(BUILDING_PERMISSION),
  ...Object.values(SCAN_RECORDS_PERMISSION),
  ...Object.values(HOLIDAY_PERMISSION),
  ...Object.values(PROCUREMENT_REQUEST_PERMISSION),
  ...Object.values(ACCESS_PERMISSION),
]);
