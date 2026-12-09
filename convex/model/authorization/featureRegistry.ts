/**
 * Feature registry: the one source that places every tenant permission code
 * in exactly one grid cell (E1.1). A cell is a feature row, scoped ORG or
 * WAREHOUSE, and an action column: Read, Create, Update, Delete, or a named
 * extra action. The role grid, the Delete labels (E1.3), the "also gates"
 * notes, rollout switches (E5.4) and role-save validation (E1.4, E6.3) all
 * read it. Pure: no Convex runtime, no database, no clock.
 */
import {
  ACCESS_PERMISSION,
  BUILDING_PERMISSION,
  CUSTOMER_LINE_PERMISSION,
  CUSTOMER_RECORD_PERMISSION,
  HOLIDAY_PERMISSION,
  HR_PERMISSION,
  NAVIGATION_PERMISSION,
  PROCUREMENT_ENTITLEMENT,
  PROCUREMENT_PERMISSION,
  PROCUREMENT_REQUEST_PERMISSION,
  SCAN_RECORDS_PERMISSION,
} from "./navigationPermissions";

export type FeatureScope = "ORG" | "WAREHOUSE";
export type CellAction = "read" | "create" | "update" | "delete" | "extra";
/** What the Delete column does on a row (Q2). */
export type DeleteMode = "permanent" | "archive" | "none";
export type FeatureSection = "planner" | "hr" | "purchasing" | "admin";

/** A switch that hides a page or one action while it rolls out (Q8). */
export interface RolloutSwitch {
  readonly key: string;
  readonly owner: string;
  /** ISO date (YYYY-MM-DD) by which the switch and its branch are removed. */
  readonly removalDate: string;
}

export interface FeatureCell {
  readonly featureKey: string;
  readonly route: string;
  readonly section: FeatureSection;
  readonly scope: FeatureScope;
  readonly action: CellAction;
  /** Present on `extra` cells only: the named action, such as `activate`. */
  readonly extraKey?: string;
  readonly code: string;
  /** The row's Delete behaviour; `none` on rows without a Delete cell. */
  readonly deleteMode: DeleteMode;
  /** Saving this cell also needs the row's Read code (Q7). */
  readonly requiresRead: boolean;
  /** Convex modules outside the row's own page that this code also gates. */
  readonly alsoGates: readonly string[];
  readonly entitlementKey?: string;
  readonly rolloutSwitch?: RolloutSwitch;
}

export interface FeatureDefinition {
  readonly key: string;
  readonly route: string;
  readonly section: FeatureSection;
  readonly scope: FeatureScope;
  readonly deleteMode: DeleteMode;
  /** The code a write cell's `requiresRead` points at, when the row has one. */
  readonly readCode?: string;
  /** Convex modules that serve this row's own page. */
  readonly modules: readonly string[];
  readonly entitlementKey?: string;
  readonly rolloutSwitch?: RolloutSwitch;
  readonly cells: readonly FeatureCell[];
}

interface CellInput {
  readonly action: CellAction;
  readonly code: string;
  readonly extraKey?: string;
  readonly requiresRead?: boolean;
  readonly alsoGates?: readonly string[];
  readonly rolloutSwitch?: RolloutSwitch;
}

interface FeatureInput {
  readonly key: string;
  readonly route: string;
  readonly section: FeatureSection;
  readonly scope: FeatureScope;
  readonly deleteMode?: DeleteMode;
  /** Only for a row that gates writes on another row's Read. */
  readonly borrowedReadCode?: string;
  readonly modules?: readonly string[];
  readonly entitlementKey?: string;
  readonly rolloutSwitch?: RolloutSwitch;
  readonly cells: readonly CellInput[];
}

const ROLLOUT_OWNER = "atiz-platform-access";
const ROLLOUT_REMOVAL_DATE = "2027-06-30";
const rollout = (key: string): RolloutSwitch =>
  Object.freeze({
    key,
    owner: ROLLOUT_OWNER,
    removalDate: ROLLOUT_REMOVAL_DATE,
  });

const fg = (name: string) => `convex/finishedGoods/${name}.ts`;
const layouts = (name: string) => `convex/storageLayouts/${name}.ts`;
const customers = (name: string) => `convex/customers/${name}.ts`;
const hr = (name: string) => `convex/hr/${name}.ts`;
const procurement = (name: string) => `convex/procurement/${name}.ts`;

/**
 * Every module `masterData.storageLayout.manage` gates outside Buildings, so
 * the bundled row is transparent until a follow-up splits Finished Goods (Q9).
 */
