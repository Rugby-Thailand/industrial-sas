/**
 * Home quick-menu catalog shared by `workspace/quickMenus` and the browser.
 *
 * One source for which shortcut keys exist, which permissions make each
 * available, the default order, the save bounds and the public payload
 * shapes. Pure: no Convex runtime, no database, no clock.
 */
import {
  HR_PERMISSION,
  NAVIGATION_PERMISSION,
  PROCUREMENT_ENTITLEMENT,
  PROCUREMENT_ENTRY_PERMISSION_CODES,
  ORDER_PERMISSION,
  ORDER_PERMISSION_CODES,
  SALES_PERMISSION_CODES,
  PROCUREMENT_PERMISSION,
} from "../authorization/navigationPermissions";
import { CODE } from "../authorization/featureRegistry";
import {
  PURCHASING_QUEUES,
  PURCHASING_VIEWS,
  type PurchasingView,
} from "../procurement/queues";

/** The default entry permission for a module’s destinations. */
export const MODULE_ENTRY_PERMISSION = Object.freeze({
  planner: "masterData.warehouse.read",
  hr: HR_PERMISSION.selfAccess,
  admin: NAVIGATION_PERMISSION.aiUsage,
} as const);
type QuickMenuModule = keyof typeof MODULE_ENTRY_PERMISSION;

/** Home is also available to members who work only in Purchasing. */
export const HOME_ELIGIBILITY_PERMISSIONS: readonly string[] = Object.freeze([
  MODULE_ENTRY_PERMISSION.planner,
  MODULE_ENTRY_PERMISSION.hr,
  MODULE_ENTRY_PERMISSION.admin,
  NAVIGATION_PERMISSION.customers,
  // The Access page needs no AI usage grant and no warehouse (Q1).
  CODE.accessAdministration.read,
  ...PROCUREMENT_ENTRY_PERMISSION_CODES,
  // Somebody may have a quotation role and nothing else.
  ...SALES_PERMISSION_CODES,
  ORDER_PERMISSION.plan,
]);
export const HOME_ENTITLEMENTS_BY_PERMISSION = Object.freeze(
  Object.fromEntries(
    PROCUREMENT_ENTRY_PERMISSION_CODES.map((code) => [
      code,
      PROCUREMENT_ENTITLEMENT,
    ]),
  ),
);

/** Unread notification events, matching `hrNotifications.event`. */
export const HR_NOTIFICATION_EVENTS = [
  "ANNOUNCEMENT_PUBLISHED",
  "LEAVE_DECIDED",
  "CORRECTION_DECIDED",
  "PAYSLIP_PUBLISHED",
  "PAYROLL_SLIP_RELEASED",
  "PAYROLL_SENT_BACK",
  "REQUEST_UPDATED",
  "REQUEST_WAITING",
  "WARNING_ISSUED",
  "DOCUMENT_EXPIRING",
  "CLOCK_IN_MISSING",
  "CLOCK_OUT_MISSING",
] as const;
export type HrNotificationEvent = (typeof HR_NOTIFICATION_EVENTS)[number];

/**
 * A tile's badge: one event's unread count, the payslips of both kinds, which
 * open on one page, or the sum of all events.
 */
type QuickMenuBadge = HrNotificationEvent | "PAYSLIPS" | "AGGREGATE";

const STANDARD_QUICK_MENU_KEYS = [
  "planner.storageMap",
  "planner.palletFloor",
  "planner.palletJobs",
  "planner.finishedGoods",
  "planner.jobScan",
  "planner.jobScanRecords",
  "planner.inventoryDashboard",
  "planner.storageLocations",
  "planner.customers",
  "planner.customerProblems",
  "planner.newProblem",
  "hr.today",
  "hr.requests",
  "hr.payslips",
  "hr.profile",
  "hr.team",
  "hr.approvals",
  "hr.employees",
  "hr.shifts",
  "hr.announcements",
  "hr.periods",
  "hr.payroll",
  "hr.settings",
  "hr.time",
  "hr.leave",
  "hr.holidays",
  "hr.notifications",
  "admin.access",
  "admin.aiUsage",
  "admin.staffLine",
  "sales.quotations",
  "sales.orders",
] as const;
type StandardQuickMenuKey = (typeof STANDARD_QUICK_MENU_KEYS)[number];

const NEW_REQUEST_KEY = "purchasing.newRequest";
const purchasingQueueKey = (view: PurchasingView) =>
  `purchasing.${view}` as const;
