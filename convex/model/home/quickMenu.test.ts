import { describe, expect, it } from "vitest";

import {
  DESKTOP_NAVIGATION,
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
  /** Menu entries that are not Home tiles: the customer list leads to both. */
  const NOT_TILES = ["planner.customerReview", "planner.customerLine"];
  /**
   * Tiles whose page left the menu: another entry or the bell leads there. And
   * one that starts a task on the page of another tile.
   */
  const TILES_ONLY = [
    "planner.newProblem",
    "hr.time",
    "hr.leave",
    "hr.holidays",
    "hr.notifications",
  ];

  it("offers the menu's destinations in menu order, then the pages that left the menu", () => {
    const standard = QUICK_MENU_CATALOG.filter(
      (entry) => entry.module !== "purchasing",
    ).map(({ key }) => key as string);
    const menu = STATIC_DESTINATIONS.filter((entry) => entry.menu === true).map(
      ({ key }) => key as string,
    );
    expect(standard.filter((key) => !TILES_ONLY.includes(key))).toEqual(
      menu.filter((key) => !NOT_TILES.includes(key)),
    );
    expect(standard.filter((key) => !menu.includes(key))).toEqual(TILES_ONLY);
  });

  it("asks for each destination's own permissions and its module's entry grant", () => {
    const items = DESKTOP_NAVIGATION.flatMap((section) => section.items);
    for (const entry of QUICK_MENU_CATALOG) {
      if (entry.module === "purchasing") continue;
      const destination = STATIC_DESTINATIONS.find(
        ({ key }) => key === entry.key,
      )!;
      expect(destination.module).toBe(entry.module);
      expect(destination.permissionCodes).toEqual(entry.permissionCodes);
      // A tile opens with any one of its codes, so its page must too.
      if (entry.permissionCodes.length > 1)
        expect(destination.permissionMode).toBe("ANY");
      const item = items.find(({ key }) => key === entry.key);
      if (item === undefined) continue;
      expect(new Set(quickMenuPermissions(entry))).toEqual(
        new Set([
          ...(item.entryCode === undefined ? [] : [item.entryCode]),
          ...item.permissionCodes,
        ]),
      );
    }
  });

  it("reads a pin of a page that left the menu as the entry that took its place", () => {
    expect(
      readPinnedKeys([
        "hr.leaveReview",
        "hr.review",
        "hr.payslipImport",
        "hr.time",
        "hr.announcementsManage",
      ]),
    ).toEqual([
      "hr.approvals",
      "hr.team",
      "hr.payroll",
      "hr.time",
      "hr.announcements",
    ]);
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
      "sales.quotation.contact",
      "sales.quotation.cost",
      "sales.quotation.price",
      "sales.quotation.approve",
      "sales.order.plan",
    ]);
  });

  it("gives the Planner Orders only, and the Cost maker Quotations only", () => {
    expect(availableQuickMenuKeys(["sales.order.plan"])).toEqual([
      "sales.orders",
    ]);
    expect(availableQuickMenuKeys(["sales.quotation.cost"])).toEqual([
      "sales.quotations",
    ]);
    expect(availableQuickMenuKeys(["sales.quotation.contact"])).toEqual([
      "sales.quotations",
      "sales.orders",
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
    ).toEqual(["admin.access", "admin.aiUsage"]);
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
    const CUSTOMER_TILES = ["planner.customers", "planner.customerProblems"];
    expect(availableQuickMenuKeys(["masterData.customer.read"])).toEqual(
      CUSTOMER_TILES,
    );
    expect(
      availableQuickMenuKeys([
        "masterData.warehouse.read",
        "masterData.customer.read",
      ]),
    ).toEqual(CUSTOMER_TILES);
    // Saving a problem asks for both: to edit customers, and to see them.
    expect(availableQuickMenuKeys(["masterData.customer.manage"])).toEqual([]);
    expect(
      availableQuickMenuKeys([
        "masterData.customer.read",
        "masterData.customer.manage",
      ]),
    ).toEqual([...CUSTOMER_TILES, "planner.newProblem"]);
    expect(availableQuickMenuKeys(["hr.team.review"])).toEqual([]);
    expect(
      availableQuickMenuKeys(["hr.self.access", "hr.team.review"]),
    ).toEqual(expect.arrayContaining(["hr.team", "hr.approvals"]));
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

  it("leads the first tiles with pallets, and leaves staff outside the warehouse theirs", () => {
    const tiles = (granted: readonly string[]) =>
      defaultPinnedKeys(availableQuickMenuKeys(granted));
    const warehouse = [
      "masterData.warehouse.read",
      "masterData.storageLayout.read",
    ];
    const lead = [
      "planner.palletFloor",
      "planner.palletJobs",
      "planner.storageMap",
      "planner.finishedGoods",
    ];
    expect(tiles([...warehouse, "hr.self.access"])).toEqual([
      ...lead,
      "hr.today",
      "hr.leave",
    ]);
    expect(tiles(warehouse)).toEqual([
      ...lead,
      "planner.jobScan",
      "planner.storageLocations",
    ]);
    // Whoever may change customers saves their problems from Home.
    expect(
      tiles([
        ...warehouse,
        "hr.self.access",
        "masterData.customer.read",
        "masterData.customer.manage",
      ]),
    ).toEqual([...lead, "planner.newProblem", "hr.today"]);
    expect(tiles(["hr.self.access"])).toEqual([
      "hr.announcements",
      "hr.leave",
      "hr.payslips",
      "hr.notifications",
      "hr.today",
      "hr.requests",
    ]);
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
