import {
  HR_PERMISSION,
  NAVIGATION_PERMISSION,
  PROCUREMENT_PERMISSION,
} from "../../convex/model/authorization/navigationPermissions";
import { MODULE_ENTRY_PERMISSION } from "../../convex/model/home/quickMenu";
import { isIsoDate } from "../../convex/model/hr/calendar";
import {
  PURCHASING_QUEUES,
  PURCHASING_SETTINGS_PERMISSIONS,
  PURCHASING_VIEWS,
  type PurchasingView,
} from "../../convex/model/procurement/queues";

export type { PurchasingView } from "../../convex/model/procurement/queues";
import {
  SETTINGS_SECTIONS,
  type EmployeeFocus,
  type PageKey,
  type SettingsSection,
} from "../../convex/model/search/intent";

export const HR_CODES = Object.freeze({
  self: HR_PERMISSION.selfAccess,
  review: HR_PERMISSION.teamReview,
  admin: HR_PERMISSION.adminManage,
  close: HR_PERMISSION.periodClose,
  export: HR_PERMISSION.periodExport,
} as const);

export interface NavigationItem {
  readonly href: string;

  readonly labelKey: string;

  readonly permissionCodes: readonly string[];
  readonly permissionMode?: "ALL" | "ANY";
}

export interface NavigationSection {
  readonly labelKey: string;
  readonly items: readonly NavigationItem[];
}

/** The HR module root; every HR page lives under it. */
export const HR_ROOT = "/hr";

/** A locale-free pathname at or below the HR module root. */
export function isHrPath(pathname: string): boolean {
  return pathname === HR_ROOT || pathname.startsWith(`${HR_ROOT}/`);
}

export const ROUTES = Object.freeze({
  dashboard: "/dashboard",
  aiUsage: "/ai-usage",
  storageLayouts: "/master-data/storage-layouts",
  storageLocations: "/master-data/storage-layouts/locations",
  customers: "/master-data/customers",
  customerReview: "/master-data/customers/review",
  customerLine: "/master-data/customers/line",
  finishedGoods: "/finished-goods",
  jobScan: "/finished-goods/scan",
  jobScanRecords: "/finished-goods/scan/records",
  setup: "/setup",
  signIn: "/sign-in",
  hrToday: "/hr/today",
  hrTime: "/hr/time",
  hrRequests: "/hr/requests",
  hrHolidays: "/hr/holidays",
  hrProfile: "/hr/profile",
  hrCustomize: "/hr/customize",
  hrLeave: "/hr/leave",
  hrLeaveReview: "/hr/leave/review",
  hrAnnouncements: "/hr/announcements",
  hrAnnouncementsManage: "/hr/announcements/manage",
  hrNotifications: "/hr/notifications",
  hrPayslips: "/hr/payslips",
  hrPayslipImport: "/hr/payslips/import",
  hrFrozenPeriods: "/hr/time/periods",
  hrReview: "/hr/review",
  hrEmployees: "/hr/employees",
  hrPeriods: "/hr/periods",
  hrSettings: "/hr/settings",
  hrShifts: "/hr/shifts",
  hrRoster: "/hr/roster",
  purchasing: "/purchasing",
  purchasingNewRequest: "/purchasing/requests/new",
  purchasingSettings: "/purchasing/settings",
});

/**
 * Organization-record pages whose own queries authorize them. They need a
 * signed-in member, never the warehouse workspace, so a refused or failing
 * warehouse read must not replace them.
 */
export const ORGANIZATION_RECORD_PATHS: readonly string[] = Object.freeze([
  ROUTES.customers,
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
  ROUTES.storageLayouts,
  ROUTES.finishedGoods,
]);

export function isPlannerPath(pathname: string): boolean {
  const path = localeFree(pathname);
  return PLANNER_PATHS.some((root) => isActivePath(path, root));
}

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
  | "admin.aiUsage"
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
const STORAGE_MANAGE = [NAVIGATION_PERMISSION.storageLayoutManage];
const CUSTOMER_READ = [NAVIGATION_PERMISSION.customers];
// The create form also reads customers (code suggestion, duplicate check).
const CUSTOMER_MANAGE = [
  NAVIGATION_PERMISSION.customers,
  NAVIGATION_PERMISSION.customerManage,
];

