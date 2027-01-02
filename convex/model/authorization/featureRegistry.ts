/**
 * Feature registry: the one list of tenant permission codes (E1.1). Each row
 * is a feature in the role grid; each cell is one action on it with its own
 * code: Read, Create, Update, Delete, or a named extra action such as
 * `activate`. Adding a feature is one row here plus its `features.<key>`
 * label in `messages/{en,th}/access.json`. Pure: no Convex runtime.
 */

export type FeatureScope = "ORG" | "WAREHOUSE";
type FeatureSection = "planner" | "sales" | "hr" | "purchasing" | "admin";
/** What the Delete column does on a row (Q2). */
type DeleteMode = "permanent" | "archive";

interface FeatureRow {
  readonly route: string;
  readonly section: FeatureSection;
  readonly scope: FeatureScope;
  /** Convex modules that serve this row's own page. */
  readonly modules?: readonly string[];
  /** Another row's Read that this row's writes need (Q7). */
  readonly borrowedRead?: string;
  /** Standard actions, plus named extras such as `activate`. */
  readonly cells: {
    readonly read?: string;
    readonly create?: string;
    readonly update?: string;
    readonly delete?: { readonly code: string; readonly mode: DeleteMode };
    readonly [extra: string]:
      string | { readonly code: string; readonly mode: DeleteMode } | undefined;
  };
  /** Convex modules outside the row's own page that a cell also gates. */
  readonly alsoGates?: { readonly [action: string]: readonly string[] };
}

const fg = (name: string) => `convex/finishedGoods/${name}.ts`;
const layouts = (name: string) => `convex/storageLayouts/${name}.ts`;
const customers = (name: string) => `convex/customers/${name}.ts`;
const hr = (name: string) => `convex/hr/${name}.ts`;
const procurement = (name: string) => `convex/procurement/${name}.ts`;
const dashboard = (name: string) => `convex/dashboard/${name}.ts`;
const stock = (name: string) => `convex/stock/${name}.ts`;
const sales = (name: string) => `convex/sales/${name}.ts`;
const purchasing = { section: "purchasing", scope: "ORG" } as const;

/**
 * Daily Finished Goods work (#353): packing and batches, products,
 * location-label photos and customer linking from scans.
 */
const FINISHED_GOODS_OPERATIONS_GATES = [
  fg("batches"),
  fg("batchManagement"),
  fg("workflow"),
  fg("jobScanLocations"),
  fg("locationImage"),
  fg("summaryMaintenance"),
  customers("linking"),
  customers("warehouseScope"),
  customers("workspace"),
];

/** The quotations and the customer's orders, up to the jobs they make. */
const SALES_MODULES = [
  sales("requests"),
  sales("costs"),
  sales("prices"),
  sales("approvals"),
  sales("sending"),
  sales("lineSending"),
  sales("links"),
  sales("files"),
  sales("reads"),
  sales("settings"),
  sales("creditLimits"),
  sales("orders"),
  sales("ordersChange"),
  sales("ordersClose"),
  sales("ordersConfirm"),
  sales("ordersDeposit"),
  sales("ordersFiles"),
  sales("ordersFollow"),
  sales("ordersKept"),
  sales("ordersQuestions"),
  sales("ordersReads"),
  sales("ordersSends"),
];

/** The storage map and the stock work on it. Its pages need Buildings Read. */
const STOCK_MODULES = [
  stock("board"),
  stock("handling"),
  stock("moves"),
  stock("placeSettings"),
  stock("problems"),
  stock("history"),
  stock("shipments"),
  stock("loads"),
  stock("plans"),
  stock("fetching"),
  stock("arrivals"),
  stock("road"),
  stock("dayChecks"),
  stock("driverCodes"),
  stock("jobs"),
  stock("jobsFromSheets"),
  stock("jobRecord"),
  stock("jobsImport"),
  stock("packing"),
  stock("prints"),
  stock("floor"),
  stock("storing"),
  stock("transfers"),
  stock("deliveries"),
  stock("returns"),
  stock("products"),
  stock("lots"),
  stock("counts"),
  stock("settings"),
  stock("areas"),
  stock("reports"),
  stock("importing"),
  stock("papers"),
  stock("summary"),
];

