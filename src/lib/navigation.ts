import {
  NAVIGATION_PERMISSION,
  PROCUREMENT_PERMISSION,
} from "../../convex/model/authorization/navigationPermissions";
import { CODE } from "../../convex/model/authorization/featureRegistry";
import type { CustomerWorkspaceUrlState } from "./customerWorkspaceUrl";
import { MODULE_ENTRY_PERMISSION } from "../../convex/model/home/quickMenu";
import { isIsoDate } from "../../convex/model/hr/calendar";
import {
  HR_CODES,
  HR_DESTINATIONS,
  HR_ROUTES,
  hrDayPath,
  hrPeriodPath,
  type HrPageKey,
} from "./navigationHr";
import {
  PURCHASING_QUEUES,
  PURCHASING_SETTINGS_PERMISSIONS,
  PURCHASING_VIEWS,
  type PurchasingView,
} from "../../convex/model/procurement/queues";

export type { PurchasingView } from "../../convex/model/procurement/queues";
export {
  HR_CODES,
  HR_ROOT,
  HR_SETTINGS_CODES,
  hrDayPath,
  hrPeriodPath,
  isHrPath,
} from "./navigationHr";
import {
  SETTINGS_SECTIONS,
  type EmployeeFocus,
  type PageKey,
  type SettingsSection,
} from "../../convex/model/search/intent";

export interface NavigationItem {
  /** The entry's name in the registry, whatever page it opens. */
  readonly key: string;
  readonly href: string;
  /** Other pages that belong to this entry: it is the current one there too. */
  readonly covers?: readonly string[];

  readonly labelKey: string;
  /** A shorter name for the menu, where the module's heading names the area. */
  readonly menuLabelKey?: string;
  /** The bottom bar's name, when it is not the entry's own. */
  readonly barKey?: string;
  /** The module's entry permission, needed whatever `permissionMode` says. */
  readonly entryCode?: string;
  readonly permissionCodes: readonly string[];
  readonly permissionMode?: "ALL" | "ANY";
}

export interface NavigationSection {
  readonly labelKey: string;
  readonly items: readonly NavigationItem[];
}

export const ROUTES = Object.freeze({
  dashboard: "/dashboard",
  access: "/access",
  aiUsage: "/ai-usage",
  staffLine: "/staff-line",
  myLine: "/my-line",
  lineLink: "/line/link",
  storageMap: "/storage-map",
  storageLocations: "/master-data/storage-layouts/locations",
  customers: "/master-data/customers",
  customerReview: "/master-data/customers/review",
  customerLine: "/master-data/customers/line",
  finishedGoods: "/finished-goods",
  jobScan: "/finished-goods/scan",
  jobScanRecords: "/finished-goods/scan/records",
  inventoryDashboard: "/finished-goods/dashboard",
  setup: "/setup",
  signIn: "/sign-in",
  ...HR_ROUTES,
  purchasing: "/purchasing",
  purchasingNewRequest: "/purchasing/requests/new",
  purchasingSettings: "/purchasing/settings",
});

/**
 * Organization-record pages whose own queries authorize them. They need a
 * signed-in member, never the warehouse workspace, so a refused or failing
 * warehouse read must not replace them.
 */
const ORGANIZATION_RECORD_PATHS: readonly string[] = Object.freeze([
  ROUTES.customers,
  ROUTES.access,
  ROUTES.staffLine,
  ROUTES.myLine,
]);

const localeFree = (pathname: string) =>
  pathname.replace(/^\/(?:th|en)(?=\/|$)/u, "") || "/";

/** True for an organization-record page; accepts a path with or without its locale. */
export function isOrganizationRecordPath(pathname: string): boolean {
  const path = localeFree(pathname);
  return ORGANIZATION_RECORD_PATHS.some((root) => isActivePath(path, root));
}

/**
 * Shell behavior only: pages that never need a selected warehouse, so a
 * failing warehouse read must not replace them. Purchasing is listed here
 * and not in ORGANIZATION_RECORD_PATHS, which also relaxes the module entry
 * grant of navigation checks; Purchasing authorizes entry by its own
 * entitlement and grants.
 */
