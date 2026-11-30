import { Boxes, Building2, CalendarDays } from "lucide-react";
import { describe, expect, it } from "vitest";

import {
  DESKTOP_NAVIGATION,
  PURCHASING_NAVIGATION,
  ROUTES,
  type NavigationItem,
} from "@/lib/navigation";

import {
  activePurchasingHref,
  groupSidebarItems,
  navigationLabelKey,
} from "./sidebarEntries";

const item = (href: string, labelKey = href): NavigationItem => ({
  href,
  labelKey,
  permissionCodes: [],
});

describe("sidebar entries", () => {
  it("keeps ungrouped destinations in order and places a submenu at its first permitted member", () => {
    const entries = groupSidebarItems([
      item(ROUTES.hrRequests),
      item(ROUTES.hrHolidays),
      item(ROUTES.hrTime),
      item(ROUTES.hrLeave),
      item(ROUTES.hrToday),
    ]);
    expect(
      entries.map((entry) =>
        entry.kind === "link" ? entry.item.href : entry.labelKey,
      ),
    ).toEqual([ROUTES.hrRequests, "hrLeave", "hrAttendance"]);
  });

  it("lists only the permitted members, in the submenu's own order", () => {
    const [leave] = groupSidebarItems([
      item(ROUTES.hrHolidays),
      item(ROUTES.hrLeave),
    ]);
    expect(leave).toMatchObject({ kind: "submenu", Icon: CalendarDays });
    expect(
      leave?.kind === "submenu" ? leave.items.map((entry) => entry.href) : [],
    ).toEqual([ROUTES.hrLeave, ROUTES.hrHolidays]);
  });

  it("never invents a submenu without a permitted member", () => {
    expect(groupSidebarItems([item(ROUTES.storageLayouts)])).toEqual([
      { kind: "link", item: item(ROUTES.storageLayouts), Icon: Building2 },
    ]);
    expect(groupSidebarItems([])).toEqual([]);
  });

  it("shortens nested labels only inside a submenu", () => {
    const leave = item(ROUTES.hrLeave, "hrLeave");
    expect(navigationLabelKey(leave, true)).toBe("hrMyLeave");
    expect(navigationLabelKey(leave, false)).toBe("hrLeave");
    const review = item(ROUTES.hrLeaveReview, "hrLeaveReview");
    expect(navigationLabelKey(review, true)).toBe("hrLeaveReview");
  });

  it("gives every row a member with every grant sees its own icon", () => {
    const rows = DESKTOP_NAVIGATION.flatMap((section) =>
      groupSidebarItems(section.items),
    );
    const icons = rows.map((entry) => entry.Icon);
    // On the icon rail the icon is all that tells two rows apart.
    expect(new Set(icons).size).toBe(icons.length);
    expect(rows.length).toBeGreaterThan(8);
  });

  it("falls back to a generic icon for unmapped destinations", () => {
    expect(groupSidebarItems([item("/not-a-route")])).toEqual([
      { kind: "link", item: item("/not-a-route"), Icon: Boxes },
    ]);
  });

  it("matches only a permitted Purchasing queue on hub and order detail URLs", () => {
    const [, approvals, orders, receiving] = PURCHASING_NAVIGATION.items;
    const items = [approvals!, orders!, receiving!];
    expect(activePurchasingHref("/purchasing", null, items)).toBe(
      "/purchasing?view=approvals",
    );
    expect(activePurchasingHref("/purchasing", "unknown", items)).toBe(
      "/purchasing?view=approvals",
    );
    expect(activePurchasingHref("/purchasing", "orders", items)).toBe(
      "/purchasing?view=orders",
    );
    expect(
      activePurchasingHref("/purchasing/orders/po-1", "receiving", items),
    ).toBe("/purchasing?view=receiving");
    expect(
      activePurchasingHref("/purchasing/orders/po-1", "finance", items),
    ).toBeUndefined();
    expect(
      activePurchasingHref("/purchasing/orders/po-1", null, items),
    ).toBeUndefined();
  });
});