export const FEATURE_REGISTRY = {
  warehouses: {
    route: "/dashboard",
    section: "planner",
    scope: "ORG",
    modules: ["convex/workspace/current.ts"],
    cells: { read: "masterData.warehouse.read" },
  },
  customers: {
    route: "/master-data/customers",
    section: "planner",
    scope: "ORG",
    modules: [
      customers("writes"),
      customers("catalogue"),
      customers("tags"),
      customers("signs"),
      customers("requirements"),
      customers("places"),
      customers("documents"),
      customers("records"),
      customers("activity"),
      customers("due"),
      customers("setupAi"),
      customers("problems"),
      customers("problemAi"),
    ],
    cells: {
      read: "masterData.customer.read",
      create: "masterData.customer.create",
      update: "masterData.customer.manage",
      delete: { code: "masterData.customer.archive", mode: "archive" },
    },
    alsoGates: {
      read: [
        customers("workspace"),
        customers("linking"),
        "convex/customerLine/connection.ts",
      ],
      update: [
        customers("linking"),
        customers("catalogue"),
        customers("workspace"),
      ],
    },
  },
  buildings: {
    route: "/storage-map",
    section: "planner",
    scope: "WAREHOUSE",
    modules: [layouts("locationCatalogue")],
    cells: {
      read: "masterData.storageLayout.read",
      // Layouts come from code now, so no handler checks Create, Update,
      // Delete or Activate. The codes stay: roles in use hold them, and a role
      // is saved with every code it holds.
      create: "masterData.storageLayout.create",
      update: "masterData.storageLayout.update",
      delete: { code: "masterData.storageLayout.archive", mode: "archive" },
      activate: "masterData.storageLayout.activate",
    },
    alsoGates: {
      read: [
        layouts("plans"),
        ...STOCK_MODULES,
        fg("batches"),
        fg("batchManagement"),
        fg("catalogue"),
        fg("workflow"),
        fg("jobScans"),
        fg("jobScanLocations"),
        // Packing reads what the product's customer requires.
        fg("jobRequirements"),
      ],
    },
  },
  /** Applying a layout from code to the database. */
  buildingLayouts: {
    route: "/storage-map",
    section: "planner",
    scope: "WAREHOUSE",
    borrowedRead: "masterData.storageLayout.read",
    cells: { update: "masterData.storageLayout.manage" },
    alsoGates: { update: [layouts("plans")] },
  },
  finishedGoodsOperations: {
    route: "/finished-goods",
    section: "planner",
    scope: "WAREHOUSE",
    borrowedRead: "masterData.storageLayout.read",
    cells: { update: "finishedGoods.operations.manage" },
    alsoGates: { update: FINISHED_GOODS_OPERATIONS_GATES },
  },
  stock: {
    route: "/storage-map",
    section: "planner",
    scope: "WAREHOUSE",
    borrowedRead: "masterData.storageLayout.read",
    modules: STOCK_MODULES,
    cells: {
      /** Put pallets on a place, move them, measure them. */
      movePallets: "stock.pallets.move",
      /** Take goods in and load what leaves. */
      handleGoods: "stock.goods.handle",
      countStock: "stock.count",
      /** Shipments, deliveries, minimum stock. */
      planWork: "stock.plan",
      /** Approve counts, hold, correct and write off. */
      approveStock: "stock.approve",
      /** Settings of places and of the warehouse. */
      changePlaces: "stock.places",
      seeCosts: "stock.costs",
    },
  },
  scanRecords: {
    route: "/finished-goods/scan/records",
    section: "planner",
    scope: "WAREHOUSE",
    // Ticket photos are uploaded while saving scans and signed for reading them.
    modules: [
      fg("jobScans"),
      fg("jobShipments"),
      fg("jobRequirements"),
      fg("attachments"),
    ],
    cells: {
      read: "finishedGoods.scanRecords.read",
      create: "finishedGoods.scanRecords.create",
      update: "finishedGoods.scanRecords.update",
      delete: { code: "finishedGoods.scanRecords.delete", mode: "permanent" },
    },
  },
  inventoryDashboard: {
    route: "/finished-goods/dashboard",
    section: "planner",
    scope: "WAREHOUSE",
    modules: [
      dashboard("alerts"),
      dashboard("delivery"),
      dashboard("stock"),
      dashboard("space"),
      dashboard("spaceInsights"),
      dashboard("stats"),
      dashboard("quality"),
      dashboard("settings"),
      dashboard("layouts"),
      dashboard("views"),
    ],
    cells: {
      read: "finishedGoods.dashboard.read",
      update: "finishedGoods.dashboard.configure",
    },
  },
  customerLine: {
    route: "/master-data/customers/line",
    section: "planner",
    scope: "ORG",
    modules: [
      "convex/customerLine/chats.ts",
      "convex/customerLine/chatMessages.ts",
      "convex/customerLine/connection.ts",
    ],
    cells: {
      read: "customerLine.groups.read",
      update: "customerLine.groups.manage",
      sendReply: "customerLine.reply.send",
      manageConnection: "customerLine.connection.manage",
    },
  },
  /**
   * Quotations and orders: one cell for each person who does a step. No role from before
   * holds any of them, so Sales is off until an administrator gives one of the
   * ready-made roles. Reading follows from the step: the server leaves out what
   * that step may not see (`docs/architecture/quotations.md`, `orders.md`).
   * `planDeliveries` is the Planner's, who gets orders without any money.
   */
  quotations: {
    route: "/sales/quotations",
    section: "sales",
    scope: "ORG",
    modules: SALES_MODULES,
    cells: {
      contactCustomer: "sales.quotation.contact",
      workOutCost: "sales.quotation.cost",
      setPrice: "sales.quotation.price",
      approvePrice: "sales.quotation.approve",
      planDeliveries: "sales.order.plan",
    },
  },
  hrSelfService: {
    route: "/hr/today",
    section: "hr",
    scope: "ORG",
    modules: [
      hr("access"),
      hr("self"),
      hr("selfPeriods"),
      hr("preferences"),
      hr("recovery"),
      hr("notifications"),
      hr("announcements"),
      hr("leave"),
      hr("payslips"),
      hr("payrollSlips"),
      hr("requests"),
      hr("requestReads"),
      hr("myRequests"),
      hr("requestForm"),
      hr("standIns"),
      hr("inbox"),
      hr("ownStandIns"),
      hr("attachments"),
      hr("approvalFlows"),
      hr("requestSettings"),
      hr("claims"),
      hr("leaveFlow"),
      hr("leaveReview"),
      hr("corrections"),
      hr("employeeDocuments"),
      hr("warnings"),
      hr("clockPlaces"),
      hr("overtime"),
      hr("timeResults"),
      // A stand-in reviews a team's time with self access (`reach.ts`).
      hr("reach"),
      hr("teamToday"),
      hr("review"),
      hr("timeReports"),
      hr("search"),
    ],
    cells: { read: "hr.self.access" },
  },
  hrTeamReview: {
    route: "/hr/team",
    section: "hr",
    scope: "ORG",
    modules: [
      hr("reach"),
      hr("review"),
      hr("leave"),
      hr("timeResults"),
      hr("timeReports"),
      hr("teamToday"),
    ],
    cells: { reviewTeam: "hr.team.review" },
    alsoGates: {
      reviewTeam: [hr("search"), hr("clockPlaces"), hr("ownStandIns")],
    },
  },
  // HR administration, split by what it opens (`roleSplits.ts`). A pick list
  // or a report one row's page shares with another opens from either grant.
  hrPeople: {
    route: "/hr/employees",
    section: "hr",
    scope: "ORG",
    modules: [
      hr("setup"),
      hr("employeeProfile"),
      hr("employeeBulk"),
      hr("lifecycleSchedules"),
      hr("leaving"),
      hr("invitations"),
      hr("org"),
      hr("search"),
      hr("peoplePolicy"),
    ],
    cells: { read: "hr.people.read", update: "hr.people.manage" },
    alsoGates: { read: [hr("roster")], update: [hr("startList")] },
  },
  hrPrivate: {
    route: "/hr/employees",
    section: "hr",
    scope: "ORG",
    modules: [hr("employeeProfile"), hr("employeeDocuments")],
    cells: { read: "hr.private.read", update: "hr.private.manage" },
  },
  hrRequests: {
    route: "/hr/approvals",
    section: "hr",
    scope: "ORG",
    modules: [
      hr("requests"),
      hr("requestReads"),
      hr("inbox"),
      hr("ownStandIns"),
      hr("leave"),
      hr("claims"),
      hr("clockDevices"),
      hr("peopleReports"),
    ],
    cells: { update: "hr.requests.manage" },
  },
  hrSchedule: {
    route: "/hr/shifts",
    section: "hr",
    scope: "ORG",
    modules: [hr("roster"), hr("shiftPatterns"), hr("recalculate")],
    cells: { update: "hr.schedule.manage" },
    alsoGates: {
      update: [hr("org"), hr("settingsOverview"), hr("startList")],
    },
  },
  hrWarnings: {
    route: "/hr/employees",
    section: "hr",
    scope: "ORG",
    modules: [hr("warnings")],
    cells: { update: "hr.warnings.manage" },
    alsoGates: { update: [hr("peopleReports")] },
  },
  hrAnnouncements: {
    route: "/hr/announcements/manage",
    section: "hr",
    scope: "ORG",
    modules: [hr("announcements")],
    cells: { update: "hr.announcements.manage" },
  },
  hrPayslipFiles: {
    route: "/hr/payslips/import",
    section: "hr",
    scope: "ORG",
    modules: [hr("payslips"), hr("payslipOverview"), hr("claims")],
    cells: { update: "hr.payslips.manage" },
    alsoGates: { update: [hr("peopleReports")] },
  },
  hrRules: {
    route: "/hr/settings",
    section: "hr",
    scope: "ORG",
    modules: [
      hr("policies"),
      hr("leaveRules"),
      hr("leaveChecks"),
      hr("leaveUsed"),
      hr("newsSwitch"),
      hr("workRules"),
      hr("peoplePolicy"),
      hr("approvalFlows"),
      hr("requestSettings"),
      hr("requestEvents"),
      hr("requestOutbox"),
      hr("documentNumbers"),
      hr("org"),
      hr("clockPlaces"),
      hr("clockDevices"),
      hr("claims"),
      hr("settingsOverview"),
      hr("startList"),
    ],
    cells: { update: "hr.rules.manage" },
  },
  // Its own row without a Read: on Access administration it would need
  // `access.roles.read`, which HR does not have.
  hrBasicRoles: {
    route: "/hr/employees",
    section: "hr",
    scope: "ORG",
    modules: [hr("memberAccess")],
    cells: { update: "access.basicRoles.assign" },
    alsoGates: { update: [hr("setup")] },
  },
  hrPeriods: {
    route: "/hr/periods",
    section: "hr",
    scope: "ORG",
    modules: [
      hr("periods"),
      hr("periodReadiness"),
      hr("periodClose"),
      hr("timeExport"),
    ],
    cells: {
      closePeriod: "hr.period.close",
      exportPeriod: "hr.period.export",
    },
    alsoGates: { closePeriod: [hr("search")], exportPeriod: [hr("search")] },
  },
  hrPayroll: {
    route: "/hr/payroll",
    section: "hr",
    scope: "ORG",
    cells: {
      read: "hr.payroll.read",
      update: "hr.payroll.manage",
      approve: "hr.payroll.approve",
      recordPayment: "hr.payroll.pay",
    },
    modules: [
      hr("payrollSettings"),
      hr("salary"),
      hr("payItems"),
      hr("payrollRuns"),
      hr("payrollPayments"),
      hr("payrollReads"),
      hr("payrollFiles"),
      hr("payrollBankFiles"),
      hr("payrollUnpaid"),
      hr("bonuses"),
      hr("claimPayments"),
      hr("leavePay"),
      hr("leaveSettlements"),
    ],
  },
  companyHolidays: {
    route: "/hr/holidays",
    section: "hr",
    scope: "ORG",
    modules: [hr("setup"), hr("holidayCalendars"), hr("holidayYear")],
    cells: {
      read: "hr.holidays.read",
      create: "hr.holidays.create",
      // Saving over an existing date renames it, so it needs Update (E3.3).
      update: "hr.holidays.update",
      delete: { code: "hr.holidays.delete", mode: "permanent" },
    },
    alsoGates: { create: [hr("startList")] },
  },
  purchaseRequestsOwn: {
    ...purchasing,
    route: "/purchasing",
    modules: [procurement("requests")],
    // Reading one's own requests stays on `procurement.request.own` (Q5).
    cells: {
      read: "procurement.request.own",
      create: "procurement.request.create",
      update: "procurement.request.update",
    },
  },
  purchaseApprovals: {
    ...purchasing,
    route: "/purchasing?view=approvals",
    modules: [procurement("approvals")],
    cells: { approve: "procurement.approval.decide" },
  },
  purchasingPolicy: {
    ...purchasing,
    route: "/purchasing/settings",
    modules: [procurement("policy")],
    cells: { update: "procurement.policy.manage" },
    // Reassigning orphaned approvals.
    alsoGates: { update: [procurement("approvals")] },
  },
  purchasingReleaseRules: {
    ...purchasing,
    route: "/purchasing/settings?section=release",
    modules: [procurement("releaseRules")],
    cells: { update: "procurement.release.manage" },
  },
  purchaseSourcing: {
    ...purchasing,
    route: "/purchasing?view=orders",
    modules: [procurement("orders")],
    cells: { update: "procurement.sourcing.manage" },
    alsoGates: { update: [procurement("receipts")] },
  },
  purchaseOrderRelease: {
    ...purchasing,
    route: "/purchasing?view=orders",
    modules: [procurement("dispatch")],
    cells: { releaseOrder: "procurement.order.release" },
    alsoGates: {
      releaseOrder: [procurement("orders"), procurement("receipts")],
    },
  },
  purchaseReceiving: {
    ...purchasing,
    route: "/purchasing?view=receiving",
    modules: [procurement("receipts")],
    cells: { recordReceipt: "procurement.receipt.record" },
  },
  purchaseFinance: {
    ...purchasing,
    route: "/purchasing?view=finance",
    modules: [procurement("finance")],
    cells: { read: "procurement.finance.read" },
  },
  aiUsage: {
    route: "/ai-usage",
    section: "admin",
    scope: "ORG",
    modules: ["convex/aiUsage/reports.ts", "convex/aiUsage/dimensions.ts"],
    cells: { read: "aiUsage.read", update: "aiUsage.configure" },
  },
  staffLine: {
    route: "/staff-line",
    section: "admin",
    scope: "ORG",
    cells: { read: "staffLine.read", update: "staffLine.manage" },
  },
  accessAdministration: {
    route: "/access",
    section: "admin",
    scope: "ORG",
    modules: [
      "convex/authorization/roles.ts",
      "convex/authorization/members.ts",
      "convex/authorization/reach.ts",
      hr("payViews"),
    ],
    cells: { read: "access.roles.read", update: "access.roles.manage" },
  },
} as const satisfies Readonly<Record<string, FeatureRow>>;