export function isOrganizationScopedPath(pathname: string): boolean {
  return (
    isOrganizationRecordPath(pathname) ||
    isActivePath(localeFree(pathname), ROUTES.purchasing)
  );
}

/**
 * Pages that need the warehouse workspace. Customer pages are organization
 * records gated by their own grants, so they are deliberately not listed.
 */
export const PLANNER_PATHS: readonly string[] = Object.freeze([
  ROUTES.storageMap,
  ROUTES.storageLocations,
  ROUTES.finishedGoods,
]);

export function isPlannerPath(pathname: string): boolean {
  const path = localeFree(pathname);
  return PLANNER_PATHS.some((root) => isActivePath(path, root));
}

/** Home, which leads the menu and belongs to no module. */
export const HOME_ITEM = {
  key: "home",
  href: ROUTES.dashboard,
  labelKey: "home",
  permissionCodes: [],
} as const satisfies NavigationItem;

/* Destination registry ----------------------------------------------------
 *
 * One source for the sidebar menu, global search and AI navigation. Static
 * destinations carry their route, labels (Navigation namespace), Thai and
 * English aliases and required permissions. Record destinations are typed
 * targets whose URLs are built here from validated parameters only, so no
 * search result or model answer can supply a URL of its own. Locale prefixes
 * are added by the next-intl router, never by these builders.
 */

export type StaticDestinationKey =
  | "admin.access"
  | "admin.aiUsage"
  | "admin.staffLine"
  | "planner.inventoryDashboard"
  | "planner.customerReview"
  | "planner.customerLine"
  | HrPageKey
  | PageKey
  | `hr.settings.${SettingsSection}`
  | "hr.task.clock"
  | "hr.task.correction"
  | "hr.task.reviewDay"
  | "hr.task.editSchedule"
  | "hr.task.exportPeriod";

export interface StaticDestination {
  readonly key: StaticDestinationKey;
  /** PAGE: menu-level page; SECTION: part of a page; TASK: a job to do there. */
  readonly kind: "PAGE" | "SECTION" | "TASK";
  readonly module: "planner" | "hr" | "admin";
  readonly href: string;
  readonly labelKey: string;
  /** See `NavigationItem`. */
  readonly menuLabelKey?: string;
  readonly covers?: readonly string[];
  /** Breadcrumb parent; the module section label precedes it. */
  readonly parent?: StaticDestinationKey;
  readonly aliases: readonly string[];
  readonly permissionCodes: readonly string[];
  readonly permissionMode?: "ALL" | "ANY";
  /** Shown in the sidebar, in this order within its module. */
  readonly menu?: boolean;
  /** A task that still needs a record or date before it can open one. */
  readonly needs?: "DATE" | "EMPLOYEE_DATE" | "EMPLOYEE" | "DATE_RANGE";
}

const STORAGE_READ = [NAVIGATION_PERMISSION.storageLayouts];
const CUSTOMER_READ = [NAVIGATION_PERMISSION.customers];
// The create form also reads customers (code suggestion, duplicate check).
const CUSTOMER_MANAGE = [
  NAVIGATION_PERMISSION.customers,
  NAVIGATION_PERMISSION.customerManage,
];

