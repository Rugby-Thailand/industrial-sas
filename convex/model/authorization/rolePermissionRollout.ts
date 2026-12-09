/**
 * Rules for moving organizations from today's bundled codes to the grid's
 * own codes: which codes need a second administrator (Q4), what the backfill
 * adds (E7.1), and which (feature, action) gates the shadow comparison checks
 * (E7.2). Pure: no Convex runtime, no database, no clock.
 */
import { rolloutSwitchKeyFor } from "./featureRegistry";
import {
  ACCESS_PERMISSION,
  BUILDING_PERMISSION,
  CUSTOMER_RECORD_PERMISSION,
  HOLIDAY_PERMISSION,
  HR_PERMISSION,
  NAVIGATION_PERMISSION,
  PROCUREMENT_ENTITLEMENT,
  PROCUREMENT_PERMISSION,
  PROCUREMENT_REQUEST_PERMISSION,
  SCAN_RECORDS_PERMISSION,
} from "./navigationPermissions";

/** Pending changes wait this long for a second administrator (Q4). */
export const ROLE_CHANGE_APPROVAL_TTL_MS = 48 * 60 * 60 * 1000;

/** Permanent Delete and Access administration need a second admin (Q4). */
export const SENSITIVE_PERMISSION_CODES: readonly string[] = Object.freeze([
  SCAN_RECORDS_PERMISSION.delete,
  HOLIDAY_PERMISSION.delete,
  ACCESS_PERMISSION.rolesManage,
]);

export function sensitiveCodesAmong(
  codes: Iterable<string>,
): readonly string[] {
  return [...new Set(codes)].filter((code) =>
    SENSITIVE_PERMISSION_CODES.includes(code),
  );
}

/** What a role holding `from` also gets from the backfill (E7.1). */
export const BACKFILL_RULES: readonly {
  readonly from: string;
  readonly adds: readonly string[];
}[] = Object.freeze([
  {
    from: NAVIGATION_PERMISSION.customerManage,
    adds: [
      CUSTOMER_RECORD_PERMISSION.create,
      CUSTOMER_RECORD_PERMISSION.archive,
    ],
  },
  {
    from: NAVIGATION_PERMISSION.storageLayouts,
    adds: [SCAN_RECORDS_PERMISSION.read],
  },
  {
    // `storageLayout.manage` stays for the bundled operations row (Q9).
    from: NAVIGATION_PERMISSION.storageLayoutManage,
    adds: [
      BUILDING_PERMISSION.create,
      BUILDING_PERMISSION.update,
      SCAN_RECORDS_PERMISSION.create,
      SCAN_RECORDS_PERMISSION.update,
      SCAN_RECORDS_PERMISSION.delete,
    ],
  },
  {
    // `storageLayout.activate` stays for Activate and Return to Draft (Q2).
    from: NAVIGATION_PERMISSION.storageLayoutActivate,
    adds: [BUILDING_PERMISSION.archive],
  },
  {
    from: HR_PERMISSION.adminManage,
    adds: [
      HOLIDAY_PERMISSION.read,
      HOLIDAY_PERMISSION.create,
      HOLIDAY_PERMISSION.update,
      HOLIDAY_PERMISSION.delete,
    ],
  },
  {
    from: PROCUREMENT_PERMISSION.requestOwn,
    adds: [
      PROCUREMENT_REQUEST_PERMISSION.create,
      PROCUREMENT_REQUEST_PERMISSION.update,
    ],
  },
]);

/** The seeded Org admin also gets the Access page (Q1). */
export const ORG_ADMIN_BACKFILL: readonly string[] = Object.freeze([
  ACCESS_PERMISSION.rolesRead,
  ACCESS_PERMISSION.rolesManage,
]);
export const ORG_ADMIN_ROLE_KEY = "ORG_ADMIN";

const PROCUREMENT_CODES: ReadonlySet<string> = new Set([
  ...Object.values(PROCUREMENT_PERMISSION),
  ...Object.values(PROCUREMENT_REQUEST_PERMISSION),
]);

/**
 * The codes the backfill adds to one role, sorted. It adds and never
 * removes, and adds no Purchasing code to an organization without the
 * Purchasing module. A role already holding every addition gets none, so
 * a second run writes nothing.
 */
export function backfillAdditions(input: {
  readonly held: Iterable<string>;
  readonly seededOrgAdmin: boolean;
  readonly procurementEnabled: boolean;
}): readonly string[] {
  const held = new Set(input.held);
  const adds = new Set<string>();
  for (const rule of BACKFILL_RULES)
    if (held.has(rule.from)) rule.adds.forEach((code) => adds.add(code));
  if (input.seededOrgAdmin)
    ORG_ADMIN_BACKFILL.forEach((code) => adds.add(code));
  return [...adds]
    .filter(
      (code) =>
        !held.has(code) &&
        (input.procurementEnabled || !PROCUREMENT_CODES.has(code)),
    )
    .sort();
}

