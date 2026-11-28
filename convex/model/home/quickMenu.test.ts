import { describe, expect, it } from "vitest";

import {
  effectiveDestinationPermissions,
  STATIC_DESTINATIONS,
} from "../../../src/lib/navigation";
import {
  DEFAULT_QUICK_MENU_ORDER,
  HOME_ELIGIBILITY_PERMISSIONS,
  MODULE_ENTRY_PERMISSION,
  QUICK_MENU_CATALOG,
  QUICK_MENU_KEYS,
  availableQuickMenuKeys,
  badgeCount,
  defaultPinnedKeys,
  pinnedKeysProblem,
  quickMenuPermissions,
  unreadBadgeText,
  ZERO_UNREAD_COUNTS,
} from "./quickMenu";

describe("home quick-menu catalog", () => {
  it("covers exactly the sidebar menu destinations with their own permissions", () => {
    const menu = STATIC_DESTINATIONS.filter((entry) => entry.menu === true);
    expect(QUICK_MENU_CATALOG.map(({ key }) => key)).toEqual(
      menu.map(({ key }) => key),
    );
    expect(QUICK_MENU_KEYS).toHaveLength(24);
    for (const entry of QUICK_MENU_CATALOG) {
      const destination = menu.find(({ key }) => key === entry.key)!;
      expect(destination.module).toBe(entry.module);
      expect(destination.permissionCodes).toEqual([entry.permissionCode]);
      expect(quickMenuPermissions(entry)).toEqual(
        effectiveDestinationPermissions(destination),
      );
    }
  });

  it("orders every key once and gates Home on module entry and customer read grants", () => {
    expect([...DEFAULT_QUICK_MENU_ORDER].sort()).toEqual(
      [...QUICK_MENU_KEYS].sort(),
    );
    expect(HOME_ELIGIBILITY_PERMISSIONS).toEqual([
      ...Object.values(MODULE_ENTRY_PERMISSION),
      "masterData.customer.read",
    ]);
  });

  it("requires module entry grants for warehouse and HR shortcuts", () => {
    expect(availableQuickMenuKeys(["masterData.storageLayout.read"])).toEqual(
      [],
    );
    expect(availableQuickMenuKeys(["masterData.customer.read"])).toEqual([
      "planner.customers",
    ]);
    expect(
      availableQuickMenuKeys([
        "masterData.warehouse.read",
        "masterData.customer.read",
      ]),
    ).toEqual(["planner.customers"]);
    expect(availableQuickMenuKeys(["hr.team.review"])).toEqual([]);
    expect(
      availableQuickMenuKeys(["hr.self.access", "hr.team.review"]),
    ).toContain("hr.review");
    expect(availableQuickMenuKeys(["aiUsage.read"])).toEqual(["admin.aiUsage"]);
    expect(defaultPinnedKeys(availableQuickMenuKeys(["aiUsage.read"]))).toEqual(
      ["admin.aiUsage"],
    );
  });

  it("adds live reviewer work to the Notifications badge only when the server reports it", () => {
    const counts = {
      ...ZERO_UNREAD_COUNTS,
      PAYSLIP_PUBLISHED: 2,
      LEAVE_SUBMITTED: 3,
    };
    expect(badgeCount("AGGREGATE", { counts, total: 2, reviewTotal: 3 })).toBe(
      5,
    );
    // An older server reports no reviewer total: the badge is its own total.
    expect(badgeCount("AGGREGATE", { counts, total: 2 })).toBe(2);
    expect(badgeCount("LEAVE_SUBMITTED", { counts, total: 2 })).toBe(3);
    expect(badgeCount(undefined, { counts, total: 2 })).toBeUndefined();
  });

  it("offers keys added later only to clients whose catalog includes them", () => {
    const all = ["hr.self.access", "hr.team.review", "hr.admin.manage"];
    expect(availableQuickMenuKeys(all)).toContain("hr.approvals");
    // An older Home (no catalog, i.e. 1) never receives a tile it cannot draw.
    expect(availableQuickMenuKeys(all, 1)).not.toContain("hr.approvals");
    expect(availableQuickMenuKeys(all, 1)).toContain("hr.review");
  });

  it("bounds pins and badge text", () => {
    expect(pinnedKeysProblem([])).toBeNull();
    expect(pinnedKeysProblem(["hr.leave", "hr.leave"])).toBe("DUPLICATE_KEY");
    expect(pinnedKeysProblem(["nope"])).toBe("UNKNOWN_KEY");
    expect(unreadBadgeText(0)).toBeNull();
    expect(unreadBadgeText(99)).toBe("99");
    expect(unreadBadgeText(100)).toBe("99+");
    // An incomplete count is "at least", never a false zero.
    expect(unreadBadgeText(0, true)).toBe("•");
    expect(unreadBadgeText(3, true)).toBe("3+");
    expect(unreadBadgeText(100, true)).toBe("99+");
  });
});