export const STATIC_DESTINATIONS: readonly StaticDestination[] = Object.freeze([
  {
    key: "planner.storageMap",
    kind: "PAGE",
    module: "planner",
    href: ROUTES.storageMap,
    labelKey: "storageMap",
    aliases: [
      "แผนผังคลัง",
      "แผนที่คลัง",
      "ผังคลัง",
      "อาคาร",
      "ชั้น",
      "ย้ายพาเลท",
      "ตรวจนับ",
      "ส่งสินค้า",
      "รับสินค้าเข้า",
      "storage map",
      "3d map",
      "warehouse map",
      "building",
      "floor",
      "layout",
      "stock",
      "move pallets",
      "shipments",
      "deliveries",
      "stock count",
    ],
    permissionCodes: STORAGE_READ,
    menu: true,
  },
  {
    key: "planner.finishedGoods",
    kind: "PAGE",
    module: "planner",
    href: ROUTES.finishedGoods,
    labelKey: "finishedGoods",
    aliases: [
      "สินค้าสำเร็จรูป",
      "สินค้า",
      "พาเลท",
      "ล็อต",
      "finished goods",
      "products",
      "pallets",
      "batches",
      "fg",
    ],
    permissionCodes: STORAGE_READ,
    menu: true,
  },
  {
    key: "planner.newProduct",
    kind: "TASK",
    module: "planner",
    href: `${ROUTES.finishedGoods}/new`,
    labelKey: "newProduct",
    parent: "planner.finishedGoods",
    aliases: [
      "เพิ่มสินค้า",
      "สร้างสินค้า",
      "สินค้าใหม่",
      "new product",
      "add product",
      "create finished good",
    ],
    permissionCodes: [NAVIGATION_PERMISSION.finishedGoodsOperations],
  },
  {
    key: "planner.jobScan",
    kind: "PAGE",
    module: "planner",
    href: ROUTES.jobScan,
    labelKey: "jobScan",
    aliases: [
      "สแกน",
      "สแกนใบงาน",
      "ใบสั่งงาน",
      "ถ่ายรูปใบงาน",
      "scan",
      "job ticket",
      "ocr",
    ],
    permissionCodes: STORAGE_READ,
    menu: true,
  },
  {
    key: "planner.jobScanRecords",
    kind: "PAGE",
    module: "planner",
    href: ROUTES.jobScanRecords,
    labelKey: "jobScanRecords",
    aliases: [
      "รายการสแกน",
      "ประวัติสแกน",
      "บันทึกสแกน",
      "scan records",
      "scanned tickets",
      "scan history",
    ],
    // Its own Read (E1.2), not Buildings Read.
    permissionCodes: [CODE.scanRecords.read],
    menu: true,
  },
  {
    key: "planner.inventoryDashboard",
    kind: "PAGE",
    module: "planner",
    href: ROUTES.inventoryDashboard,
    labelKey: "inventoryDashboard",
    aliases: [
      "แดชบอร์ด",
      "แดชบอร์ดสินค้าคงคลัง",
      "งานเลยกำหนด",
      "สินค้าค้างนาน",
      "พื้นที่ว่าง",
      "inventory dashboard",
      "late jobs",
      "old stock",
      "space used",
      "warehouse stats",
    ],
    permissionCodes: [CODE.inventoryDashboard.read],
    menu: true,
  },
  {
    key: "planner.storageLocations",
    kind: "PAGE",
    module: "planner",
    href: ROUTES.storageLocations,
    labelKey: "storageLocations",
    aliases: ["จุดจัดเก็บ", "locations", "location list", "storage spots"],
    permissionCodes: STORAGE_READ,
    menu: true,
  },
  {
    key: "planner.customers",
    kind: "PAGE",
    module: "planner",
    href: ROUTES.customers,
    labelKey: "customers",
    aliases: [
      "ลูกค้า",
      "รายชื่อลูกค้า",
      "ผู้ซื้อ",
      "customers",
      "customer list",
      "clients",
    ],
    permissionCodes: CUSTOMER_READ,
    menu: true,
  },
  {
    key: "planner.customerReview",
    kind: "PAGE",
    module: "planner",
    href: ROUTES.customerReview,
    labelKey: "customerReview",
    parent: "planner.customers",
    aliases: [
      "ลูกค้าที่ต้องตรวจ",
      "จับคู่ลูกค้า",
      "customers to check",
      "unmatched customers",
    ],
    permissionCodes: CUSTOMER_READ,
    menu: true,
  },
  {
    key: "planner.customerLine",
    kind: "PAGE",
    module: "planner",
    href: ROUTES.customerLine,
    labelKey: "customerLine",
    parent: "planner.customers",
    aliases: ["LINE ลูกค้า", "ไลน์ลูกค้า", "customer LINE", "LINE groups"],
    permissionCodes: [CODE.customerLine.read, ...CUSTOMER_READ],
    menu: true,
  },
  {
    key: "planner.newCustomer",
    kind: "TASK",
    module: "planner",
    href: `${ROUTES.customers}/new`,
    labelKey: "newCustomer",
    parent: "planner.customers",
    aliases: [
      "เพิ่มลูกค้า",
      "สร้างลูกค้า",
      "ลูกค้าใหม่",
      "new customer",
      "add customer",
    ],
    permissionCodes: CUSTOMER_MANAGE,
  },
  {
    key: "planner.setup",
    kind: "PAGE",
    module: "planner",
    href: ROUTES.setup,
    labelKey: "setupChecklist",
    aliases: [
      "ตั้งค่าระบบ",
      "การตั้งค่าเริ่มต้น",
      "setup",
      "configuration",
      "checklist",
    ],
    permissionCodes: STORAGE_READ,
  },
  ...HR_DESTINATIONS,
  {
    key: "admin.access",
    kind: "PAGE",
    module: "admin",
    href: ROUTES.access,
    labelKey: "access",
    aliases: [
      "access",
      "roles",
      "permissions",
      "role management",
      "บทบาท",
      "สิทธิ์",
      "จัดการสิทธิ์",
    ],
    permissionCodes: [CODE.accessAdministration.read],
    menu: true,
  },
  {
    key: "admin.aiUsage",
    kind: "PAGE",
    module: "admin",
    href: ROUTES.aiUsage,
    labelKey: "aiUsage",
    aliases: ["AI usage", "AI cost", "ค่า AI", "ต้นทุน AI", "การใช้งาน AI"],
    permissionCodes: [NAVIGATION_PERMISSION.aiUsage],
    menu: true,
  },
  {
    key: "admin.staffLine",
    kind: "PAGE",
    module: "admin",
    href: ROUTES.staffLine,
    labelKey: "staffLine",
    aliases: ["staff LINE", "LINE OA", "LINE พนักงาน", "ไลน์พนักงาน"],
    permissionCodes: [CODE.staffLine.read], // granted only with the entitlement
    menu: true,
  },
] satisfies readonly StaticDestination[]);