export type FeatureKey = keyof typeof FEATURE_REGISTRY;
type Cells<F extends FeatureKey> = (typeof FEATURE_REGISTRY)[F]["cells"];
/** The actions a feature offers, such as `"read"` or `"activate"`. */
export type FeatureAction<F extends FeatureKey> = keyof Cells<F> & string;
type CodeOf<Cell> = Cell extends { readonly code: infer Code extends string }
  ? Code
  : Cell & string;

export const STANDARD_ACTIONS = ["read", "create", "update", "delete"] as const;
/** One grid cell, flattened for lookups. */
export interface FeatureCell {
  readonly featureKey: FeatureKey;
  readonly action: string;
  readonly code: string;
  readonly scope: FeatureScope;
  /** Set on Delete cells only. */
  readonly deleteMode?: DeleteMode;
  /** The Read this write cell needs saved with it (Q7), if the row has one. */
  readonly readCode?: string;
  readonly alsoGates: readonly string[];
}

export const FEATURE_KEYS = Object.keys(FEATURE_REGISTRY) as FeatureKey[];

export const FEATURE_CELLS: readonly FeatureCell[] = FEATURE_KEYS.flatMap(
  (featureKey) => {
    const row: FeatureRow = FEATURE_REGISTRY[featureKey];
    const readCode = row.cells.read ?? row.borrowedRead;
    return Object.entries(row.cells).flatMap(([action, cell]) => {
      if (cell === undefined) return [];
      const code = typeof cell === "string" ? cell : cell.code;
      return [
        {
          featureKey,
          action,
          code,
          scope: row.scope,
          ...(typeof cell === "string" ? {} : { deleteMode: cell.mode }),
          ...(action === "read" || readCode === undefined ? {} : { readCode }),
          alsoGates: row.alsoGates?.[action] ?? [],
        },
      ];
    });
  },
);

