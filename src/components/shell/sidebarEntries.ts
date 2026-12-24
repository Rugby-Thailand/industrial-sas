import {
  Boxes,
  Building2,
  CalendarDays,
  ChartNoAxesCombined,
  ClipboardList,
  Clock,
  Contact,
  Gauge,
  KeyRound,
  Map as MapIcon,
  MessageCircle,
  ShoppingCart,
  MapPin,
  Megaphone,
  ReceiptText,
  Send,
  Settings,
  type LucideIcon,
} from "lucide-react";

import { ScanIcon } from "@/components/ui/ScanIcon";
import {
  PURCHASING_NAVIGATION,
  purchasingViewPath,
  ROUTES,
  type NavigationItem,
} from "@/lib/navigation";
import {
  PURCHASING_VIEWS,
  selectedPurchasingView,
} from "../../../convex/model/procurement/queues";

// Sidebar presentation only: icons, submenu grouping and nested labels. The
// navigation registry, search and permission checks stay in `@/lib/navigation`.

/**
 * Icons of the destinations that sit directly in a section. Submenu members
 * render without an icon (their submenu carries one), so they need none. On
 * the icon rail an icon is all that tells two rows apart, so no two visible
 * rows share one.
 */
const NAVIGATION_ICONS: Readonly<Record<string, LucideIcon>> = Object.freeze({
  [ROUTES.storageMap]: MapIcon,
  [ROUTES.finishedGoods]: Boxes,
  [ROUTES.jobScan]: ScanIcon,
  [ROUTES.jobScanRecords]: ClipboardList,
  [ROUTES.inventoryDashboard]: Gauge,
  [ROUTES.storageLayouts]: Building2,
  [ROUTES.storageLocations]: MapPin,
  [ROUTES.customers]: Contact,
  [ROUTES.hrRequests]: Send,
  [ROUTES.access]: KeyRound,
  [ROUTES.aiUsage]: ChartNoAxesCombined,
  [ROUTES.staffLine]: MessageCircle,
});

/** Inside a submenu the parent names the area, so some children read shorter. */
const NESTED_LABEL_KEYS: Readonly<Record<string, string>> = Object.freeze({
  [ROUTES.hrLeave]: "hrMyLeave",
  [ROUTES.hrAnnouncements]: "hrAnnouncementsFeed",
  [ROUTES.hrPayslips]: "hrMyPayslips",
});

export function navigationLabelKey(
  item: NavigationItem,
  nested: boolean,
): string {
  return (nested ? NESTED_LABEL_KEYS[item.href] : undefined) ?? item.labelKey;
}

const SIDEBAR_SUBMENUS: readonly {
  readonly labelKey: string;
  readonly Icon: LucideIcon;
  readonly hrefs: readonly string[];
}[] = [
  {
    labelKey: PURCHASING_NAVIGATION.labelKey,
    Icon: ShoppingCart,
    hrefs: [
      ...PURCHASING_NAVIGATION.items.map((item) => item.href),
      ROUTES.purchasingSettings,
    ],
  },
  {
    labelKey: "hrAttendance",
    Icon: Clock,
    hrefs: [ROUTES.hrToday, ROUTES.hrTime, ROUTES.hrProfile],
  },
  {
    labelKey: "hrLeave",
    Icon: CalendarDays,
    hrefs: [ROUTES.hrLeave, ROUTES.hrLeaveReview, ROUTES.hrHolidays],
  },
  {
    labelKey: "hrAnnouncements",
    Icon: Megaphone,
    hrefs: [
      ROUTES.hrAnnouncements,
      ROUTES.hrAnnouncementsManage,
      ROUTES.hrNotifications,
    ],
  },
  {
    labelKey: "hrPayslips",
    Icon: ReceiptText,
    hrefs: [ROUTES.hrPayslips, ROUTES.hrPayslipImport],
  },
  {
    labelKey: "hrAdministration",
    Icon: Settings,
    hrefs: [
      ROUTES.hrReview,
      ROUTES.hrEmployees,
      ROUTES.hrPeriods,
      ROUTES.hrSettings,
    ],
  },
];

/** A hub view and an order's originating queue share the same sidebar row. */
export function activePurchasingHref(
  pathname: string,
  requested: string | null,
  items: readonly NavigationItem[],
): string | undefined {
  const allowed = PURCHASING_VIEWS.filter((view) =>
    items.some((item) => item.href === purchasingViewPath(view)),
  );
  const view =
    pathname === ROUTES.purchasing
      ? selectedPurchasingView(allowed, requested)
      : pathname.startsWith(`${ROUTES.purchasing}/orders/`)
        ? allowed.find(
            (candidate) =>
              candidate !== "mine" &&
              candidate !== "approvals" &&
              candidate === requested,
          )
        : undefined;
  if (view !== undefined) return purchasingViewPath(view);
  return items.find(
    (item) => item.href === pathname && item.href === ROUTES.purchasingSettings,
  )?.href;
}

export type SidebarEntry =
  | {
      readonly kind: "link";
      readonly item: NavigationItem;
      readonly Icon: LucideIcon;
    }
  | {
      readonly kind: "submenu";
      readonly labelKey: string;
      readonly Icon: LucideIcon;
      readonly items: readonly NavigationItem[];
    };

/**
 * Arranges one section's already-permitted items for the sidebar, each with
 * its icon (a generic one when unmapped). A submenu
 * takes the place of its first permitted member and lists only permitted
 * members, in the submenu's own order; a group with none never appears.
 */
export function groupSidebarItems(
  items: readonly NavigationItem[],
): readonly SidebarEntry[] {
  const emitted = new Set<string>();
  return items.flatMap((item): SidebarEntry[] => {
    const group = SIDEBAR_SUBMENUS.find((entry) =>
      entry.hrefs.includes(item.href),
    );
    if (group === undefined) {
      return [
        { kind: "link", item, Icon: NAVIGATION_ICONS[item.href] ?? Boxes },
      ];
    }
    if (emitted.has(group.labelKey)) return [];
    emitted.add(group.labelKey);
    return [
      {
        kind: "submenu",
        labelKey: group.labelKey,
        Icon: group.Icon,
        items: group.hrefs.flatMap((href) =>
          items.filter((candidate) => candidate.href === href),
        ),
      },
    ];
  });
}