const DESTINATION_BY_KEY: ReadonlyMap<StaticDestinationKey, StaticDestination> =
  new Map(STATIC_DESTINATIONS.map((entry) => [entry.key, entry]));

export function staticDestination(
  key: StaticDestinationKey,
): StaticDestination {
  return DESTINATION_BY_KEY.get(key)!;
}

/** Navigation label keys from the module down to the destination itself. */
export function destinationTrail(key: StaticDestinationKey): readonly string[] {
  const trail: string[] = [];
  for (
    let entry: StaticDestination | undefined = staticDestination(key);
    entry !== undefined;
    entry =
      entry.parent === undefined
        ? undefined
        : DESTINATION_BY_KEY.get(entry.parent)
  )
    trail.unshift(entry.labelKey);
  const section = (
    {
      hr: "sectionHr",
      planner: "sectionPlanner",
      admin: "sectionAdmin",
    } as const
  )[staticDestination(key).module];
  return [section, ...trail];
}

/**
 * The module's entry permission, which its destinations need beside their
 * own. Organization records are gated by their own grants alone.
 */
const entryCodeOf = (entry: StaticDestination): string | undefined =>
  isOrganizationRecordPath(entry.href)
    ? undefined
    : MODULE_ENTRY_PERMISSION[entry.module];

const menuItems = (module: StaticDestination["module"]): NavigationItem[] =>
  STATIC_DESTINATIONS.filter(
    (entry) => entry.module === module && entry.menu === true,
  ).map((entry) => {
    const entryCode = entryCodeOf(entry);
    return {
      key: entry.key,
      href: entry.href,
      labelKey: entry.labelKey,
      permissionCodes: entry.permissionCodes,
      ...(entryCode === undefined ? {} : { entryCode }),
      ...(entry.covers === undefined ? {} : { covers: entry.covers }),
      ...(entry.menuLabelKey === undefined
        ? {}
        : { menuLabelKey: entry.menuLabelKey }),
      ...(entry.permissionMode === undefined
        ? {}
        : { permissionMode: entry.permissionMode }),
    };
  });

