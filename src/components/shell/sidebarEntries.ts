import {
  Boxes,
  Building2,
  ChartNoAxesCombined,
  ClipboardList,
  Contact,
  ListTodo,
  Megaphone,
  ReceiptText,
  Send,
  Settings,
  UserRound,
  UsersRound,
  type LucideIcon,
} from "lucide-react";

import { ScanIcon } from "@/components/ui/ScanIcon";
import { ROUTES, type NavigationItem } from "@/lib/navigation";

// Sidebar presentation only: icons, submenu grouping and nested labels. The
// navigation registry, search and permission checks stay in `@/lib/navigation`.

/**
 * Icons of the destinations that sit directly in a section. Submenu members
 * render without an icon (their submenu carries one), so they need none. On
 * the icon rail an icon is all that tells two rows apart, so no two visible
 * rows share one.
 */
const NAVIGATION_ICONS: Readonly<Record<string, LucideIcon>> = Object.freeze({
  [ROUTES.finishedGoods]: Boxes,
  [ROUTES.openWork]: ListTodo,
  [ROUTES.jobScan]: ScanIcon,
  [ROUTES.jobScanRecords]: ClipboardList,
  [ROUTES.storageLayouts]: Building2,
  [ROUTES.customers]: Contact,
  [ROUTES.aiUsage]: ChartNoAxesCombined,
});

/**
 * Inside a submenu the parent names the area, so some children read
 * differently: under "My work" nothing needs a "My" prefix, and under
 * "Manage team" the attendance review says what it reviews.
 */
const NESTED_LABEL_KEYS: Readonly<Record<string, string>> = Object.freeze({
  [ROUTES.hrReview]: "hrReviewAttendance",
});

export function navigationLabelKey(
  item: NavigationItem,
  nested: boolean,
): string {
  return (nested ? NESTED_LABEL_KEYS[item.href] : undefined) ?? item.labelKey;
}

/**
 * People splits self-service from team management (UX-132): every /hr
 * menu destination belongs to exactly one group, and a group appears only
 * with a permitted member, so an employee sees "My work" alone.
 */
const SIDEBAR_SUBMENUS: readonly {
  readonly labelKey: string;
  readonly Icon: LucideIcon;
  readonly hrefs: readonly string[];
}[] = [
  {
    labelKey: "hrMyWork",
    Icon: UserRound,
    hrefs: [
      ROUTES.hrToday,
      ROUTES.hrTime,
      ROUTES.hrRequests,
      ROUTES.hrLeave,
      ROUTES.hrPayslips,
      ROUTES.hrAnnouncements,
      ROUTES.hrNotifications,
      ROUTES.hrHolidays,
      ROUTES.hrProfile,
    ],
  },
  {
    labelKey: "hrManage",
    Icon: UsersRound,
    hrefs: [
      ROUTES.hrApprovals,
      ROUTES.hrEmployees,
      ROUTES.hrPeriods,
      ROUTES.hrAnnouncementsManage,
      ROUTES.hrPayslipImport,
      ROUTES.hrSettings,
    ],
  },
];

/** Every grouped destination, for checks that each sits in one group. */
export const SIDEBAR_GROUPED_HREFS: readonly string[] = Object.freeze(
  SIDEBAR_SUBMENUS.flatMap((group) => group.hrefs),
);

/**
 * Destinations the sidebar folds into another row (UX-028): the separate
 * review queues are reached through Approvals, which is shown (and
 * highlighted) instead. They stay destinations for links, search, Home and
 * their own pages.
 */
export const SIDEBAR_FOLDED: Readonly<Record<string, string>> = Object.freeze({
  [ROUTES.hrReview]: ROUTES.hrApprovals,
  [ROUTES.hrLeaveReview]: ROUTES.hrApprovals,
});

/**
 * The row to highlight for an active destination: a folded destination
 * highlights its row only when that row is permitted (present).
 */
export function sidebarActiveHref(
  href: string | undefined,
  items: readonly NavigationItem[],
): string | undefined {
  if (href === undefined) return undefined;
  const folded = SIDEBAR_FOLDED[href];
  return folded !== undefined && items.some((item) => item.href === folded)
    ? folded
    : href;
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
  all: readonly NavigationItem[],
): readonly SidebarEntry[] {
  const emitted = new Set<string>();
  // A folded destination is shown through its row whenever that row is
  // permitted; it stays visible on its own only if the row is not.
  const items = all.filter((item) => {
    const folded = SIDEBAR_FOLDED[item.href];
    return folded === undefined || !all.some((other) => other.href === folded);
  });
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