export const BUNDLED_OPERATIONS_GATES: readonly string[] = Object.freeze([
  layouts("zones"),
  layouts("fg1Import"),
  layouts("pdImport"),
  layouts("namedLayout"),
  fg("batches"),
  fg("batchManagement"),
  fg("workflow"),
  fg("scanning"),
  fg("jobScans"),
  fg("jobScanLocations"),
  fg("attachments"),
  fg("locationImage"),
  fg("summaryMaintenance"),
  customers("linking"),
  customers("warehouseScope"),
]);

function feature(input: FeatureInput): FeatureDefinition {
  const readCode =
    input.cells.find((cell) => cell.action === "read")?.code ??
    input.borrowedReadCode;
  const deleteMode = input.deleteMode ?? "none";
  const cells = input.cells.map((cell): FeatureCell => {
    const requiresRead =
      cell.action !== "read" && (cell.requiresRead ?? readCode !== undefined);
    return Object.freeze({
      featureKey: input.key,
      route: input.route,
      section: input.section,
      scope: input.scope,
      action: cell.action,
      ...(cell.extraKey === undefined ? {} : { extraKey: cell.extraKey }),
      code: cell.code,
      deleteMode,
      requiresRead,
      alsoGates: Object.freeze([...(cell.alsoGates ?? [])]),
      ...(input.entitlementKey === undefined
        ? {}
        : { entitlementKey: input.entitlementKey }),
      ...((cell.rolloutSwitch ?? input.rolloutSwitch) === undefined
        ? {}
        : { rolloutSwitch: cell.rolloutSwitch ?? input.rolloutSwitch }),
    });
  });
  return Object.freeze({
    key: input.key,
    route: input.route,
    section: input.section,
    scope: input.scope,
    deleteMode,
    ...(readCode === undefined ? {} : { readCode }),
    modules: Object.freeze([...(input.modules ?? [])]),
    ...(input.entitlementKey === undefined
      ? {}
      : { entitlementKey: input.entitlementKey }),
    ...(input.rolloutSwitch === undefined
      ? {}
      : { rolloutSwitch: input.rolloutSwitch }),
    cells: Object.freeze(cells),
  });
}

const STORAGE_READ = NAVIGATION_PERMISSION.storageLayouts;
const purchasing = (
  input: Omit<FeatureInput, "section" | "scope" | "entitlementKey">,
) =>
  feature({
    ...input,
    section: "purchasing",
    scope: "ORG",
    entitlementKey: PROCUREMENT_ENTITLEMENT,
  });

