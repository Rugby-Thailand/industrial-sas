import { describe, expect, it } from "vitest";

import {
  effectiveDestinationPermissions,
  STATIC_DESTINATIONS,
} from "../../../src/lib/navigation";
import { PROCUREMENT_ENTRY_PERMISSION_CODES } from "../authorization/navigationPermissions";
import {
  DEFAULT_QUICK_MENU_ORDER,
  HOME_ELIGIBILITY_PERMISSIONS,
  MENU_READ_SWITCH_KEYS,
  MODULE_ENTRY_PERMISSION,
  QUICK_MENU_CATALOG,
  QUICK_MENU_KEYS,
  QUICK_MENU_PERMISSION_CODES,
  availableQuickMenuKeys,
  defaultPinnedKeys,
  menuGrantedCodes,
  pinnedKeysProblem,
  quickMenuPermissions,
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

  describe("Scanned records follows its own Read in granular organizations (E1.2, E3.1, E5.1, E7.4)", () => {
    const WAREHOUSE = "masterData.warehouse.read";
    const BUILDINGS_READ = "masterData.storageLayout.read";
    const SCAN_READ = "finishedGoods.scanRecords.read";
    const SWITCH = "finishedGoods.scanRecords";
    const scanTile = (
      held: readonly string[],
      mode: "legacy" | "shadow" | "granular" | undefined,
      switchedOff: readonly string[] = [],
    ) =>
      availableQuickMenuKeys(
        menuGrantedCodes(held, mode, switchedOff),
      ).includes("planner.jobScanRecords");

    it("shows the tile on Scanned records Read alone and not on Buildings Read", () => {
      expect(scanTile([WAREHOUSE, SCAN_READ], "granular")).toBe(true);
      expect(scanTile([WAREHOUSE, BUILDINGS_READ], "granular")).toBe(false);
      expect(
        availableQuickMenuKeys(
          menuGrantedCodes([WAREHOUSE, BUILDINGS_READ], "granular"),
        ),
      ).toContain("planner.storageLayouts");
    });

    it("hides the tile when the Scanned records switch is off", () => {
      expect(MENU_READ_SWITCH_KEYS).toContain(SWITCH);
      expect(scanTile([WAREHOUSE, SCAN_READ], "granular", [SWITCH])).toBe(
        false,
      );
    });

    it.each([undefined, "legacy", "shadow"] as const)(
      "keeps today's Buildings Read gate in %s mode, whatever the switch",
      (mode) => {
        expect(scanTile([WAREHOUSE, BUILDINGS_READ], mode, [SWITCH])).toBe(
          true,
        );
        expect(scanTile([WAREHOUSE, SCAN_READ], mode)).toBe(false);
        expect(
          availableQuickMenuKeys(
            menuGrantedCodes([WAREHOUSE, BUILDINGS_READ], mode),
          ),
        ).toEqual(
          availableQuickMenuKeys([WAREHOUSE, BUILDINGS_READ, SCAN_READ]),
        );
      },
    );

    it("asks the server for the bundled code that decides legacy mode", () => {
      expect(QUICK_MENU_PERMISSION_CODES).toEqual(
        expect.arrayContaining([BUILDINGS_READ, SCAN_READ]),
      );
    });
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