type PurchasingQuickMenuKey =
  typeof NEW_REQUEST_KEY | ReturnType<typeof purchasingQueueKey>;
export const QUICK_MENU_KEYS = [
  ...STANDARD_QUICK_MENU_KEYS,
  NEW_REQUEST_KEY,
  ...PURCHASING_VIEWS.map(purchasingQueueKey),
] as const;
export type QuickMenuKey = (typeof QUICK_MENU_KEYS)[number];

interface StandardQuickMenuEntry {
  readonly key: StandardQuickMenuKey;
  readonly module: QuickMenuModule | "sales";
  /** Any one of these, beside the module entry permission. */
  readonly permissionCodes: readonly string[];
  readonly badge?: QuickMenuBadge;
}
interface PurchasingQuickMenuEntry {
  readonly key: PurchasingQuickMenuKey;
  readonly module: "purchasing";
  readonly view: PurchasingView | "newRequest";
  readonly permissionCodes: readonly string[];
  readonly badge?: never;
}
type QuickMenuEntry = StandardQuickMenuEntry | PurchasingQuickMenuEntry;

const STORAGE_READ = NAVIGATION_PERMISSION.storageLayouts;
const planner = (
  key: StandardQuickMenuKey,
  permissionCode: string = STORAGE_READ,
): QuickMenuEntry => ({
  key,
  module: "planner",
  permissionCodes: [permissionCode],
});
const hr = (
  key: StandardQuickMenuKey,
  permissionCodes: string | readonly string[] = HR_PERMISSION.selfAccess,
  badge?: QuickMenuBadge,
): QuickMenuEntry => ({
  key,
  module: "hr",
  permissionCodes: [permissionCodes].flat(),
  ...(badge === undefined ? {} : { badge }),
});

export const QUICK_MENU_CATALOG: readonly QuickMenuEntry[] = Object.freeze(
  (
    [
      {
        key: "sales.quotations",
        module: "sales",
        permissionCodes: SALES_PERMISSION_CODES,
      },
      {
        key: "sales.orders",
        module: "sales",
        permissionCodes: ORDER_PERMISSION_CODES,
      },
      planner("planner.storageMap"),
      planner("planner.palletFloor"),
      planner("planner.palletJobs"),
      planner("planner.finishedGoods"),
      planner("planner.jobScan"),
      planner("planner.jobScanRecords", CODE.scanRecords.read),
      planner("planner.inventoryDashboard", CODE.inventoryDashboard.read),
      planner("planner.storageLocations"),
      planner("planner.customers", NAVIGATION_PERMISSION.customers),
      planner("planner.customerProblems", NAVIGATION_PERMISSION.customers),
      planner("planner.newProblem", NAVIGATION_PERMISSION.customerManage),
      hr("hr.today"),
      hr("hr.requests", undefined, "CORRECTION_DECIDED"),
      hr("hr.payslips", undefined, "PAYSLIPS"),
      hr("hr.profile"),
      hr("hr.team", HR_PERMISSION.teamReview),
      hr("hr.approvals", [
        HR_PERMISSION.teamReview,
        HR_PERMISSION.requestsManage,
      ]),
      hr("hr.employees", HR_PERMISSION.peopleRead),
      hr("hr.shifts", HR_PERMISSION.scheduleManage),
      hr("hr.announcements", undefined, "ANNOUNCEMENT_PUBLISHED"),
      hr("hr.periods", [HR_PERMISSION.periodClose, HR_PERMISSION.periodExport]),
      hr("hr.payroll", [CODE.hrPayroll.read, HR_PERMISSION.payslipsManage]),
      hr("hr.settings", [
        HR_PERMISSION.rulesManage,
        HR_PERMISSION.scheduleManage,
      ]),
      // Pages without a menu entry of their own that Home still offers.
      hr("hr.time"),
      hr("hr.leave", undefined, "LEAVE_DECIDED"),
      hr("hr.holidays"),
      hr("hr.notifications", undefined, "AGGREGATE"),
      {
        key: "admin.access",
        module: "admin",
        permissionCodes: [CODE.accessAdministration.read],
      },
      {
        key: "admin.aiUsage",
        module: "admin",
        permissionCodes: [NAVIGATION_PERMISSION.aiUsage],
      },
      {
        key: "admin.staffLine",
        module: "admin",
        permissionCodes: [CODE.staffLine.read],
      },
      {
        key: NEW_REQUEST_KEY,
        module: "purchasing",
        view: "newRequest",
        permissionCodes: [PROCUREMENT_PERMISSION.requestOwn],
      },
      ...PURCHASING_VIEWS.map((view): PurchasingQuickMenuEntry => ({
        key: purchasingQueueKey(view),
        module: "purchasing",
        view,
        permissionCodes: PURCHASING_QUEUES[view].permissions,
      })),
    ] satisfies QuickMenuEntry[]
  ).map((entry) => Object.freeze(entry)),
);