export const FEATURE_REGISTRY: readonly FeatureDefinition[] = Object.freeze([
  feature({
    key: "warehouses",
    route: "/dashboard",
    section: "planner",
    scope: "ORG",
    modules: ["convex/workspace/current.ts"],
    cells: [{ action: "read", code: "masterData.warehouse.read" }],
  }),
  feature({
    key: "customers",
    route: "/master-data/customers",
    section: "planner",
    scope: "ORG",
    deleteMode: "archive",
    modules: [customers("writes"), customers("catalogue")],
    cells: [
      {
        action: "read",
        code: NAVIGATION_PERMISSION.customers,
        alsoGates: [
          customers("workspace"),
          customers("linking"),
          "convex/customerLine/groups.ts",
        ],
      },
      { action: "create", code: CUSTOMER_RECORD_PERMISSION.create },
      {
        action: "update",
        code: NAVIGATION_PERMISSION.customerManage,
        alsoGates: [
          customers("linking"),
          customers("catalogue"),
          customers("workspace"),
        ],
      },
      {
        action: "delete",
        code: CUSTOMER_RECORD_PERMISSION.archive,
        rolloutSwitch: rollout("customers.archive"),
      },
    ],
  }),
  feature({
    key: "buildings",
    route: "/master-data/storage-layouts",
    section: "planner",
    scope: "WAREHOUSE",
    deleteMode: "archive",
    modules: [
      layouts("writes"),
      layouts("catalogue"),
      layouts("locationCatalogue"),
    ],
    cells: [
      {
        action: "read",
        code: STORAGE_READ,
        alsoGates: [
          layouts("zones"),
          layouts("namedLayout"),
          fg("batches"),
          fg("batchManagement"),
          fg("catalogue"),
          fg("history"),
          fg("workflow"),
          fg("scanning"),
          fg("jobScans"),
          fg("jobScanLocations"),
        ],
      },
      { action: "create", code: BUILDING_PERMISSION.create },
      { action: "update", code: BUILDING_PERMISSION.update },
      { action: "delete", code: BUILDING_PERMISSION.archive },
      {
        action: "extra",
        extraKey: "activate",
        code: NAVIGATION_PERMISSION.storageLayoutActivate,
        // Releasing a location-only scan and recovering a move.
        alsoGates: [fg("scanning"), fg("workflow")],
      },
    ],
  }),
  feature({
    key: "finishedGoodsLayoutOperations",
    route: "/finished-goods",
    section: "planner",
    scope: "WAREHOUSE",
    borrowedReadCode: STORAGE_READ,
    cells: [
      {
        action: "update",
        code: NAVIGATION_PERMISSION.storageLayoutManage,
        alsoGates: BUNDLED_OPERATIONS_GATES,
      },
    ],
  }),
  feature({
    key: "scanRecords",
    route: "/finished-goods/scan/records",
    section: "planner",
    scope: "WAREHOUSE",
    deleteMode: "permanent",
    rolloutSwitch: rollout("finishedGoods.scanRecords"),
    cells: [
      { action: "read", code: SCAN_RECORDS_PERMISSION.read },
      { action: "create", code: SCAN_RECORDS_PERMISSION.create },
      { action: "update", code: SCAN_RECORDS_PERMISSION.update },
      { action: "delete", code: SCAN_RECORDS_PERMISSION.delete },
    ],
  }),
  feature({
    key: "customerLine",
    route: "/master-data/customers/line",
    section: "planner",
    scope: "ORG",
    modules: ["convex/customerLine/groups.ts"],
    cells: [
      { action: "read", code: CUSTOMER_LINE_PERMISSION.read },
      { action: "update", code: CUSTOMER_LINE_PERMISSION.manageGroups },
      {
        action: "extra",
        extraKey: "sendReply",
        code: CUSTOMER_LINE_PERMISSION.send,
      },
      {
        action: "extra",
        extraKey: "manageConnection",
        code: CUSTOMER_LINE_PERMISSION.manageConnection,
      },
    ],
  }),
  feature({
    key: "hrSelfService",
    route: "/hr/today",
    section: "hr",
    scope: "ORG",
    modules: [
      hr("access"),
      hr("self"),
      hr("selfPeriods"),
      hr("preferences"),
      hr("recovery"),
      hr("navigationIntent"),
      hr("notifications"),
      hr("announcements"),
      hr("leave"),
      hr("payslips"),
    ],
    cells: [{ action: "read", code: HR_PERMISSION.selfAccess }],
  }),
  feature({
    key: "hrTeamReview",
    route: "/hr/review",
    section: "hr",
    scope: "ORG",
    modules: [hr("review"), hr("leave")],
    cells: [
      {
        action: "extra",
        extraKey: "reviewTeam",
        code: HR_PERMISSION.teamReview,
        alsoGates: [hr("search")],
      },
    ],
  }),
  feature({
    key: "hrAdministration",
    route: "/hr/settings",
    section: "hr",
    scope: "ORG",
    modules: [
      hr("setup"),
      hr("org"),
      hr("policies"),
      hr("roster"),
      hr("employeeProfile"),
    ],
    cells: [
      {
        action: "update",
        code: HR_PERMISSION.adminManage,
        alsoGates: [
          hr("announcements"),
          hr("leave"),
          hr("payslips"),
          hr("search"),
        ],
      },
    ],
  }),
  feature({
    key: "hrPeriods",
    route: "/hr/periods",
    section: "hr",
    scope: "ORG",
    modules: [hr("periods"), hr("periodClose")],
    cells: [
      {
        action: "extra",
        extraKey: "closePeriod",
        code: HR_PERMISSION.periodClose,
        alsoGates: [hr("search")],
      },
      {
        action: "extra",
        extraKey: "exportPeriod",
        code: HR_PERMISSION.periodExport,
      },
    ],
  }),
  feature({
    key: "companyHolidays",
    route: "/hr/holidays",
    section: "hr",
    scope: "ORG",
    deleteMode: "permanent",
    cells: [
      { action: "read", code: HOLIDAY_PERMISSION.read },
      { action: "create", code: HOLIDAY_PERMISSION.create },
      { action: "update", code: HOLIDAY_PERMISSION.update },
      { action: "delete", code: HOLIDAY_PERMISSION.delete },
    ],
  }),
  purchasing({
    key: "purchaseRequestsOwn",
    route: "/purchasing",
    modules: [procurement("requests")],
    cells: [
      { action: "read", code: PROCUREMENT_PERMISSION.requestOwn },
      { action: "create", code: PROCUREMENT_REQUEST_PERMISSION.create },
      { action: "update", code: PROCUREMENT_REQUEST_PERMISSION.update },
    ],
  }),
  purchasing({
    key: "purchaseApprovals",
    route: "/purchasing?view=approvals",
    modules: [procurement("approvals")],
    cells: [
      {
        action: "extra",
        extraKey: "approve",
        code: PROCUREMENT_PERMISSION.approvalDecide,
      },
    ],
  }),
  purchasing({
    key: "purchasingPolicy",
    route: "/purchasing/settings",
    modules: [procurement("policy")],
    cells: [
      {
        action: "update",
        code: PROCUREMENT_PERMISSION.policyManage,
        // Reassigning orphaned approvals.
        alsoGates: [procurement("approvals")],
      },
    ],
  }),
  purchasing({
    key: "purchasingReleaseRules",
    route: "/purchasing/settings?section=release",
    modules: [procurement("releaseRules")],
    cells: [{ action: "update", code: PROCUREMENT_PERMISSION.releaseManage }],
  }),
  purchasing({
    key: "purchaseSourcing",
    route: "/purchasing?view=orders",
    modules: [procurement("orders")],
    cells: [
      {
        action: "update",
        code: PROCUREMENT_PERMISSION.sourcingManage,
        alsoGates: [procurement("receipts")],
      },
    ],
  }),
  purchasing({
    key: "purchaseOrderRelease",
    route: "/purchasing?view=orders",
    modules: [procurement("dispatch")],
    cells: [
      {
        action: "extra",
        extraKey: "releaseOrder",
        code: PROCUREMENT_PERMISSION.orderRelease,
        alsoGates: [procurement("orders"), procurement("receipts")],
      },
    ],
  }),
  purchasing({
    key: "purchaseReceiving",
    route: "/purchasing?view=receiving",
    modules: [procurement("receipts")],
    cells: [
      {
        action: "extra",
        extraKey: "recordReceipt",
        code: PROCUREMENT_PERMISSION.receiptRecord,
      },
    ],
  }),
  purchasing({
    key: "purchaseFinance",
    route: "/purchasing?view=finance",
    modules: [procurement("finance")],
    cells: [{ action: "read", code: PROCUREMENT_PERMISSION.financeRead }],
  }),
  feature({
    key: "aiUsage",
    route: "/ai-usage",
    section: "admin",
    scope: "ORG",
    modules: ["convex/aiUsage/reports.ts", "convex/aiUsage/dimensions.ts"],
    cells: [
      { action: "read", code: NAVIGATION_PERMISSION.aiUsage },
      { action: "update", code: NAVIGATION_PERMISSION.aiUsageConfigure },
    ],
  }),
  feature({
    key: "accessAdministration",
    route: "/access",
    section: "admin",
    scope: "ORG",
    rolloutSwitch: rollout("access.roles"),
    cells: [
      { action: "read", code: ACCESS_PERMISSION.rolesRead },
      { action: "update", code: ACCESS_PERMISSION.rolesManage },
    ],
  }),
]);

