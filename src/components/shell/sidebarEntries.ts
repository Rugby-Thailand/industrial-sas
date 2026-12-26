import { ShoppingCart, type LucideIcon } from "lucide-react";

import {
  activeNavigationItem,
  isActivePath,
  PURCHASING_NAVIGATION,
  purchasingViewPath,
  ROUTES,
  type NavigationItem,
  type NavigationSection,
} from "@/lib/navigation";
import { navigationIcon } from "@/lib/navigationIcons";
import {
  PURCHASING_VIEWS,
  selectedPurchasingView,
} from "../../../convex/model/procurement/queues";

// Menu presentation only: submenus, gaps and the current entry. The
// navigation registry, search and permission checks stay in `@/lib/navigation`.

/** An entry's name in the menu, whose heading already names the area. */
export const menuLabelKey = (item: NavigationItem): string =>
  item.menuLabelKey ?? item.labelKey;

const SIDEBAR_SUBMENUS: readonly {
  readonly labelKey: string;
  readonly Icon: LucideIcon;
  readonly keys: readonly string[];
}[] = [
  {
    labelKey: PURCHASING_NAVIGATION.labelKey,
    Icon: ShoppingCart,
    keys: [
      ...PURCHASING_NAVIGATION.items.map((item) => item.key),
      "purchasing.settings",
    ],
  },
];

/**
 * HR is one list: a person's own pages, then their team's, then the office's.
 * A small gap marks where the next part starts. News is for everybody, so it
 * starts none.
 */
const LIST_PARTS: Readonly<Record<string, string>> = {
  "hr.today": "own",
  "hr.requests": "own",
  "hr.payslips": "own",
  "hr.profile": "own",
  "hr.team": "team",
  "hr.approvals": "team",
  "hr.employees": "office",
  "hr.shifts": "office",
  "hr.periods": "office",
  "hr.payroll": "office",
  "hr.settings": "office",
};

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

/** The permitted entry the page belongs to, in the menu and in the bar. */
export function activeMenuItem(
  pathname: string,
  view: string | null,
  sections: readonly NavigationSection[],
): NavigationItem | undefined {
  const items = sections.flatMap((section) => section.items);
  if (!isActivePath(pathname, ROUTES.purchasing))
    return activeNavigationItem(pathname, items);
  const href = activePurchasingHref(pathname, view, items);
  return items.find((item) => item.href === href);
}

export type SidebarEntry =
  | {
      readonly kind: "link";
      readonly item: NavigationItem;
      readonly Icon: LucideIcon;
      /** A small gap above: another part of the list starts here. */
      readonly gap?: true;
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
  let part: string | undefined;
  return items.flatMap((item): SidebarEntry[] => {
    const group = SIDEBAR_SUBMENUS.find((entry) =>
      entry.keys.includes(item.key),
    );
    if (group === undefined) {
      const next = LIST_PARTS[item.key] ?? part;
      const gap = part !== undefined && next !== part;
      part = next;
      return [
        {
          kind: "link",
          item,
          Icon: navigationIcon(item.key),
          ...(gap ? { gap } : {}),
        },
      ];
    }
    if (emitted.has(group.labelKey)) return [];
    emitted.add(group.labelKey);
    return [
      {
        kind: "submenu",
        labelKey: group.labelKey,
        Icon: group.Icon,
        items: group.keys.flatMap((key) =>
          items.filter((candidate) => candidate.key === key),
        ),
      },
    ];
  });
}
