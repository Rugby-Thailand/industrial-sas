import { Boxes, Map as MapIcon } from "lucide-react";
import { describe, expect, it } from "vitest";

import {
  DESKTOP_NAVIGATION,
  PURCHASING_NAVIGATION,
  PURCHASING_SETTINGS_ITEM,
  type NavigationItem,
} from "@/lib/navigation";

import {
  activeMenuItem,
  activePurchasingHref,
  groupSidebarItems,
  menuLabelKey,
} from "./sidebarEntries";

const item = (key: string): NavigationItem => ({
  key,
  href: `/${key}`,
  labelKey: key,
  permissionCodes: [],
});

describe("sidebar entries", () => {
  it("lists HR flat, in order, with a gap where the team's and the office's parts start", () => {
    const entries = groupSidebarItems(
      [
        "hr.today",
        "hr.profile",
        "hr.approvals",
        "hr.shifts",
        "hr.announcements",
        "hr.settings",
      ].map(item),
    );
    expect(
      entries.map((entry) =>
        entry.kind === "link"
          ? `${entry.gap ? "| " : ""}${entry.item.key}`
          : entry.labelKey,
      ),
    ).toEqual([
      "hr.today",
      "hr.profile",
      "| hr.approvals",
      "| hr.shifts",
      "hr.announcements",
      "hr.settings",
    ]);
  });

  it("leaves no gap in a list with a person's own pages only", () => {
    const entries = groupSidebarItems(
      ["hr.today", "hr.requests", "hr.announcements"].map(item),
    );
    expect(entries.some((entry) => "gap" in entry)).toBe(false);
  });

  it("puts Purchasing in one submenu with only the permitted members, in its own order", () => {
    const [mine, approvals] = PURCHASING_NAVIGATION.items;
    const entries = groupSidebarItems([
      PURCHASING_SETTINGS_ITEM,
      approvals!,
      mine!,
    ]);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      kind: "submenu",
      items: [mine, approvals, PURCHASING_SETTINGS_ITEM],
    });
  });

  it("never invents a submenu without a permitted member", () => {
    expect(groupSidebarItems([item("planner.storageMap")])).toEqual([
      { kind: "link", item: item("planner.storageMap"), Icon: MapIcon },
    ]);
    expect(groupSidebarItems([])).toEqual([]);
  });

  it("prefers an entry's shorter menu name", () => {
    expect(menuLabelKey(item("hr.today"))).toBe("hr.today");
    expect(
      menuLabelKey({ ...item("hr.requests"), menuLabelKey: "menu.requests" }),
    ).toBe("menu.requests");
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
    expect(groupSidebarItems([item("not-a-key")])).toEqual([
      { kind: "link", item: item("not-a-key"), Icon: Boxes },
    ]);
  });

  it("marks the entry a page belongs to, where no entry has the page itself", () => {
    const active = (pathname: string, view: string | null = null) =>
      activeMenuItem(pathname, view, [
        ...DESKTOP_NAVIGATION,
        PURCHASING_NAVIGATION,
      ])?.key;
    expect(active("/hr/leave")).toBe("hr.requests");
    expect(active("/hr/leave/k17abc")).toBe("hr.requests");
    expect(active("/hr/leave/review/k17abc")).toBe("hr.approvals");
    expect(active("/hr/time/2026-10-08")).toBe("hr.profile");
    expect(active("/hr/roster")).toBe("hr.shifts");
    expect(active("/hr/payslips/import")).toBe("hr.payroll");
    expect(active("/hr/notifications")).toBeUndefined();
    expect(active("/master-data/customers/review")).toBe(
      "planner.customerReview",
    );
    expect(active("/purchasing", "orders")).toBe("purchasing.orders");
    expect(active("/purchasing/requests/k17abc")).toBeUndefined();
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