/** One handler gate whose decision moves from a bundled code to its cell. */
export interface SplitGate {
  readonly featureKey: string;
  readonly action: string;
  readonly legacyCode: string;
  readonly granularCode: string;
  readonly featureSwitchKey?: string;
  readonly entitlementKey?: string;
}

const split = (
  featureKey: string,
  action: string,
  legacyCode: string,
  granularCode: string,
  entitlementKey?: string,
): SplitGate => {
  const featureSwitchKey = rolloutSwitchKeyFor(granularCode);
  return Object.freeze({
    featureKey,
    action,
    legacyCode,
    granularCode,
    ...(featureSwitchKey === undefined ? {} : { featureSwitchKey }),
    ...(entitlementKey === undefined ? {} : { entitlementKey }),
  });
};

const CUSTOMER_MANAGE = NAVIGATION_PERMISSION.customerManage;
const LAYOUT_READ = NAVIGATION_PERMISSION.storageLayouts;
const LAYOUT_MANAGE = NAVIGATION_PERMISSION.storageLayoutManage;
const LAYOUT_ACTIVATE = NAVIGATION_PERMISSION.storageLayoutActivate;
const HR_ADMIN = HR_PERMISSION.adminManage;
const OWN_REQUESTS = PROCUREMENT_PERMISSION.requestOwn;

/** Every gate on the five bundled pages that changes code (E1.2). */
export const SPLIT_GATES: readonly SplitGate[] = Object.freeze([
  split(
    "customers",
    "create",
    CUSTOMER_MANAGE,
    CUSTOMER_RECORD_PERMISSION.create,
  ),
  split("customers", "update", CUSTOMER_MANAGE, CUSTOMER_MANAGE),
  split(
    "customers",
    "archive",
    CUSTOMER_MANAGE,
    CUSTOMER_RECORD_PERMISSION.archive,
  ),
  split("buildings", "create", LAYOUT_MANAGE, BUILDING_PERMISSION.create),
  split("buildings", "update", LAYOUT_MANAGE, BUILDING_PERMISSION.update),
  split("buildings", "archive", LAYOUT_ACTIVATE, BUILDING_PERMISSION.archive),
  split("scanRecords", "read", LAYOUT_READ, SCAN_RECORDS_PERMISSION.read),
  split("scanRecords", "create", LAYOUT_MANAGE, SCAN_RECORDS_PERMISSION.create),
  split("scanRecords", "update", LAYOUT_MANAGE, SCAN_RECORDS_PERMISSION.update),
  split("scanRecords", "delete", LAYOUT_MANAGE, SCAN_RECORDS_PERMISSION.delete),
  split("companyHolidays", "read", HR_ADMIN, HOLIDAY_PERMISSION.read),
  split("companyHolidays", "create", HR_ADMIN, HOLIDAY_PERMISSION.create),
  split("companyHolidays", "update", HR_ADMIN, HOLIDAY_PERMISSION.update),
  split("companyHolidays", "delete", HR_ADMIN, HOLIDAY_PERMISSION.delete),
  split(
    "purchaseRequestsOwn",
    "create",
    OWN_REQUESTS,
    PROCUREMENT_REQUEST_PERMISSION.create,
    PROCUREMENT_ENTITLEMENT,
  ),
  split(
    "purchaseRequestsOwn",
    "update",
    OWN_REQUESTS,
    PROCUREMENT_REQUEST_PERMISSION.update,
    PROCUREMENT_ENTITLEMENT,
  ),
]);

export interface ShadowGateDifference {
  readonly featureKey: string;
  readonly action: string;
  readonly legacyAllowed: boolean;
  readonly granularAllowed: boolean;
}

/**
 * One member's legacy and granular decisions on every split gate. Membership
 * status, warehouse scope and module entitlement are the same facts on both
 * sides, so only the held code and the cell's rollout switch can differ.
 */
export function compareSplitGates(input: {
  readonly held: ReadonlySet<string>;
  readonly switchesOn: ReadonlySet<string>;
  readonly entitlementsOn: ReadonlySet<string>;
}): readonly ShadowGateDifference[] {
  const differences: ShadowGateDifference[] = [];
  for (const gate of SPLIT_GATES) {
    const entitled =
      gate.entitlementKey === undefined ||
      input.entitlementsOn.has(gate.entitlementKey);
    const legacyAllowed = entitled && input.held.has(gate.legacyCode);
    const granularAllowed =
      entitled &&
      input.held.has(gate.granularCode) &&
      (gate.featureSwitchKey === undefined ||
        input.switchesOn.has(gate.featureSwitchKey));
    if (legacyAllowed !== granularAllowed)
      differences.push({
        featureKey: gate.featureKey,
        action: gate.action,
        legacyAllowed,
        granularAllowed,
      });
  }
  return differences;
}
