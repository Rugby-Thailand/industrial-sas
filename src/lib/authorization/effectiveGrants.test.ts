import { describe, expect, it } from "vitest";

import {
  ACCESS_PERMISSION,
  BUILDING_PERMISSION,
  CUSTOMER_RECORD_PERMISSION,
  HOLIDAY_PERMISSION,
  HR_PERMISSION,
  NAVIGATION_PERMISSION,
  PROCUREMENT_PERMISSION,
  PROCUREMENT_REQUEST_PERMISSION,
  SCAN_RECORDS_PERMISSION,
} from "../../../convex/model/authorization/navigationPermissions";

import {
  canPerformAction,
  createActionChecker,
  legacyCodeFor,
  resolveFeatureCell,
} from "./effectiveGrants";

describe("effectiveGrants", () => {
  describe("Customers (legacy vs granular vs switched-off)", () => {
    it("grants create, update and archive from legacy customerManage in legacy and shadow modes", () => {
      for (const permissionMode of ["legacy", "shadow", undefined] as const) {
        const can = createActionChecker({
          permissionMode,
          grantedCodes: [
            NAVIGATION_PERMISSION.customers,
            NAVIGATION_PERMISSION.customerManage,
          ],
          switchedOffKeys: [],
        });

        expect(can("customers", "read")).toBe(true);
        expect(can("customers", "create")).toBe(true);
        expect(can("customers", "update")).toBe(true);
        expect(can("customers", "archive")).toBe(true);
        expect(can("customers", "delete")).toBe(true);
      }
    });

    it("separates create, update and archive in granular mode", () => {
      const canUpdateOnly = createActionChecker({
        permissionMode: "granular",
        grantedCodes: [
          NAVIGATION_PERMISSION.customers,
          NAVIGATION_PERMISSION.customerManage,
        ],
      });
      expect(canUpdateOnly("customers", "read")).toBe(true);
      expect(canUpdateOnly("customers", "update")).toBe(true);
      expect(canUpdateOnly("customers", "create")).toBe(false);
      expect(canUpdateOnly("customers", "archive")).toBe(false);

      const canCreateOnly = createActionChecker({
        permissionMode: "granular",
        grantedCodes: [
          NAVIGATION_PERMISSION.customers,
          CUSTOMER_RECORD_PERMISSION.create,
        ],
      });
      expect(canCreateOnly("customers", "create")).toBe(true);
      expect(canCreateOnly("customers", "update")).toBe(false);
      expect(canCreateOnly("customers", "archive")).toBe(false);

      const canArchiveOnly = createActionChecker({
        permissionMode: "granular",
        grantedCodes: [
          NAVIGATION_PERMISSION.customers,
          CUSTOMER_RECORD_PERMISSION.archive,
        ],
      });
      expect(canArchiveOnly("customers", "archive")).toBe(true);
      expect(canArchiveOnly("customers", "delete")).toBe(true);
      expect(canArchiveOnly("customers", "create")).toBe(false);
      expect(canArchiveOnly("customers", "update")).toBe(false);
    });

    it("hides only customer archive when customers.archive rollout switch is off (E5.1)", () => {
      const can = createActionChecker({
        permissionMode: "granular",
        grantedCodes: [
          NAVIGATION_PERMISSION.customers,
          CUSTOMER_RECORD_PERMISSION.create,
          NAVIGATION_PERMISSION.customerManage,
          CUSTOMER_RECORD_PERMISSION.archive,
        ],
        switchedOffKeys: ["customers.archive"],
      });

      expect(can("customers", "read")).toBe(true);
      expect(can("customers", "create")).toBe(true);
      expect(can("customers", "update")).toBe(true);
      expect(can("customers", "archive")).toBe(false);
      expect(can("customers", "delete")).toBe(false);
    });
  });

  describe("Buildings (legacy vs granular)", () => {
    it("maps legacy storageLayoutManage to create/update and storageLayoutActivate to archive/activate", () => {
      const manageOnly = createActionChecker({
        permissionMode: "legacy",
        grantedCodes: [
          NAVIGATION_PERMISSION.storageLayouts,
          NAVIGATION_PERMISSION.storageLayoutManage,
        ],
      });
      expect(manageOnly("buildings", "read")).toBe(true);
      expect(manageOnly("buildings", "create")).toBe(true);
      expect(manageOnly("buildings", "update")).toBe(true);
      expect(manageOnly("buildings", "archive")).toBe(false);
      expect(manageOnly("buildings", "activate")).toBe(false);

      const activateOnly = createActionChecker({
        permissionMode: "legacy",
        grantedCodes: [
          NAVIGATION_PERMISSION.storageLayouts,
          NAVIGATION_PERMISSION.storageLayoutActivate,
        ],
      });
      expect(activateOnly("buildings", "create")).toBe(false);
      expect(activateOnly("buildings", "update")).toBe(false);
      expect(activateOnly("buildings", "archive")).toBe(true);
      expect(activateOnly("buildings", "activate")).toBe(true);
      expect(activateOnly("buildings", "extra", "activate")).toBe(true);
    });

    it("enforces distinct create, update, archive and activate cells in granular mode", () => {
      const can = createActionChecker({
        permissionMode: "granular",
        grantedCodes: [
          NAVIGATION_PERMISSION.storageLayouts,
          BUILDING_PERMISSION.update,
        ],
      });
      expect(can("buildings", "read")).toBe(true);
      expect(can("buildings", "update")).toBe(true);
      expect(can("buildings", "create")).toBe(false);
      expect(can("buildings", "archive")).toBe(false);
      expect(can("buildings", "activate")).toBe(false);
      // Buildings Update never grants bundled finished-goods/layout manage.
      expect(can("finishedGoodsLayoutOperations", "update")).toBe(false);

      const archiveOnly = createActionChecker({
        permissionMode: "granular",
        grantedCodes: [
          NAVIGATION_PERMISSION.storageLayouts,
          BUILDING_PERMISSION.archive,
        ],
      });
      expect(archiveOnly("buildings", "archive")).toBe(true);
      expect(archiveOnly("buildings", "activate")).toBe(false);
    });
  });

  describe("Scanned records (legacy vs granular vs switched-off)", () => {
    it("maps legacy storageLayout read/manage in legacy mode and splits all 4 actions in granular mode", () => {
      const legacy = createActionChecker({
        permissionMode: "legacy",
        grantedCodes: [
          NAVIGATION_PERMISSION.storageLayouts,
          NAVIGATION_PERMISSION.storageLayoutManage,
        ],
      });
      expect(legacy("scanRecords", "read")).toBe(true);
      expect(legacy("scanRecords", "create")).toBe(true);
      expect(legacy("scanRecords", "update")).toBe(true);
      expect(legacy("scanRecords", "delete")).toBe(true);
      // Permanent delete row does not accept "archive".
      expect(legacy("scanRecords", "archive")).toBe(false);

      const granular = createActionChecker({
        permissionMode: "granular",
        grantedCodes: [
          SCAN_RECORDS_PERMISSION.read,
          SCAN_RECORDS_PERMISSION.update,
        ],
      });
      expect(granular("scanRecords", "read")).toBe(true);
      expect(granular("scanRecords", "create")).toBe(false);
      expect(granular("scanRecords", "update")).toBe(true);
      expect(granular("scanRecords", "delete")).toBe(false);
    });

    it("blocks all Scanned records actions when finishedGoods.scanRecords switch is off", () => {
      for (const permissionMode of ["granular"] as const) {
        const can = createActionChecker({
          permissionMode,
          grantedCodes: [
            NAVIGATION_PERMISSION.storageLayouts,
            NAVIGATION_PERMISSION.storageLayoutManage,
            SCAN_RECORDS_PERMISSION.read,
            SCAN_RECORDS_PERMISSION.create,
            SCAN_RECORDS_PERMISSION.update,
            SCAN_RECORDS_PERMISSION.delete,
          ],
          switchedOffKeys: ["finishedGoods.scanRecords"],
        });
        expect(can("scanRecords", "read")).toBe(false);
        expect(can("scanRecords", "create")).toBe(false);
        expect(can("scanRecords", "update")).toBe(false);
        expect(can("scanRecords", "delete")).toBe(false);
      }
    });
    it("ignores rollout switches for legacy-mapped cells outside granular mode, like the server (E7.4)", () => {
      for (const permissionMode of ["legacy", "shadow"] as const) {
        const can = createActionChecker({
          permissionMode,
          grantedCodes: [
            NAVIGATION_PERMISSION.storageLayouts,
            NAVIGATION_PERMISSION.storageLayoutManage,
          ],
          // A missing switch row reads as off.
          switchedOffKeys: ["finishedGoods.scanRecords", "customers.archive"],
        });
        expect(can("scanRecords", "read")).toBe(true);
        expect(can("scanRecords", "delete")).toBe(true);
      }
    });

    it("still enforces switches on cells with no legacy code in every mode", () => {
      const can = createActionChecker({
        permissionMode: "legacy",
        grantedCodes: ["access.roles.read", "access.roles.manage"],
        switchedOffKeys: ["access.roles"],
      });
      expect(can("accessAdministration", "read")).toBe(false);
      const on = createActionChecker({
        permissionMode: "legacy",
        grantedCodes: ["access.roles.read", "access.roles.manage"],
        switchedOffKeys: [],
      });
      expect(on("accessAdministration", "read")).toBe(true);
    });
  });

  describe("Company holidays (legacy vs granular)", () => {
    it("maps hr.admin.manage in legacy mode and enforces granular cells in granular mode", () => {
      const legacy = createActionChecker({
        permissionMode: "legacy",
        grantedCodes: [HR_PERMISSION.adminManage],
      });
      expect(legacy("companyHolidays", "read")).toBe(true);
      expect(legacy("companyHolidays", "create")).toBe(true);
      expect(legacy("companyHolidays", "update")).toBe(true);
      expect(legacy("companyHolidays", "delete")).toBe(true);

      const createWithoutUpdate = createActionChecker({
        permissionMode: "granular",
        grantedCodes: [HOLIDAY_PERMISSION.read, HOLIDAY_PERMISSION.create],
      });
      expect(createWithoutUpdate("companyHolidays", "read")).toBe(true);
      expect(createWithoutUpdate("companyHolidays", "create")).toBe(true);
      expect(createWithoutUpdate("companyHolidays", "update")).toBe(false);
      expect(createWithoutUpdate("companyHolidays", "delete")).toBe(false);
    });
  });

  describe("Purchase requests (own) (legacy vs granular)", () => {
    it("maps procurement.request.own in legacy mode and never offers delete", () => {
      const legacy = createActionChecker({
        permissionMode: "legacy",
        grantedCodes: [PROCUREMENT_PERMISSION.requestOwn],
      });
      expect(legacy("purchaseRequestsOwn", "read")).toBe(true);
      expect(legacy("purchaseRequestsOwn", "create")).toBe(true);
      expect(legacy("purchaseRequestsOwn", "update")).toBe(true);
      expect(legacy("purchaseRequestsOwn", "delete")).toBe(false);
      expect(legacy("purchaseRequestsOwn", "archive")).toBe(false);

      const granularCreate = createActionChecker({
        permissionMode: "granular",
        grantedCodes: [
          PROCUREMENT_PERMISSION.requestOwn,
          PROCUREMENT_REQUEST_PERMISSION.create,
        ],
      });
      expect(granularCreate("purchaseRequestsOwn", "read")).toBe(true);
      expect(granularCreate("purchaseRequestsOwn", "create")).toBe(true);
      expect(granularCreate("purchaseRequestsOwn", "update")).toBe(false);
      expect(granularCreate("purchaseRequestsOwn", "delete")).toBe(false);
    });
  });

  describe("Access administration & edge cases", () => {
    it("respects access.roles rollout switch and accepts granular codes in legacy mode if already granted", () => {
      expect(
        canPerformAction(
          {
            permissionMode: "legacy",
            grantedCodes: [CUSTOMER_RECORD_PERMISSION.create],
          },
          "customers",
          "create",
        ),
      ).toBe(true);

      const switchedOff = createActionChecker({
        permissionMode: "granular",
        grantedCodes: [
          ACCESS_PERMISSION.rolesRead,
          ACCESS_PERMISSION.rolesManage,
        ],
        switchedOffKeys: ["access.roles"],
      });
      expect(switchedOff("accessAdministration", "read")).toBe(false);
      expect(switchedOff("accessAdministration", "update")).toBe(false);
    });

    it("returns false for unknown features, unknown actions, and extra without extraKey", () => {
      const can = createActionChecker({
        permissionMode: "granular",
        grantedCodes: [NAVIGATION_PERMISSION.storageLayoutActivate],
      });
      expect(can("nonexistent", "read")).toBe(false);
      expect(can("buildings", "extra")).toBe(false);
      expect(can("buildings", "unknownAction")).toBe(false);
      expect(
        resolveFeatureCell("purchaseRequestsOwn", "delete"),
      ).toBeUndefined();
      expect(legacyCodeFor(ACCESS_PERMISSION.rolesRead)).toBe(
        ACCESS_PERMISSION.rolesRead,
      );
    });
  });
});