export const QUICK_MENU_BY_KEY: ReadonlyMap<QuickMenuKey, QuickMenuEntry> =
  new Map(QUICK_MENU_CATALOG.map((entry) => [entry.key, entry]));

/** Tiles that do not ask for their module's entry grant, and what they ask. */
const OTHER_ENTRY: ReadonlyMap<QuickMenuKey, string | null> = new Map([
  // Their own grant is enough.
  ["planner.customers", null],
  ["planner.customerProblems", null],
  ["admin.access", null],
  // Granted only with the staffLine entitlement (`visibleCodes`).
  ["admin.staffLine", null],
  // Whoever saves a problem has to see the customers too.
  ["planner.newProblem", NAVIGATION_PERMISSION.customers],
]);

/** What a tile asks for beside one of its own permissions. */
function entryPermission(entry: QuickMenuEntry): string | null {
  if (entry.module === "purchasing" || entry.module === "sales") return null;
  const other = OTHER_ENTRY.get(entry.key);
  return other === undefined ? MODULE_ENTRY_PERMISSION[entry.module] : other;
}

/** Permissions to examine for a tile, deduplicated. */
export function quickMenuPermissions(entry: QuickMenuEntry): readonly string[] {
  const needed = entryPermission(entry);
  return needed === null
    ? entry.permissionCodes
    : [...new Set([needed, ...entry.permissionCodes])];
}

/**
 * Every code the availability check needs, deduplicated, stable order.
 */
export const QUICK_MENU_PERMISSION_CODES: readonly string[] = Object.freeze([
  ...new Set(QUICK_MENU_CATALOG.flatMap(quickMenuPermissions)),
]);

const DEFAULT_QUICK_MENU_LEAD: readonly QuickMenuKey[] = [
  "planner.palletFloor",
  "planner.palletJobs",
  "planner.storageMap",
  "planner.finishedGoods",
  // For whoever may change customers: they hear it first.
  "planner.newProblem",
  "hr.announcements",
  "hr.leave",
  "hr.payslips",
  "hr.notifications",
];
/** Default candidate order, before reserving a slot for Today. */
export const DEFAULT_QUICK_MENU_ORDER: readonly QuickMenuKey[] = Object.freeze([
  ...DEFAULT_QUICK_MENU_LEAD,
  ...QUICK_MENU_KEYS.filter((key) => !DEFAULT_QUICK_MENU_LEAD.includes(key)),
]);
const DEFAULT_PINNED_COUNT = 6;

/** Save bounds, checked before any hashing or database read. */
export const MAX_QUICK_MENU_PINS = QUICK_MENU_KEYS.length;
export const MAX_QUICK_MENU_VERSION = 100_000;
export const QUICK_MENU_REQUEST_ID = /^[A-Za-z0-9_-]{8,128}$/;

/** Unread counts are read with `.take(UNREAD_BADGE_CAP)` per event. */
export const UNREAD_BADGE_CAP = 100;

/**
 * `readRetryAttempt` is an optional integer 0..MAX_READ_RETRY_ATTEMPT that a
 * client bumps to restart a live read; it changes nothing else.
 */
export const MAX_READ_RETRY_ATTEMPT = 1_000;
export const isReadRetryAttempt = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isSafeInteger(value) &&
  value >= 0 &&
  value <= MAX_READ_RETRY_ATTEMPT;

/** Bounds for an echoed Clerk ID (checked before comparison). */
export const MAX_CLERK_ID_LENGTH = 128;

/**
 * Pre-audit precondition failures, thrown as `ConvexError` data
 * `{ code, requestId, field? }` before authorization runs: no audit row,
 * no database write.
 * - TENANT_SCOPE_MISMATCH: `expectedClerkScope` differs from the session's
 *   active Clerk organization or user.
 * - ACTOR_SCOPE_MISMATCH: `expectedActorUserId` differs from the session's
 *   resolved user.
 * - INVALID_INPUT: a precondition argument is out of bounds (`field`).
 */