export const DESKTOP_NAVIGATION: readonly NavigationSection[] = Object.freeze([
  { labelKey: "sectionPlanner", items: menuItems("planner") },
  { labelKey: "sectionHr", items: menuItems("hr") },
  { labelKey: "sectionAdmin", items: menuItems("admin") },
]);

/* Typed record destinations ---------------------------------------------- */

export type DayFocus = "correction";
export type ReviewFocus = "decision";
type PeriodFocus = "export";
export type ReviewTab = "OPEN" | "CERTIFIED";

export type DestinationTarget =
  | { readonly key: StaticDestinationKey }
  | {
      readonly key: "hr.selfDay";
      readonly date: string;
      readonly focus?: DayFocus;
    }
  | {
      readonly key: "hr.reviewDay";
      readonly employeeId: string;
      readonly date: string;
      readonly focus?: ReviewFocus;
    }
  | {
      readonly key: "hr.employeeEdit";
      readonly employeeId: string;
      readonly focus?: EmployeeFocus;
    }
  | {
      readonly key: "hr.period";
      readonly periodId: string;
      readonly version?: number;
      readonly focus?: PeriodFocus;
    };

/** Stable DOM ids of deep-link focus targets; each page renders its own. */
export const FOCUS_TARGET_IDS = Object.freeze({
  correction: "hr-focus-correction",
  decision: "hr-focus-decision",
  schedule: "hr-focus-schedule",
  details: "hr-focus-details",
  export: "hr-focus-export",
  holidays: "hr-settings-holidays",
  access: "hr-settings-access",
  policy: "hr-settings-policy",
  company: "hr-settings-company",
  branches: "hr-settings-branches",
  organization: "hr-settings-organization",
} as const);

/**
 * A record identifier safe to place in a URL. The server still resolves it
 * through the tenant boundary; this only refuses shapes no ID can have.
 */
const isRecordId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_;-]{1,64}$/.test(value);

const isVersion = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isSafeInteger(value) &&
  value >= 1 &&
  value <= 100_000;

/** The permission a typed destination's page requires. */
function targetPermissions(target: DestinationTarget): readonly string[] {
  switch (target.key) {
    case "hr.selfDay":
      return [HR_CODES.self];
    case "hr.reviewDay":
      return [HR_CODES.review];
    case "hr.employeeEdit":
      return [HR_CODES.peopleRead];
    case "hr.period":
      return target.focus === "export" ? [HR_CODES.export] : [];
    default:
      return staticDestination(target.key).permissionCodes;
  }
}

/** Recheck the module, page and parent page grants at the point of dispatch. */
export function canOpenTarget(
  target: DestinationTarget,
  granted: readonly string[],
): boolean {
  const entry = DESTINATION_BY_KEY.get(target.key as StaticDestinationKey);
  if (entry) {
    const entryCode = entryCodeOf(entry);
    return (
      (entryCode === undefined || granted.includes(entryCode)) &&
      hasNavigationPermission(
        entry.permissionCodes,
        granted,
        entry.permissionMode,
      ) &&
      (!entry.parent || canOpenTarget({ key: entry.parent }, granted))
    );
  }
  return (
    granted.includes(HR_CODES.self) &&
    (target.key !== "hr.period" ||
      canOpenTarget({ key: "hr.periods" }, granted)) &&
    hasNavigationPermission(targetPermissions(target), granted)
  );
}

/** The locale-free URL of a destination, or null when a parameter is invalid. */
export function destinationHref(target: DestinationTarget): string | null {
  const query = (entries: Record<string, string | undefined>) => {
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries(entries))
      if (value !== undefined) params.set(name, value);
    const text = params.toString();
    return text === "" ? "" : `?${text}`;
  };
  switch (target.key) {
    case "hr.selfDay":
      return isIsoDate(target.date)
        ? `${hrDayPath(target.date)}${query({ focus: target.focus })}`
        : null;
    case "hr.reviewDay":
      return isRecordId(target.employeeId) && isIsoDate(target.date)
        ? hrReviewPath({
            employeeId: target.employeeId,
            date: target.date,
            ...(target.focus === undefined ? {} : { focus: target.focus }),
          })
        : null;
    case "hr.employeeEdit":
      return isRecordId(target.employeeId)
        ? `${ROUTES.hrEmployees}${query({
            employee: target.employeeId,
            mode: "edit",
            focus: target.focus,
          })}`
        : null;
    case "hr.period":
      if (
        !isRecordId(target.periodId) ||
        (target.version !== undefined && !isVersion(target.version))
      )
        return null;
      return `${hrPeriodPath(target.periodId)}${query({
        version:
          target.version === undefined ? undefined : String(target.version),
        focus: target.focus,
      })}`;
    default:
      return DESTINATION_BY_KEY.get(target.key)?.href ?? null;
  }
}

