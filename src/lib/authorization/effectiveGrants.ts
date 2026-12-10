import {
  cellFor,
  FEATURE_REGISTRY,
  FEATURES_BY_KEY,
  type CellAction,
  type FeatureCell,
} from "../../../convex/model/authorization/featureRegistry";
import {
  BUILDING_PERMISSION,
  CUSTOMER_RECORD_PERMISSION,
  HOLIDAY_PERMISSION,
  HR_PERMISSION,
  NAVIGATION_PERMISSION,
  PROCUREMENT_PERMISSION,
  PROCUREMENT_REQUEST_PERMISSION,
  SCAN_RECORDS_PERMISSION,
} from "../../../convex/model/authorization/navigationPermissions";

export type PermissionMode = "legacy" | "shadow" | "granular";

export type EffectiveAction =
  | CellAction
  | "archive"
  | "activate"
  | "approve"
  | "closePeriod"
  | "exportPeriod"
  | "reviewTeam"
  | "sendReply"
  | "manageConnection"
  | "releaseOrder"
  | "recordReceipt"
  | (string & {});

export interface EffectiveGrantsInput {
  /** Organization permission mode. Absent defaults to `"legacy"`. */
  readonly permissionMode?: PermissionMode | undefined;
  /** Permission codes granted to the current member through active roles. */
  readonly grantedCodes: ReadonlySet<string> | readonly string[];
  /** Rollout switch keys currently turned off for the organization. */
  readonly switchedOffKeys?:
    ReadonlySet<string> | readonly string[] | undefined;
}

export type ActionChecker = (
  featureKey: string,
  action: EffectiveAction,
  extraKey?: string,
) => boolean;

/**
 * Legacy permission code that previously gated each new granular cell.
 * Used in `"legacy"` and `"shadow"` modes so organizations that have not
 * transitioned to `"granular"` see identical buttons and menus (E7.4).
 */
export const LEGACY_CODE_BY_GRANULAR_CODE: Readonly<Record<string, string>> =
  Object.freeze({
    [CUSTOMER_RECORD_PERMISSION.create]: NAVIGATION_PERMISSION.customerManage,
    [CUSTOMER_RECORD_PERMISSION.archive]: NAVIGATION_PERMISSION.customerManage,
    [BUILDING_PERMISSION.create]: NAVIGATION_PERMISSION.storageLayoutManage,
    [BUILDING_PERMISSION.update]: NAVIGATION_PERMISSION.storageLayoutManage,
    [BUILDING_PERMISSION.archive]: NAVIGATION_PERMISSION.storageLayoutActivate,
    [SCAN_RECORDS_PERMISSION.read]: NAVIGATION_PERMISSION.storageLayouts,
    [SCAN_RECORDS_PERMISSION.create]: NAVIGATION_PERMISSION.storageLayoutManage,
    [SCAN_RECORDS_PERMISSION.update]: NAVIGATION_PERMISSION.storageLayoutManage,
    [SCAN_RECORDS_PERMISSION.delete]: NAVIGATION_PERMISSION.storageLayoutManage,
    [HOLIDAY_PERMISSION.read]: HR_PERMISSION.adminManage,
    [HOLIDAY_PERMISSION.create]: HR_PERMISSION.adminManage,
    [HOLIDAY_PERMISSION.update]: HR_PERMISSION.adminManage,
    [HOLIDAY_PERMISSION.delete]: HR_PERMISSION.adminManage,
    [PROCUREMENT_REQUEST_PERMISSION.create]: PROCUREMENT_PERMISSION.requestOwn,
    [PROCUREMENT_REQUEST_PERMISSION.update]: PROCUREMENT_PERMISSION.requestOwn,
  });

const STANDARD_ACTIONS: ReadonlySet<string> = new Set<CellAction>([
  "read",
  "create",
  "update",
  "delete",
]);

function toReadonlySet(
  values: ReadonlySet<string> | readonly string[] | undefined,
): ReadonlySet<string> {
  if (!values) return EMPTY_SET;
  return values instanceof Set ? values : new Set(values);
}

const EMPTY_SET: ReadonlySet<string> = new Set();