export const FEATURE_CELLS: readonly FeatureCell[] = Object.freeze(
  FEATURE_REGISTRY.flatMap((entry) => entry.cells),
);
export const FEATURES_BY_KEY: ReadonlyMap<string, FeatureDefinition> = new Map(
  FEATURE_REGISTRY.map((entry) => [entry.key, entry]),
);
export const CELL_BY_CODE: ReadonlyMap<string, FeatureCell> = new Map(
  FEATURE_CELLS.map((cell) => [cell.code, cell]),
);

/**
 * Handlers that still check a bundled code on a page whose own cells now
 * exist. Phase 3 points each at its cell's code (behind `permissionMode`);
 * until then the static registry check accepts exactly these pairs.
 */
export const PENDING_SPLIT_GATES: readonly {
  readonly module: string;
  readonly code: string;
  readonly movesTo: readonly string[];
}[] = Object.freeze([
  {
    module: layouts("writes"),
    code: NAVIGATION_PERMISSION.storageLayoutManage,
    movesTo: [
      BUILDING_PERMISSION.create,
      BUILDING_PERMISSION.update,
      BUILDING_PERMISSION.archive,
    ],
  },
]);

/**
 * Codes that were once granted and must never be reused. None yet: this
 * project retires no code (Q9). A retired code is refused on every save.
 */