export const CELL_BY_CODE: ReadonlyMap<string, FeatureCell> = new Map(
  FEATURE_CELLS.map((cell) => [cell.code, cell]),
);

/** Every tenant code, as handlers and `useCan` name it: `CODE.buildings.activate`. */
export const CODE = Object.fromEntries(
  FEATURE_KEYS.map((key) => [
    key,
    Object.fromEntries(
      FEATURE_CELLS.filter((cell) => cell.featureKey === key).map((cell) => [
        cell.action,
        cell.code,
      ]),
    ),
  ]),
) as {
  readonly [F in FeatureKey]: {
    readonly [A in FeatureAction<F>]: CodeOf<Cells<F>[A]>;
  };
};

export const isTenantCode = (code: string) => CELL_BY_CODE.has(code);

/**
 * Permanent Delete, Access administration, payroll and private employee
 * details need a second admin (Q4).
 */
export const SENSITIVE_PERMISSION_CODES: ReadonlySet<string> = new Set([
  CODE.accessAdministration.update,
  ...Object.values(CODE.hrPayroll),
  ...Object.values(CODE.hrPrivate),
  ...FEATURE_CELLS.filter((cell) => cell.deleteMode === "permanent").map(
    (cell) => cell.code,
  ),
]);

export function sensitiveCodesAmong(codes: Iterable<string>): string[] {
  return [...new Set(codes)].filter((code) =>
    SENSITIVE_PERMISSION_CODES.has(code),
  );
}

