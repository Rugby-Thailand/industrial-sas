import { describe, expect, it } from "vitest";

import {
  effectiveDestinationPermissions,
  STATIC_DESTINATIONS,
} from "../../../src/lib/navigation";
import { PROCUREMENT_ENTRY_PERMISSION_CODES } from "../authorization/navigationPermissions";
import {
  DEFAULT_QUICK_MENU_ORDER,
  HOME_ELIGIBILITY_PERMISSIONS,
  MODULE_ENTRY_PERMISSION,
  QUICK_MENU_CATALOG,
  QUICK_MENU_KEYS,
  QUICK_MENU_PERMISSION_CODES,
  availableQuickMenuKeys,
  defaultPinnedKeys,
  pinnedKeysProblem,
  quickMenuPermissions,
  quickMenuReadArgs,
  readPinnedKeys,
  unreadBadgeText,
} from "./quickMenu";

describe("home quick-menu catalog", () => {
  it("covers exactly the sidebar menu destinations with their own permissions", () => {
    const menu = STATIC_DESTINATIONS.filter((entry) => entry.menu === true);
    const standard = QUICK_MENU_CATALOG.filter(
      (entry) => entry.module !== "purchasing",
    );
    expect(standard.map(({ key }) => key)).toEqual(menu.map(({ key }) => key));
    for (const entry of standard) {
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
      "access.roles.read",
      ...PROCUREMENT_ENTRY_PERMISSION_CODES,
    ]);
  });

  it("opens the Staff LINE tile on staffLine.read alone", () => {
    expect(availableQuickMenuKeys(["staffLine.read"])).toEqual([
      "admin.staffLine",
    ]);
    expect(availableQuickMenuKeys(["staffLine.manage"])).toEqual([]);
  });

  it("opens the Access tile on access.roles.read alone, without AI usage (Q1)", () => {
    expect(availableQuickMenuKeys(["access.roles.read"])).toEqual([
      "admin.access",
    ]);
    expect(availableQuickMenuKeys(["access.roles.manage"])).toEqual([]);
    expect(availableQuickMenuKeys(["aiUsage.read"])).not.toContain(
      "admin.access",
    );
    expect(
      availableQuickMenuKeys(["aiUsage.read", "access.roles.read"]),
    ).toEqual(["admin.aiUsage", "admin.access"]);
  });

  it("requires the Purchasing entitlement and allows either exceptions grant", () => {
    expect(availableQuickMenuKeys(["procurement.request.own"])).toEqual([]);
    expect(availableQuickMenuKeys(["procurement.request.own"], true)).toEqual([
      "purchasing.newRequest",
      "purchasing.mine",
    ]);
    expect(availableQuickMenuKeys(["procurement.order.release"], true)).toEqual(
      ["purchasing.exceptions"],
    );
    expect(
      availableQuickMenuKeys(["procurement.sourcing.manage"], true),
    ).toEqual(["purchasing.orders", "purchasing.exceptions"]);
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

  describe("Scanned records follows its own Read (E1.2, E3.1)", () => {
    const WAREHOUSE = "masterData.warehouse.read";
    const BUILDINGS_READ = "masterData.storageLayout.read";
    const SCAN_READ = "finishedGoods.scanRecords.read";

    it("shows the tile on Scanned records Read alone and not on Buildings Read", () => {
      const keys = (held: readonly string[]) => availableQuickMenuKeys(held);
      expect(keys([WAREHOUSE, SCAN_READ])).toContain("planner.jobScanRecords");
      expect(keys([WAREHOUSE, BUILDINGS_READ])).not.toContain(
        "planner.jobScanRecords",
      );
      expect(keys([WAREHOUSE, BUILDINGS_READ])).toContain("planner.storageMap");
      expect(QUICK_MENU_PERMISSION_CODES).toContain(SCAN_READ);
    });
  });

  it("gates the Inventory dashboard tile on the dashboard Read", () => {
    const WAREHOUSE = "masterData.warehouse.read";
    const DASHBOARD_READ = "finishedGoods.dashboard.read";
    expect(availableQuickMenuKeys([WAREHOUSE, DASHBOARD_READ])).toEqual([
      "planner.inventoryDashboard",
    ]);
    expect(availableQuickMenuKeys([DASHBOARD_READ])).toEqual([]);
    expect(availableQuickMenuKeys([WAREHOUSE])).not.toContain(
      "planner.inventoryDashboard",
    );
    expect(QUICK_MENU_PERMISSION_CODES).toContain(DASHBOARD_READ);
  });

  it("reads pins saved before the storage map in their old place, once each", () => {
    expect(
      readPinnedKeys([
        "planner.jobScan",
        "planner.storageLayouts",
        "planner.newBuilding",
        "planner.storageMap",
        "planner.customers",
      ]),
    ).toEqual(["planner.jobScan", "planner.storageMap", "planner.customers"]);
  });

  it("bounds pins and badge text", () => {
    expect(pinnedKeysProblem([])).toBeNull();
    expect(pinnedKeysProblem(["hr.leave", "hr.leave"])).toBe("DUPLICATE_KEY");
    expect(pinnedKeysProblem(["nope"])).toBe("UNKNOWN_KEY");
    expect(unreadBadgeText(0)).toBeNull();
    expect(unreadBadgeText(99)).toBe("99");
    expect(unreadBadgeText(100)).toBe("99+");
  });
});

describe("quickMenuReadArgs", () => {
  it("builds one key order whatever the scope's, adding a retry only when given", () => {
    const scope = { clerkOrgId: "org-a", clerkUserId: "user-a" };
    const reordered = { clerkUserId: "user-a", clerkOrgId: "org-a" };
    expect(JSON.stringify(quickMenuReadArgs(scope))).toBe(
      JSON.stringify(quickMenuReadArgs(reordered)),
    );
    expect(quickMenuReadArgs(scope)).not.toHaveProperty("readRetryAttempt");
    expect(quickMenuReadArgs(scope, 0)).toMatchObject({ readRetryAttempt: 0 });
  });
});