/**
 * Resolves a `(featureKey, action, extraKey?)` pair against `FEATURE_REGISTRY`.
 * - `"archive"` maps to the row's `"delete"` cell only when `deleteMode === "archive"`.
 * - Standard actions (`"read" | "create" | "update" | "delete"`) map directly.
 * - `"extra"` requires `extraKey`; any other string matches an extra cell's `extraKey`.
 */
export function resolveFeatureCell(
  featureKey: string,
  action: EffectiveAction,
  extraKey?: string,
): FeatureCell | undefined {
  const feature = FEATURES_BY_KEY.get(featureKey);
  if (!feature) return undefined;

  if (action === "archive") {
    return feature.deleteMode === "archive"
      ? cellFor(featureKey, "delete")
      : undefined;
  }

  if (STANDARD_ACTIONS.has(action)) {
    return cellFor(featureKey, action as CellAction);
  }

  if (action === "extra") {
    return extraKey ? cellFor(featureKey, "extra", extraKey) : undefined;
  }

  return cellFor(featureKey, "extra", action);
}

/** Returns the legacy permission code that corresponds to `code`, or `code` itself. */
export function legacyCodeFor(code: string): string {
  return LEGACY_CODE_BY_GRANULAR_CODE[code] ?? code;
}

/**
 * True when either the feature's or cell's rollout switch is in `switchedOffKeys` (E5.1).
 */
export function isCellSwitchedOff(
  switchedOffKeys: ReadonlySet<string> | readonly string[] | undefined,
  featureKey: string,
  cell: FeatureCell,
): boolean {
  const switchedOff = toReadonlySet(switchedOffKeys);
  if (switchedOff.size === 0) return false;
  const feature = FEATURES_BY_KEY.get(featureKey);
  if (feature?.rolloutSwitch && switchedOff.has(feature.rolloutSwitch.key)) {
    return true;
  }
  if (cell.rolloutSwitch && switchedOff.has(cell.rolloutSwitch.key)) {
    return true;
  }
  return false;
}

/**
 * Pure, registry-backed decision for whether a member can perform an action on
 * a feature:
 * 1. The cell must exist in `FEATURE_REGISTRY`.
 * 2. Neither the feature's nor cell's rollout switch may be in `switchedOffKeys`
 *    (E5.1). Like the server's split gate, a cell that has a legacy code only
 *    enforces switches in `"granular"` mode, since a missing switch row reads
 *    as off and legacy organizations must see no change (E7.4).
 * 3. In `"granular"` mode: `grantedCodes` must contain the cell's exact `code`.
 * 4. In `"legacy"` or `"shadow"` mode: `grantedCodes` must contain the legacy
 *    code for that cell (or its granular code if already granted), preserving
 *    identical UI affordances for legacy organizations (E7.4).
 */
export function canPerformAction(
  grants: EffectiveGrantsInput,
  featureKey: string,
  action: EffectiveAction,
  extraKey?: string,
): boolean {
  const cell = resolveFeatureCell(featureKey, action, extraKey);
  if (!cell) return false;
  const mode: PermissionMode = grants.permissionMode ?? "legacy";
  const enforcesSwitches =
    mode === "granular" || legacyCodeFor(cell.code) === cell.code;
  if (
    enforcesSwitches &&
    isCellSwitchedOff(grants.switchedOffKeys, featureKey, cell)
  ) {
    return false;
  }
  const granted = toReadonlySet(grants.grantedCodes);
  if (mode === "granular") {
    return granted.has(cell.code);
  }
  return granted.has(legacyCodeFor(cell.code)) || granted.has(cell.code);
}

/**
 * Creates a memoized-set `can(featureKey, action, extraKey?)` checker backed by
 * `FEATURE_REGISTRY`.
 */
export function createActionChecker(
  input: EffectiveGrantsInput,
): ActionChecker {
  const granted = toReadonlySet(input.grantedCodes);
  const switchedOff = toReadonlySet(input.switchedOffKeys);
  const mode: PermissionMode = input.permissionMode ?? "legacy";
  const normalized: EffectiveGrantsInput = {
    permissionMode: mode,
    grantedCodes: granted,
    switchedOffKeys: switchedOff,
  };
  return (featureKey, action, extraKey) =>
    canPerformAction(normalized, featureKey, action, extraKey);
}

export { FEATURE_REGISTRY };