/** The Review URL for a selection, tab and focus (all optional). */
export function hrReviewPath(
  state: {
    readonly employeeId?: string;
    readonly date?: string;
    readonly tab?: ReviewTab;
    readonly focus?: ReviewFocus;
  } = {},
): string {
  const params = new URLSearchParams();
  if (state.employeeId !== undefined && state.date !== undefined) {
    params.set("employee", state.employeeId);
    params.set("date", state.date);
  }
  if (state.tab === "CERTIFIED") params.set("tab", "certified");
  if (state.focus !== undefined) params.set("focus", state.focus);
  const text = params.toString();
  return text === "" ? ROUTES.hrReview : `${ROUTES.hrReview}?${text}`;
}

interface ParamReader {
  get(name: string): string | null;
}

export interface ReviewUrlState {
  readonly selection?: { readonly employeeId: string; readonly date: string };
  readonly tab?: ReviewTab;
  readonly focus?: ReviewFocus;
  /** A selection was present but malformed; the page says so. */
  readonly invalid: boolean;
}

export function readReviewUrl(params: ParamReader): ReviewUrlState {
  const employeeId = params.get("employee");
  const date = params.get("date");
  const tab = params.get("tab");
  const present = employeeId !== null || date !== null;
  const valid = isRecordId(employeeId) && isIsoDate(date);
  return {
    ...(valid ? { selection: { employeeId, date: date as string } } : {}),
    ...(tab === "certified"
      ? { tab: "CERTIFIED" as const }
      : tab === "open"
        ? { tab: "OPEN" as const }
        : {}),
    ...(valid && params.get("focus") === "decision"
      ? { focus: "decision" as const }
      : {}),
    invalid: present && !valid,
  };
}

export type EmployeesUrlState =
  | { readonly mode: "LIST"; readonly invalid: boolean }
  | { readonly mode: "NEW" }
  | {
      readonly mode: "EDIT";
      readonly employeeId: string;
      readonly focus?: EmployeeFocus;
    };

export function readEmployeesUrl(params: ParamReader): EmployeesUrlState {
  const mode = params.get("mode");
  if (mode === "new") return { mode: "NEW" };
  const employeeId = params.get("employee");
  if (mode === "edit" && isRecordId(employeeId)) {
    const focus = params.get("focus");
    return {
      mode: "EDIT",
      employeeId,
      ...(focus === "schedule" || focus === "details" ? { focus } : {}),
    };
  }
  return { mode: "LIST", invalid: mode !== null || employeeId !== null };
}

export interface PeriodUrlState {
  readonly version?: number;
  readonly focus?: PeriodFocus;
  readonly invalidVersion: boolean;
}

export function readPeriodUrl(params: ParamReader): PeriodUrlState {
  const raw = params.get("version");
  const version = raw !== null && /^\d{1,6}$/.test(raw) ? Number(raw) : null;
  return {
    ...(version !== null && isVersion(version) ? { version } : {}),
    ...(params.get("focus") === "export" ? { focus: "export" as const } : {}),
    invalidVersion: raw !== null && (version === null || !isVersion(version)),
  };
}

/**
 * Settings panels reachable by `?section=`. The organization panels are
 * deep-linkable but not (yet) search intents, so they extend the AI-search
 * section list here rather than in the shared search contract.
 */
const HR_SETTINGS_PANELS = [
  ...SETTINGS_SECTIONS,
  "company",
  "branches",
  "organization",
] as const;
export type HrSettingsPanel = (typeof HR_SETTINGS_PANELS)[number];