export const RETIRED_PERMISSION_CODES: readonly string[] = Object.freeze([]);

/** Every rollout switch, once, with its owner and removal date. */
export const ROLLOUT_SWITCHES: readonly RolloutSwitch[] = Object.freeze([
  ...new Map(
    FEATURE_REGISTRY.flatMap((entry) => [
      ...(entry.rolloutSwitch === undefined ? [] : [entry.rolloutSwitch]),
      ...entry.cells.flatMap((cell) =>
        cell.rolloutSwitch === undefined ? [] : [cell.rolloutSwitch],
      ),
    ]).map((rolloutSwitch) => [rolloutSwitch.key, rolloutSwitch]),
  ).values(),
]);

/** The rollout switch an action's server check must also read, if any. */
export function rolloutSwitchKeyFor(code: string): string | undefined {
  return CELL_BY_CODE.get(code)?.rolloutSwitch?.key;
}

export type RoleCellSelectionProblem =
  | { readonly code: string; readonly problem: "UNKNOWN_CODE" }
  | { readonly code: string; readonly problem: "RETIRED_CODE" }
  | { readonly code: string; readonly problem: "PLATFORM_CODE" }
  | { readonly code: string; readonly problem: "DUPLICATE_CODE" }
  | {
      readonly code: string;
      readonly problem: "READ_REQUIRED";
      readonly readCode: string;
    };

/**
 * Checks a role's full cell selection before it is saved. Refuses PLATFORM,
 * unknown and retired codes, cells the registry does not offer (such as
 * Delete on Purchase requests), duplicates, and write cells saved without
 * their row's Read (Q7). An empty result means the selection may be saved.
 */
export function validateRoleCellSelection(
  codes: readonly string[],
): readonly RoleCellSelectionProblem[] {
  const problems: RoleCellSelectionProblem[] = [];
  const selected = new Set<string>();
  for (const code of codes) {
    if (selected.has(code)) {
      problems.push({ code, problem: "DUPLICATE_CODE" });
      continue;
    }
    selected.add(code);
    if (RETIRED_PERMISSION_CODES.includes(code)) {
      problems.push({ code, problem: "RETIRED_CODE" });
    } else if (code.startsWith("platform.")) {
      problems.push({ code, problem: "PLATFORM_CODE" });
    } else if (!CELL_BY_CODE.has(code)) {
      problems.push({ code, problem: "UNKNOWN_CODE" });
    }
  }
  for (const code of selected) {
    const cell = CELL_BY_CODE.get(code);
    if (cell === undefined || !cell.requiresRead) continue;
    const readCode = FEATURES_BY_KEY.get(cell.featureKey)?.readCode;
    if (readCode !== undefined && !selected.has(readCode)) {
      problems.push({ code, problem: "READ_REQUIRED", readCode });
    }
  }
  return problems;
}

/** The cell a grid shows for a row and column, or undefined when not offered. */
export function cellFor(
  featureKey: string,
  action: CellAction,
  extraKey?: string,
): FeatureCell | undefined {
  return FEATURES_BY_KEY.get(featureKey)?.cells.find(
    (cell) =>
      cell.action === action &&
      (action !== "extra" ||
        extraKey === undefined ||
        cell.extraKey === extraKey),
  );
}

for (const cell of FEATURE_CELLS) {
  if (CELL_BY_CODE.get(cell.code) !== cell) {
    throw new Error(`Permission ${cell.code} sits in more than one cell.`);
  }
  if (cell.action === "extra" && cell.extraKey === undefined) {
    throw new Error(`Extra cell ${cell.code} needs a named action.`);
  }
  if (cell.requiresRead && !FEATURES_BY_KEY.get(cell.featureKey)?.readCode) {
    throw new Error(`Cell ${cell.code} requires a Read its row lacks.`);
  }
}
for (const entry of FEATURE_REGISTRY) {
  const hasDelete = entry.cells.some((cell) => cell.action === "delete");
  if (hasDelete === (entry.deleteMode === "none")) {
    throw new Error(`Row ${entry.key} has a Delete label without a cell.`);
  }
  for (const action of ["read", "create", "update", "delete"] as const) {
    if (entry.cells.filter((cell) => cell.action === action).length > 1) {
      throw new Error(`Row ${entry.key} has two ${action} cells.`);
    }
  }
}