export const PRECONDITION_FAILURE_CODES = [
  "TENANT_SCOPE_MISMATCH",
  "ACTOR_SCOPE_MISMATCH",
  "INVALID_INPUT",
] as const;
export type PreconditionFailureCode =
  (typeof PRECONDITION_FAILURE_CODES)[number];

export const isQuickMenuKey = (value: unknown): value is QuickMenuKey =>
  typeof value === "string" && QUICK_MENU_BY_KEY.has(value as QuickMenuKey);

export function isPurchasingQuickMenuKey(
  key: string,
): key is PurchasingQuickMenuKey {
  return (
    isQuickMenuKey(key) && QUICK_MENU_BY_KEY.get(key)?.module === "purchasing"
  );
}

/** Tiles whose page is gone, and the tile that took its place. */
const REPLACED_QUICK_MENU_KEYS: Readonly<Record<string, QuickMenuKey>> = {
  "planner.storageLayouts": "planner.storageMap",
  "hr.review": "hr.team",
  "hr.leaveReview": "hr.approvals",
  "hr.payslipImport": "hr.payroll",
  "hr.announcementsManage": "hr.announcements",
};

/**
 * Saved pins as today's keys: a replaced tile becomes the new one, a tile
 * that has no successor is left out. The stored row keeps what it says until
 * its owner saves again.
 */
export function readPinnedKeys(stored: readonly string[]): QuickMenuKey[] {
  return [
    ...new Set(
      stored
        .map((key) => REPLACED_QUICK_MENU_KEYS[key] ?? key)
        .filter(isQuickMenuKey),
    ),
  ];
}

/** Keys whose page the granted permissions open, in catalog order. */
export function availableQuickMenuKeys(
  granted: Iterable<string>,
  purchasingEnabled = false,
): QuickMenuKey[] {
  const held = new Set(granted);
  return QUICK_MENU_CATALOG.filter((entry) => {
    const needed = entryPermission(entry);
    return (
      (entry.module !== "purchasing" || purchasingEnabled) &&
      (needed === null || held.has(needed)) &&
      entry.permissionCodes.some((code) => held.has(code))
    );
  }).map((entry) => entry.key);
}

export function defaultPinnedKeys(
  available: readonly QuickMenuKey[],
): QuickMenuKey[] {
  const allowed = new Set(available);
  const pinned = DEFAULT_QUICK_MENU_ORDER.filter((key) =>
    allowed.has(key),
  ).slice(0, DEFAULT_PINNED_COUNT);

  // When warehouse shortcuts fill the menu, give clock-in a tile. The bell on
  // every page counts what is unread, payslips and announcements too.
  if (!allowed.has("hr.today") || pinned.includes("hr.today")) return pinned;
  const makesRoom = pinned.includes("hr.payslips")
    ? "hr.payslips"
    : "hr.announcements";
  return pinned.map((key) => (key === makesRoom ? "hr.today" : key));
}

type PinnedKeysProblem = "TOO_MANY" | "UNKNOWN_KEY" | "DUPLICATE_KEY";

/** Static shape check; availability is checked against live grants later. */
export function pinnedKeysProblem(
  keys: readonly string[],
): PinnedKeysProblem | null {
  if (keys.length > MAX_QUICK_MENU_PINS) return "TOO_MANY";
  if (!keys.every(isQuickMenuKey)) return "UNKNOWN_KEY";
  if (new Set(keys).size !== keys.length) return "DUPLICATE_KEY";
  return null;
}

/** 0 → no pill; 1..99 → exact; ≥ 100 (a capped read) → "99+". */
export function unreadBadgeText(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  return count >= UNREAD_BADGE_CAP ? "99+" : String(Math.floor(count));
}

/* Public payloads ---------------------------------------------------------
 * Each is the `value` of the tenant outcome `{ ok: true, requestId, value }`.
 */

export interface QuickMenuClerkScope {
  readonly clerkOrgId: string;
  readonly clerkUserId: string;
}

export function sameClerkScope(
  left: QuickMenuClerkScope,
  right: QuickMenuClerkScope,
): boolean {
  return (
    left.clerkOrgId === right.clerkOrgId &&
    left.clerkUserId === right.clerkUserId
  );
}

/**
 * `workspace/quickMenus:current` arguments. The SSR preload, the sidebar and
 * Home build them here, in one key order, so the client shares one
 * subscription and the server answers from its cache; a retry alone adds
 * `readRetryAttempt` to split off a new read.
 */