export function readSettingsSection(
  params: ParamReader,
): HrSettingsPanel | null {
  const section = params.get("section");
  return (HR_SETTINGS_PANELS as readonly string[]).includes(section ?? "")
    ? (section as HrSettingsPanel)
    : null;
}

export const readDayFocus = (params: ParamReader): DayFocus | null =>
  params.get("focus") === "correction" ? "correction" : null;

export const customerPath = (customerId: string): string =>
  `${ROUTES.customers}/${encodeURIComponent(customerId)}`;

export const purchaseRequestPath = (
  purchaseRequestId: string,
  submitError?: string,
): string =>
  `${ROUTES.purchasing}/requests/${encodeURIComponent(purchaseRequestId)}${submitError ? `?submitError=${encodeURIComponent(submitError)}` : ""}`;

/** A new request prefilled from one of the requester's own requests. */
export const purchaseRequestCopyPath = (purchaseRequestId: string): string =>
  `${ROUTES.purchasingNewRequest}?copyFrom=${encodeURIComponent(purchaseRequestId)}`;

export const purchaseOrderPath = (
  orderId: string,
  view?: "orders" | "receiving" | "finance" | "exceptions",
): string =>
  `${ROUTES.purchasing}/orders/${encodeURIComponent(orderId)}${view === undefined ? "" : `?view=${view}`}`;

/**
 * The Purchasing hub queue: the requester's, the approver's, the buyer's
 * orders and receipt exceptions, the receiver's, or Finance's.
 */
export const purchasingViewPath = (view: PurchasingView): string =>
  view === "mine" ? ROUTES.purchasing : `${ROUTES.purchasing}?view=${view}`;

export function purchasingQueueItem(view: PurchasingView) {
  const { labelKey, permissions } = PURCHASING_QUEUES[view];
  return {
    key: `purchasing.${view}`,
    href: purchasingViewPath(view),
    labelKey,
    permissionCodes: permissions,
    permissionMode: "ANY",
  } as const satisfies NavigationItem;
}

export const PURCHASING_NAVIGATION = {
  labelKey: "sectionPurchasing",
  items: PURCHASING_VIEWS.map(purchasingQueueItem),
} as const satisfies NavigationSection;

export const PURCHASING_SETTINGS_ITEM = {
  key: "purchasing.settings",
  href: ROUTES.purchasingSettings,
  labelKey: "purchasingSettings",
  permissionCodes: PURCHASING_SETTINGS_PERMISSIONS,
  permissionMode: "ANY",
} as const satisfies NavigationItem;

export const PURCHASING_NEW_REQUEST_ITEM = {
  key: "purchasing.newRequest",
  href: ROUTES.purchasingNewRequest,
  labelKey: "purchasingNewRequest",
  permissionCodes: [PROCUREMENT_PERMISSION.requestOwn],
} as const satisfies NavigationItem;

export const customerEditPath = (customerId: string): string =>
  `${customerPath(customerId)}/edit`;

export {
  readCustomerWorkspaceUrl,
  type CustomerWorkspaceJobFilter,
  type CustomerWorkspaceSection,
  type CustomerWorkspaceUrlState,
} from "./customerWorkspaceUrl";

/** Defaults (overview, all warehouses, all jobs) are omitted. */
export function customerWorkspacePath(
  customerId: string,
  state: Partial<CustomerWorkspaceUrlState> = {},
): string {
  const params = new URLSearchParams();
  if (state.section && state.section !== "overview")
    params.set("section", state.section);
  if (state.warehouse && state.warehouse !== "all")
    params.set("warehouse", state.warehouse);
  if (state.section === "jobs" && state.filter && state.filter !== "all")
    params.set("filter", state.filter);
  const query = params.toString();
  return query
    ? `${customerPath(customerId)}?${query}`
    : customerPath(customerId);
}

export function finishedGoodsAtLocationPath(
  warehouseId: string,
  location: {
    readonly locationId: string;
    readonly code: string;
    readonly supportPositionId?: string;
  },
): string {
  const query = new URLSearchParams({
    fg: JSON.stringify({
      tab: "pallets",
      location: {
        warehouseId,
        locationId: location.locationId,
        code: location.code,
        ...(location.supportPositionId
          ? { supportPositionId: location.supportPositionId }
          : {}),
      },
    }),
  });
  return `${ROUTES.finishedGoods}?${query}`;
}