export const STATIC_DESTINATIONS: readonly StaticDestination[] = Object.freeze([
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
    permissionCodes: STORAGE_MANAGE,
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
    permissionCodes: STORAGE_READ,
    menu: true,
  },
  {
    key: "planner.storageLayouts",
    kind: "PAGE",
    module: "planner",
    href: ROUTES.storageLayouts,
    labelKey: "storageLayouts",
    aliases: [
      "อาคาร",
      "ชั้น",
      "ตำแหน่งจัดเก็บ",
      "ผังคลัง",
      "คลังสินค้า",
      "building",
      "floor",
      "storage",
      "layout",
      "warehouse map",
    ],
    permissionCodes: STORAGE_READ,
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
    key: "planner.newBuilding",
    kind: "TASK",
    module: "planner",
    href: `${ROUTES.storageLayouts}/new`,
    labelKey: "newBuilding",
    parent: "planner.storageLayouts",
    aliases: [
      "เพิ่มอาคาร",
      "สร้างอาคาร",
      "อาคารใหม่",
      "new building",
      "add building",
    ],
    permissionCodes: STORAGE_MANAGE,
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
  {
    key: "hr.today",
    kind: "PAGE",
    module: "hr",
    href: ROUTES.hrToday,
    labelKey: "hrToday",
    aliases: ["วันนี้", "ลงเวลาวันนี้", "today", "attendance today"],
    permissionCodes: [HR_CODES.self],
    menu: true,
  },
  {
    key: "hr.task.clock",
    kind: "TASK",
    module: "hr",
    href: ROUTES.hrToday,
    labelKey: "taskClock",
    parent: "hr.today",
    aliases: [
      "ลงเวลา",
      "เข้างาน",
      "ออกงาน",
      "ตอกบัตร",
      "สแกนนิ้ว",
      "clock in",
      "clock out",
      "punch",
      "check in",
      "check out",
    ],
    permissionCodes: [HR_CODES.self],
  },
  {
    key: "hr.time",
    kind: "PAGE",
    module: "hr",
    href: ROUTES.hrTime,
    labelKey: "hrTime",
    aliases: [
      "ประวัติเวลา",
      "เวลาทำงาน",
      "time history",
      "attendance history",
      "timesheet",
    ],
    permissionCodes: [HR_CODES.self],
    menu: true,
  },
  {
    key: "hr.task.correction",
    kind: "TASK",
    module: "hr",
    href: ROUTES.hrTime,
    labelKey: "taskCorrection",
    parent: "hr.time",
    aliases: [
      "แก้เวลา",
      "ขอแก้เวลา",
      "ลืมลงเวลา",
      "ลืมตอกบัตร",
      "ลืมเข้างาน",
      "ลืมออกงาน",
      "คำขอแก้เวลา",
      "correction",
      "fix time",
      "forgot to clock",
      "missed punch",
      "time correction",
    ],
    permissionCodes: [HR_CODES.self],
    needs: "DATE",
  },
  {
    key: "hr.requests",
    kind: "PAGE",
    module: "hr",
    href: ROUTES.hrRequests,
    labelKey: "hrRequests",
    aliases: [
      "คำขอของฉัน",
      "คำขอแก้ไขเวลา",
      "my requests",
      "attendance requests",
    ],
    permissionCodes: [HR_CODES.self],
    menu: true,
  },
  {
    key: "hr.holidays",
    kind: "PAGE",
    module: "hr",
    href: ROUTES.hrHolidays,
    labelKey: "hrHolidays",
    aliases: [
      "วันหยุดของฉัน",
      "วันหยุดบริษัท",
      "company holidays",
      "my holidays",
    ],
    permissionCodes: [HR_CODES.self],
    menu: true,
  },
  {
    key: "hr.leave",
    kind: "PAGE",
    module: "hr",
    href: ROUTES.hrLeave,
    labelKey: "hrLeave",
    aliases: ["leave", "การลา"],
    permissionCodes: [HR_CODES.self],
    menu: true,
  },
  {
    key: "hr.leaveReview",
    kind: "PAGE",
    module: "hr",
    href: ROUTES.hrLeaveReview,
    labelKey: "hrLeaveReview",
    aliases: ["leave review", "ตรวจคำขอลา"],
    permissionCodes: [HR_CODES.review],
    menu: true,
  },
  {
    key: "hr.announcements",
    kind: "PAGE",
    module: "hr",
    href: ROUTES.hrAnnouncements,
    labelKey: "hrAnnouncements",
    aliases: ["announcements", "ประกาศ"],
    permissionCodes: [HR_CODES.self],
    menu: true,
  },
  {
    key: "hr.announcementsManage",
    kind: "PAGE",
    module: "hr",
    href: ROUTES.hrAnnouncementsManage,
    labelKey: "hrAnnouncementsManage",
    aliases: ["manage announcements", "จัดการประกาศ"],
    permissionCodes: [HR_CODES.admin],
    menu: true,
  },
  {
    key: "hr.notifications",
    kind: "PAGE",
    module: "hr",
    href: ROUTES.hrNotifications,
    labelKey: "hrNotifications",
    aliases: ["notifications", "การแจ้งเตือน"],
    permissionCodes: [HR_CODES.self],
    menu: true,
  },
  {
    key: "hr.payslips",
    kind: "PAGE",
    module: "hr",
    href: ROUTES.hrPayslips,
    labelKey: "hrPayslips",
    aliases: ["payslips", "สลิปเงินเดือน"],
    permissionCodes: [HR_CODES.self],
    menu: true,
  },
  {
    key: "hr.payslipImport",
    kind: "PAGE",
    module: "hr",
    href: ROUTES.hrPayslipImport,
    labelKey: "hrPayslipImport",
    aliases: ["import payslips", "นำเข้าสลิปเงินเดือน"],
    permissionCodes: [HR_CODES.admin],
    menu: true,
  },
  {
    key: "hr.frozenPeriods",
    kind: "PAGE",
    module: "hr",
    href: ROUTES.hrFrozenPeriods,
    labelKey: "hrFrozenPeriods",
    aliases: ["closed attendance periods", "งวดเวลาที่ปิดแล้ว"],
    permissionCodes: [HR_CODES.self],
    menu: false,
  },
  {
    key: "hr.profile",
    kind: "PAGE",
    module: "hr",
    href: ROUTES.hrProfile,
    labelKey: "hrProfile",
    aliases: [
      "โปรไฟล์",
      "ข้อมูลของฉัน",
      "ตารางงานของฉัน",
      "profile",
      "my schedule",
      "my shift",
    ],
    permissionCodes: [HR_CODES.self],
    menu: true,
  },
  {
    key: "hr.review",
    kind: "PAGE",
    module: "hr",
    href: ROUTES.hrReview,
    labelKey: "hrReview",
    aliases: [
      "ตรวจ",
      "ตรวจคำขอ",
      "อนุมัติเวลา",
      "รับรองเวลา",
      "ข้อยกเว้น",
      "review",
      "approve time",
      "exceptions",
      "queue",
      "certify",
    ],
    permissionCodes: [HR_CODES.review],
    menu: true,
  },
  {
    key: "hr.task.reviewDay",
    kind: "TASK",
    module: "hr",
    href: ROUTES.hrReview,
    labelKey: "taskReviewDay",
    parent: "hr.review",
    aliases: [
      "ตรวจวัน",
      "ตรวจคำขอแก้เวลา",
      "รับรองวัน",
      "review day",
      "review employee day",
      "review request",
    ],
    permissionCodes: [HR_CODES.review],
    needs: "EMPLOYEE_DATE",
  },
  {
    key: "hr.employees",
    kind: "PAGE",
    module: "hr",
    href: ROUTES.hrEmployees,
    labelKey: "hrEmployees",
    aliases: [
      "พนักงาน",
      "รายชื่อพนักงาน",
      "ทะเบียนพนักงาน",
      "employees",
      "staff",
      "people",
      "roster",
    ],
    permissionCodes: [HR_CODES.admin],
    menu: true,
  },
  {
    key: "hr.newEmployee",
    kind: "TASK",
    module: "hr",
    href: `${ROUTES.hrEmployees}?mode=new`,
    labelKey: "newEmployee",
    parent: "hr.employees",
    aliases: [
      "เพิ่มพนักงาน",
      "พนักงานใหม่",
      "add employee",
      "new employee",
      "new hire",
    ],
    permissionCodes: [HR_CODES.admin],
  },
  {
    key: "hr.task.editSchedule",
    kind: "TASK",
    module: "hr",
    href: ROUTES.hrEmployees,
    labelKey: "taskEditSchedule",
    parent: "hr.employees",
    aliases: [
      "แก้ตารางงาน",
      "ตารางงาน",
      "กะงาน",
      "เวลาเข้างาน",
      "edit schedule",
      "work schedule",
      "shift",
    ],
    permissionCodes: [HR_CODES.admin],
    needs: "EMPLOYEE",
  },
  {
    key: "hr.periods",
    kind: "PAGE",
    module: "hr",
    href: ROUTES.hrPeriods,
    labelKey: "hrPeriods",
    aliases: [
      "งวด",
      "ปิดงวด",
      "งวดเวลา",
      "periods",
      "close period",
      "pay period",
    ],
    permissionCodes: [HR_CODES.close],
    menu: true,
  },
  {
    key: "hr.task.exportPeriod",
    kind: "TASK",
    module: "hr",
    href: ROUTES.hrPeriods,
    labelKey: "taskExportPeriod",
    parent: "hr.periods",
    aliases: [
      "ส่งออก",
      "ส่งออกงวด",
      "ดาวน์โหลด",
      "csv",
      "export",
      "export period",
      "download",
    ],
    permissionCodes: [HR_CODES.close],
    needs: "DATE_RANGE",
  },
  {
    key: "hr.settings",
    kind: "PAGE",
    module: "hr",
    href: ROUTES.hrSettings,
    labelKey: "hrSettings",
    aliases: ["ตั้งค่า hr", "ตั้งค่าบุคคล", "hr settings", "settings"],
    permissionCodes: [HR_CODES.admin],
    menu: true,
  },
  {
    key: "hr.settings.holidays",
    kind: "SECTION",
    module: "hr",
    href: `${ROUTES.hrSettings}?section=holidays`,
    labelKey: "settingsHolidays",
    parent: "hr.settings",
    aliases: [
      "วันหยุด",
      "ตั้งวันหยุด",
      "วันหยุดนักขัตฤกษ์",
      "holidays",
      "holiday",
      "public holiday",
    ],
    permissionCodes: [HR_CODES.admin],
  },
  {
    key: "hr.settings.access",
    kind: "SECTION",
    module: "hr",
    href: `${ROUTES.hrSettings}?section=access`,
    labelKey: "settingsAccess",
    parent: "hr.settings",
    aliases: [
      "สิทธิ์",
      "สิทธิ์ hr",
      "หัวหน้างาน",
      "ให้สิทธิ์",
      "access",
      "permissions",
      "supervisor role",
    ],
    permissionCodes: [HR_CODES.admin],
  },
  {
    key: "hr.settings.policy",
    kind: "SECTION",
    module: "hr",
    href: `${ROUTES.hrSettings}?section=policy`,
    labelKey: "settingsPolicy",
    parent: "hr.settings",
    aliases: [
      "นโยบาย",
      "กฎการลงเวลา",
      "คอลัมน์ csv",
      "policy",
      "rules",
      "csv columns",
    ],
    permissionCodes: [HR_CODES.admin],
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

/** Warehouse and module destinations also require their module’s entry grant. */
export function effectiveDestinationPermissions(
  entry: StaticDestination,
): readonly string[] {
  const modulePermission = MODULE_ENTRY_PERMISSION[entry.module];
  return isOrganizationRecordPath(entry.href) ||
    entry.permissionCodes.includes(modulePermission)
    ? entry.permissionCodes
    : [modulePermission, ...entry.permissionCodes];
}

const menuItems = (module: StaticDestination["module"]): NavigationItem[] =>
  STATIC_DESTINATIONS.filter(
    (entry) => entry.module === module && entry.menu === true,
  ).map((entry) => ({
    href: entry.href,
    labelKey: entry.labelKey,
    permissionCodes: effectiveDestinationPermissions(entry),
    ...(entry.permissionMode === undefined
      ? {}
      : { permissionMode: entry.permissionMode }),
  }));

export const DESKTOP_NAVIGATION: readonly NavigationSection[] = Object.freeze([
  { labelKey: "sectionPlanner", items: menuItems("planner") },
  { labelKey: "sectionHr", items: menuItems("hr") },
  { labelKey: "sectionAdmin", items: menuItems("admin") },
]);

/* Typed record destinations ---------------------------------------------- */

export type DayFocus = "correction";
export type ReviewFocus = "decision";
export type PeriodFocus = "export";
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
export type FocusKey = keyof typeof FOCUS_TARGET_IDS;

/**
 * A record identifier safe to place in a URL. The server still resolves it
 * through the tenant boundary; this only refuses shapes no ID can have.
 */
export const isRecordId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_;-]{1,64}$/.test(value);

const isVersion = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isSafeInteger(value) &&
  value >= 1 &&
  value <= 100_000;

/** The permission a typed destination's page requires. */
export function targetPermissions(
  target: DestinationTarget,
): readonly string[] {
  switch (target.key) {
    case "hr.selfDay":
      return [HR_CODES.self];
    case "hr.reviewDay":
      return [HR_CODES.review];
    case "hr.employeeEdit":
      return [HR_CODES.admin];
    case "hr.period":
      return target.focus === "export"
        ? [HR_CODES.close, HR_CODES.export]
        : [HR_CODES.close];
    default:
      return staticDestination(target.key).permissionCodes;
  }
}

/** Recheck the module and page grants at the point of dispatch. */
export function canOpenTarget(
  target: DestinationTarget,
  granted: readonly string[],
): boolean {
  const entry = DESTINATION_BY_KEY.get(target.key as StaticDestinationKey);
  if (entry)
    return (
      (isOrganizationRecordPath(entry.href) ||
        granted.includes(MODULE_ENTRY_PERMISSION[entry.module])) &&
      hasNavigationPermission(
        entry.permissionCodes,
        granted,
        entry.permissionMode ?? "ALL",
      )
    );
  return (
    granted.includes(HR_CODES.self) &&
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
export const HR_SETTINGS_PANELS = [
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

export const hrDayPath = (businessDate: string) =>
  `${ROUTES.hrTime}/${encodeURIComponent(businessDate)}`;
export const hrPeriodPath = (periodId: string) =>
  `${ROUTES.hrPeriods}/${encodeURIComponent(periodId)}`;

export const storageBuildingPath = (buildingId: string): string =>
  `${ROUTES.storageLayouts}/${encodeURIComponent(buildingId)}`;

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
  href: ROUTES.purchasingSettings,
  labelKey: "purchasingSettings",
  permissionCodes: PURCHASING_SETTINGS_PERMISSIONS,
  permissionMode: "ANY",
} as const satisfies NavigationItem;

export const PURCHASING_NEW_REQUEST_ITEM = {
  href: ROUTES.purchasingNewRequest,
  labelKey: "purchasingNewRequest",
  permissionCodes: [PROCUREMENT_PERMISSION.requestOwn],
} as const satisfies NavigationItem;

export const customerEditPath = (customerId: string): string =>
  `${customerPath(customerId)}/edit`;

/** Customer workspace URL state (workspace-contract.md § URL state). */
export const CUSTOMER_WORKSPACE_SECTIONS = [
  "overview",
  "jobs",
  "products",
  "stock",
  "details",
] as const;
export type CustomerWorkspaceSection =
  (typeof CUSTOMER_WORKSPACE_SECTIONS)[number];
export type CustomerWorkspaceJobFilter = "all" | "mapped" | "unmapped";
export interface CustomerWorkspaceUrlState {
  readonly section: CustomerWorkspaceSection;
  /** A warehouse ID, or "all" permitted warehouses. */
  readonly warehouse: string;
  /** Meaningful only for the jobs section. */
  readonly filter: CustomerWorkspaceJobFilter;
}
const WAREHOUSE_SECTIONS: readonly CustomerWorkspaceSection[] = [
  "jobs",
  "products",
  "stock",
];

/**
 * Normalized workspace state. Members without warehouse data see only the
 * overview and details; the caller replaces a URL whose normalized form differs.
 */
export function readCustomerWorkspaceUrl(
  params: ParamReader,
  { canViewWarehouseData }: { readonly canViewWarehouseData: boolean },
): CustomerWorkspaceUrlState {
  const rawSection = params.get("section");
  const known = (CUSTOMER_WORKSPACE_SECTIONS as readonly string[]).includes(
    rawSection ?? "",
  )
    ? (rawSection as CustomerWorkspaceSection)
    : "overview";
  const section =
    !canViewWarehouseData && WAREHOUSE_SECTIONS.includes(known)
      ? "overview"
      : known;
  const rawWarehouse = params.get("warehouse")?.trim() ?? "";
  const warehouse =
    canViewWarehouseData && /^[A-Za-z0-9_-]{1,64}$/.test(rawWarehouse)
      ? rawWarehouse
      : "all";
  const rawFilter = params.get("filter");
  const filter =
    section === "jobs" && (rawFilter === "mapped" || rawFilter === "unmapped")
      ? rawFilter
      : "all";
  return { section, warehouse, filter };
}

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

export const storageFloorPath = (
  buildingId: string,
  floorNumber: number,
): string =>
  `${storageBuildingPath(buildingId)}?floor=${floorNumber}&editing=1`;

export const storageReviewPath = (buildingId: string): string =>
  `${storageBuildingPath(buildingId)}/review`;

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
    items: section.items.filter((item) =>
      matchesPermissionSet(
        item.permissionCodes,
        permissionSet,
        item.permissionMode ?? "ALL",
      ),
    ),
  })).filter((section) => section.items.length > 0);
}