export function quickMenuReadArgs(
  scope: QuickMenuClerkScope,
  readRetryAttempt?: number,
) {
  return {
    expectedClerkScope: {
      clerkUserId: scope.clerkUserId,
      clerkOrgId: scope.clerkOrgId,
    },
    includePurchasing: true,
    ...(readRetryAttempt === undefined ? {} : { readRetryAttempt }),
  };
}

/** `workspace/quickMenus:current` value. */
export interface QuickMenuCurrent {
  readonly clerkScope: QuickMenuClerkScope;
  readonly actorUserId: string;
  /** Catalog order, filtered by live grants. */
  readonly availableKeys: readonly QuickMenuKey[];
  /** Saved order filtered by availability, or the default when never saved. */
  readonly pinnedKeys: readonly QuickMenuKey[];
  /** False only when no preference row exists (a saved `[]` is customized). */
  readonly customized: boolean;
  /** 0 when never saved; pass as `expectedVersion`. */
  readonly version: number;
  readonly maxVersion: number;
}

/** `workspace/quickMenus:save` args. */
export interface QuickMenuSaveArgs {
  readonly requestId: string;
  readonly expectedClerkScope: QuickMenuClerkScope;
  readonly expectedActorUserId: string;
  readonly expectedVersion: number;
  readonly pinnedKeys: readonly string[];
}

export type QuickMenuSaveRefusalCode =
  | "REQUEST_ID_INVALID"
  | "PINNED_KEYS_INVALID"
  | "VERSION_INVALID"
  | "VERSION_LIMIT"
  | "VERSION_STALE"
  | "PIN_NOT_AVAILABLE"
  | "REQUEST_ARGUMENT_CONFLICT"
  | "REPLAY_UNVERIFIABLE";

export type QuickMenuSaveResult =
  | {
      readonly ok: true;
      /** True when this answers an earlier identical request (no writes). */
      readonly replayed: boolean;
      readonly documentId: string;
      readonly version: number;
      readonly pinnedKeys: readonly QuickMenuKey[];
      readonly includePurchasing?: boolean;
    }
  | {
      readonly ok: false;
      readonly code: QuickMenuSaveRefusalCode;
      /** PINNED_KEYS_INVALID detail, or the unavailable key. */
      readonly reason?: string;
      /** VERSION_STALE: the stored version to rebase on. */
      readonly currentVersion?: number;
    };

export type QuickMenuReceiptStatus =
  /** The save committed; it may since have been superseded. */
  | {
      readonly status: "CONFIRMED";
      readonly documentId: string;
      readonly version: number;
    }
  /** No receipt for this actor and request: unconfirmed, may be retried. */
  | { readonly status: "NOT_FOUND" }
  /** A receipt exists for this request ID with different inputs. */
  | { readonly status: "CONFLICT" }
  /** The arguments fail static bounds; nothing was looked up. */
  | { readonly status: "INVALID_INPUT" };

/** `hr/notifications:unreadSummary` value. */
type HrUnreadCounts = Readonly<Record<HrNotificationEvent, number>>;
export interface HrUnreadSummary {
  /** The session these counts belong to; drop them on any other session. */
  readonly clerkScope: QuickMenuClerkScope;
  readonly linked: boolean;
  /** Each 0..UNREAD_BADGE_CAP; a value equal to the cap means "at least". */
  readonly counts: HrUnreadCounts;
  /** Sum of `counts` (0..4 × cap); ≥ cap renders "99+". */
  readonly total: number;
}

export const ZERO_UNREAD_COUNTS: HrUnreadCounts = Object.freeze({
  ANNOUNCEMENT_PUBLISHED: 0,
  LEAVE_DECIDED: 0,
  CORRECTION_DECIDED: 0,
  PAYSLIP_PUBLISHED: 0,
  PAYROLL_SLIP_RELEASED: 0,
  PAYROLL_SENT_BACK: 0,
  REQUEST_UPDATED: 0,
  REQUEST_WAITING: 0,
  WARNING_ISSUED: 0,
  DOCUMENT_EXPIRING: 0,
  CLOCK_IN_MISSING: 0,
  CLOCK_OUT_MISSING: 0,
});

/** The count a tile shows, or undefined for an unbadged tile. */
export function badgeCount(
  badge: QuickMenuBadge | undefined,
  summary: Pick<HrUnreadSummary, "counts" | "total">,
): number | undefined {
  if (badge === undefined) return undefined;
  const { counts, total } = summary;
  if (badge === "AGGREGATE") return total;
  if (badge === "PAYSLIPS")
    return counts.PAYSLIP_PUBLISHED + counts.PAYROLL_SLIP_RELEASED;
  return counts[badge];
}
