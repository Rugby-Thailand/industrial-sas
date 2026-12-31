import {
  isActivePath,
  isHrPath,
  ROUTES,
  type NavigationItem,
} from "./navigation";

/**
 * Each module's bottom bar on phones: which places it offers, chosen from
 * the entries the person may open. The full menu on the left has the rest.
 */
export type AppModule =
  "hr" | "warehouse" | "customers" | "purchasing" | "sales" | "admin";

/** Pages by module; Home and "My LINE" belong to none. */
const MODULE_PATHS: readonly (readonly [AppModule, readonly string[]])[] = [
  ["customers", [ROUTES.customers]],
  ["purchasing", [ROUTES.purchasing]],
  ["sales", [ROUTES.sales]],
  [
    "warehouse",
    [
      ROUTES.storageMap,
      ROUTES.finishedGoods,
      "/master-data/storage-layouts",
      ROUTES.setup,
    ],
  ],
  ["admin", [ROUTES.access, ROUTES.aiUsage, ROUTES.staffLine]],
];

/** The module a locale-free page address belongs to. */
export function moduleOf(pathname: string): AppModule | null {
  if (isHrPath(pathname)) return "hr";
  return (
    MODULE_PATHS.find(([, roots]) =>
      roots.some((root) => isActivePath(pathname, root)),
    )?.[0] ?? null
  );
}

/** The module's name in the `Navigation` copy, as the menu heads it. */
export const MODULE_LABEL_KEYS: Readonly<Record<AppModule, string>> = {
  hr: "sectionHr",
  warehouse: "sectionPlanner",
  customers: "customers",
  purchasing: "sectionPurchasing",
  sales: "sectionSales",
  admin: "sectionAdmin",
};

const MAX_PLACES = 5;
/** One place is not a choice, so a bar needs two. */
const MIN_PLACES = 2;

/**
 * HR's bar follows the job, read from what the person may open: the first
 * line whose `when` entries they all have. Somebody with a custom role gets
 * the nearest job's bar, never a place they cannot open.
 */
const HR_BARS: readonly {
  readonly when: readonly string[];
  readonly places: readonly string[];
}[] = [
  // Owner
  {
    when: ["admin.access", "hr.payroll"],
    places: [
      "hr.today",
      "hr.approvals",
      "hr.employees",
      "hr.payroll",
      "admin.access",
    ],
  },
  // HR manager
  {
    when: ["hr.periods", "hr.settings"],
    places: [
      "hr.today",
      "hr.approvals",
      "hr.employees",
      "hr.periods",
      "hr.settings",
    ],
  },
  // Payroll officer
  {
    when: ["hr.payroll"],
    places: [
      "hr.today",
      "hr.employees",
      "hr.periods",
      "hr.payroll",
      "hr.profile",
    ],
  },
  // HR officer
  {
    when: ["hr.employees"],
    places: [
      "hr.today",
      "hr.approvals",
      "hr.employees",
      "hr.shifts",
      "hr.announcements",
    ],
  },
  // Team lead
  {
    when: ["hr.team"],
    places: [
      "hr.today",
      "hr.team",
      "hr.approvals",
      "hr.requests",
      "hr.profile",
    ],
  },
  // Staff who decide for somebody else, or are named on a flow
  {
    when: ["hr.approvals"],
    places: [
      "hr.today",
      "hr.approvals",
      "hr.requests",
      "hr.payslips",
      "hr.profile",
    ],
  },
  // Staff
  {
    when: [],
    places: [
      "hr.today",
      "hr.requests",
      "hr.payslips",
      "hr.announcements",
      "hr.profile",
    ],
  },
];

/**
 * The warehouse's bar leads with pallets, which most of the work is about.
 * The dashboard is the sixth: it moves up where no sheets are scanned.
 */
const WAREHOUSE_BAR: readonly string[] = [
  "planner.palletFloor",
  "planner.palletJobs",
  "planner.storageMap",
  "planner.finishedGoods",
  "planner.jobScan",
  "planner.inventoryDashboard",
];

/** The other modules offer their first permitted entries, in menu order. */
function preferredKeys(
  module: AppModule,
  permitted: ReadonlySet<string>,
): readonly string[] {
  if (module === "warehouse") return WAREHOUSE_BAR;
  return module === "hr"
    ? HR_BARS.find(({ when }) => when.every((key) => permitted.has(key)))!
        .places
    : [];
}

const pathOf = (item: NavigationItem) => item.href.split("?", 1)[0]!;

/**
 * The bar's places for a module, from the person's permitted entries, at
 * most five. Free places go to the module's other entries, in menu order.
 * None when only one place would be left.
 */
export function modulePlaces(
  module: AppModule,
  permitted: readonly NavigationItem[],
): readonly NavigationItem[] {
  const preferred = preferredKeys(
    module,
    new Set(permitted.map((item) => item.key)),
  ).flatMap((key) => permitted.filter((item) => item.key === key));
  const others = permitted.filter(
    (item) => moduleOf(pathOf(item)) === module && !preferred.includes(item),
  );
  const places = [...preferred, ...others].slice(0, MAX_PLACES);
  return places.length < MIN_PLACES ? [] : places;
}