export const FG_PATH = ROUTES.finishedGoods;
export const productPath = (id: string, warehouseId?: string) =>
  warehouseId
    ? `${FG_PATH}/products/${encodeURIComponent(id)}?warehouseId=${encodeURIComponent(warehouseId)}`
    : `${FG_PATH}/products/${encodeURIComponent(id)}`;
export const productPackingPath = (
  id: string,
  options: {
    readonly draft?: string;
    readonly warehouseId?: string;
  } = {},
) => {
  const query = new URLSearchParams();
  if (options.draft) query.set("draft", options.draft);
  if (options.warehouseId) query.set("warehouseId", options.warehouseId);
  return `${FG_PATH}/products/${encodeURIComponent(id)}/packing${query.size ? `?${query}` : ""}`;
};
export const unitCorrectionPath = (productId: string, unitId: string) =>
  `${productPath(productId)}?editUnit=${encodeURIComponent(unitId)}`;
export const batchPath = (id: string, warehouseId?: string) =>
  warehouseId
    ? `${FG_PATH}/batches/${encodeURIComponent(id)}?warehouseId=${encodeURIComponent(warehouseId)}`
    : `${FG_PATH}/batches/${encodeURIComponent(id)}`;
export const palletPath = (id: string, warehouseId?: string) =>
  warehouseId
    ? `${FG_PATH}/pallets/${encodeURIComponent(id)}?warehouseId=${encodeURIComponent(warehouseId)}`
    : `${FG_PATH}/pallets/${encodeURIComponent(id)}`;