/** An explicit All view bypasses the default Needs location filter. */
export function jobScanRecordsPath(options?: {
  readonly warehouseId: string;
  readonly search: string;
  readonly locationId?: string;
}): string {
  const query = new URLSearchParams({
    scans: JSON.stringify({
      filter: "ALL",
      search: options?.search.slice(0, 200) ?? "",
      ...(options?.locationId ? { locationId: options.locationId } : {}),
    }),
  });
  if (options) query.set("warehouseId", options.warehouseId);
  return `${ROUTES.jobScanRecords}?${query}`;
}

/** Saved job records searched by ticket number in the job's warehouse. */
export const jobScanRecordSearchPath = (
  warehouseId: string,
  factoryOrder: string,
): string => jobScanRecordsPath({ warehouseId, search: factoryOrder });

/** The job scan page with a customer context (workspace-contract.md § Scan). */
export const customerJobScanPath = (
  customerId: string,
  warehouseId?: string,
): string => {
  const query = new URLSearchParams({ customer: customerId });
  if (warehouseId) query.set("warehouseId", warehouseId);
  return `${ROUTES.jobScan}?${query}`;
};

export const customerNewPath = (options?: {
  readonly prefill?: string;
}): string => {
  const token = options?.prefill?.trim();
  return token && /^[A-Za-z0-9_-]{8,64}$/.test(token)
    ? `${ROUTES.customers}/new?prefill=${encodeURIComponent(token)}`
    : `${ROUTES.customers}/new`;
};

export function isActivePath(pathname: string, href: string): boolean {
  if (pathname === href) return true;
  return pathname.startsWith(`${href}/`);
}

/** The most specific navigation href containing the path, so parents stay inactive on child pages. */
export function activeNavigationHref(
  pathname: string,
  hrefs: readonly string[],
): string | undefined {
  return hrefs
    .filter((href) => isActivePath(pathname, href))
    .sort((a, b) => b.length - a.length)[0];
}

/**
 * The entry a page belongs to: the most specific address, among each entry's
 * own and the ones it covers, that contains the path.
 */
export function activeNavigationItem<
  Item extends Pick<NavigationItem, "href" | "covers">,
>(pathname: string, items: readonly Item[]): Item | undefined {
  const addresses = (item: Item) => [item.href, ...(item.covers ?? [])];
  const active = activeNavigationHref(pathname, items.flatMap(addresses));
  return active === undefined
    ? undefined
    : items.find((item) => addresses(item).includes(active));
}

export function hasNavigationPermission(
  required: readonly string[] | undefined,
  granted: readonly string[],
  mode: "ALL" | "ANY" = "ALL",
): boolean {
  return matchesPermissionSet(required, new Set(granted), mode);
}

function matchesPermissionSet(
  required: readonly string[] | undefined,
  granted: ReadonlySet<string>,
  mode: "ALL" | "ANY",
): boolean {
  if (required === undefined || required.length === 0) return true;
  return mode === "ANY"
    ? required.some((permission) => granted.has(permission))
    : required.every((permission) => granted.has(permission));
}

export function visibleDesktopNavigation(
  granted: readonly string[],
): readonly NavigationSection[] {
  const permissionSet = new Set(granted);
  return DESKTOP_NAVIGATION.map((section) => ({
    ...section,
    items: section.items.filter(
      (item) =>
        (item.entryCode === undefined || permissionSet.has(item.entryCode)) &&
        matchesPermissionSet(
          item.permissionCodes,
          permissionSet,
          item.permissionMode ?? "ALL",
        ),
    ),
  })).filter((section) => section.items.length > 0);
}

export {
  batchPath,
  FG_PATH,
  measurePath,
  packageScanPath,
  palletMovePath,
  palletPath,
  palletStackPath,
  productPackingPath,
  productPath,
  storagePath,
  unitCorrectionPath,
} from "./finishedGoodsPaths";