export type RoleCellSelectionProblem =
  | { readonly code: string; readonly problem: "UNKNOWN_CODE" }
  | { readonly code: string; readonly problem: "PLATFORM_CODE" }
  | { readonly code: string; readonly problem: "DUPLICATE_CODE" }
  | {
      readonly code: string;
      readonly problem: "READ_REQUIRED";
      readonly readCode: string;
    };

/**
 * Checks a role's full cell selection before it is saved. Refuses PLATFORM
 * and unknown codes, cells the registry does not offer (such as Delete on
 * Purchase requests), duplicates, and write cells saved without their row's
 * Read (Q7). An empty result means the selection may be saved.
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
    if (code.startsWith("platform.")) {
      problems.push({ code, problem: "PLATFORM_CODE" });
    } else if (!CELL_BY_CODE.has(code)) {
      problems.push({ code, problem: "UNKNOWN_CODE" });
    }
  }
  for (const code of selected) {
    const readCode = CELL_BY_CODE.get(code)?.readCode;
    if (readCode !== undefined && !selected.has(readCode)) {
      problems.push({ code, problem: "READ_REQUIRED", readCode });
    }
  }
  return problems;
}

for (const cell of FEATURE_CELLS) {
  if (CELL_BY_CODE.get(cell.code) !== cell) {
    throw new Error(`Permission ${cell.code} sits in more than one cell.`);
  }
  if ((cell.deleteMode !== undefined) !== (cell.action === "delete")) {
    throw new Error(`Only a Delete cell has a Delete mode: ${cell.code}.`);
  }
}