export const palletMovePath = (id: string, warehouseId?: string) =>
  warehouseId
    ? `${FG_PATH}/pallets/${encodeURIComponent(id)}/move?warehouseId=${encodeURIComponent(warehouseId)}`
    : `${FG_PATH}/pallets/${encodeURIComponent(id)}/move`;
export const palletStackPath = (id: string, warehouseId?: string) =>
  warehouseId
    ? `${FG_PATH}/pallets/${encodeURIComponent(id)}/stack?warehouseId=${encodeURIComponent(warehouseId)}`
    : `${FG_PATH}/pallets/${encodeURIComponent(id)}/stack`;
export const measurePath = (id: string, warehouseId?: string) =>
  warehouseId
    ? `${FG_PATH}/pallets/${encodeURIComponent(id)}/measure?warehouseId=${encodeURIComponent(warehouseId)}`
    : `${FG_PATH}/pallets/${encodeURIComponent(id)}/measure`;
export const storagePath = (id: string, warehouseId?: string) =>
  warehouseId
    ? `${FG_PATH}/pallets/${encodeURIComponent(id)}/storage?warehouseId=${encodeURIComponent(warehouseId)}`
    : `${FG_PATH}/pallets/${encodeURIComponent(id)}/storage`;

export function packageScanPath(
  context: { unitId?: string; batchId?: string } = {},
) {
  const query = new URLSearchParams();
  if (context.unitId) query.set("unitId", context.unitId);
  if (context.batchId) query.set("batchId", context.batchId);
  return `/finished-goods/packages/scan${query.size ? `?${query}` : ""}`;
}
