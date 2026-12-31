import "../fixtures/policy-fixture-permissions";

import { describe, expect, it } from "vitest";

import {
  DEFAULT_ROLES,
  PERMISSION_CATALOGUE,
  evaluateAuthorization,
  type AuthorizationInput,
} from "../../convex/lib/permissions";

/**
 * The shipping catalogue (an inline snapshot of the feature registry) and the
 * role matrix, written out. A change to either is a reviewed authorization
 * change (CODEOWNERS covers this file and `convex/lib/permissions.ts`), never
 * a silent side effect.
 */
const PLANNER = [
  "masterData.warehouse.read",
  "masterData.storageLayout.read",
  "masterData.storageLayout.manage",
  "finishedGoods.operations.manage",
  "masterData.storageLayout.activate",
  "masterData.storageLayout.create",
  "masterData.storageLayout.update",
  "masterData.storageLayout.archive",
  "finishedGoods.scanRecords.read",
  "finishedGoods.scanRecords.create",
  "finishedGoods.scanRecords.update",
  "finishedGoods.scanRecords.delete",
  "finishedGoods.dashboard.read",
  "finishedGoods.dashboard.configure",
];
const HR = [
  "hr.self.access",
  "hr.team.review",
  "hr.people.read",
  "hr.people.manage",
  "hr.private.read",
  "hr.private.manage",
  "hr.requests.manage",
  "hr.schedule.manage",
  "hr.warnings.manage",
  "hr.announcements.manage",
  "hr.payslips.manage",
  "hr.rules.manage",
  "hr.period.close",
  "hr.period.export",
  "hr.holidays.read",
  "hr.holidays.create",
  "hr.holidays.update",
  "hr.holidays.delete",
  "access.basicRoles.assign",
];
const STOCK = [
  "stock.pallets.move",
  "stock.goods.handle",
  "stock.count",
  "stock.plan",
  "stock.approve",
  "stock.places",
  "stock.costs",
];
const SHIPPING_ROLES: Record<string, readonly string[]> = {
  ORG_ADMIN: [
    ...PLANNER,
    ...STOCK,
    ...HR,
    "aiUsage.read",
    "aiUsage.configure",
    "masterData.customer.read",
    "masterData.customer.manage",
    "masterData.customer.create",
    "masterData.customer.archive",
    "access.roles.read",
    "access.roles.manage",
  ],
  WAREHOUSE_MANAGER: [...PLANNER, ...STOCK],
  HR_EMPLOYEE: ["hr.self.access"],
  HR_SUPERVISOR: ["hr.self.access", "hr.team.review"],
  HR_OFFICER: [
    "hr.self.access",
    "hr.team.review",
    "hr.people.read",
    "hr.people.manage",
    "hr.private.read",
    "hr.private.manage",
    "hr.requests.manage",
    "hr.schedule.manage",
    "hr.announcements.manage",
    "hr.holidays.read",
    "hr.holidays.create",
    "hr.holidays.update",
    "access.basicRoles.assign",
  ],
  HR_ADMIN: HR,
  PAYROLL_OFFICER: [
    "hr.self.access",
    "hr.people.read",
    "hr.private.read",
    "hr.period.export",
    "hr.payslips.manage",
    "hr.payroll.read",
    "hr.payroll.manage",
    "hr.payroll.pay",
  ],
  PAYROLL_APPROVER: [
    "hr.self.access",
    "hr.people.read",
    "hr.payroll.read",
    "hr.payroll.approve",
  ],
  SUPERVISOR: [
    "masterData.warehouse.read",
    "masterData.storageLayout.read",
    "finishedGoods.scanRecords.read",
    "finishedGoods.dashboard.read",
  ],
  SALES_CONTACT: [
    "sales.quotation.contact",
    "masterData.customer.read",
    "masterData.customer.create",
  ],
  SALES_COST: ["sales.quotation.cost"],
  SALES_PRICE: ["sales.quotation.price"],
  SALES_APPROVER: ["sales.quotation.approve"],
  SALES_PLANNER: ["sales.order.plan"],
};

const base = (
  overrides: Partial<AuthorizationInput> = {},
): AuthorizationInput => ({
  permissionCode: "masterData.storageLayout.manage",
  actorUserId: "user_actor",
  membershipStatus: "ACTIVE",
  membershipEffectiveFrom: 0,
  scopeMode: "WAREHOUSE_SCOPED",
  warehouseIds: new Set(["warehouse_a"]),
  targetWarehouseId: "warehouse_a",
  grantedPermissionCodes: new Set(["masterData.storageLayout.manage"]),
  now: 10_000,
  maxStepUpAgeMs: 5_000,
  ...overrides,
});

describe("code-owned permission policy", () => {
  it("ships exactly the reviewed catalogue, with no elevated flags", () => {
    expect(PERMISSION_CATALOGUE.map(({ code, scope }) => `${code} ${scope}`))
      .toMatchInlineSnapshot(`
        [
          "masterData.warehouse.read ORG",
          "masterData.customer.read ORG",
          "masterData.customer.create ORG",
          "masterData.customer.manage ORG",
          "masterData.customer.archive ORG",
          "masterData.storageLayout.read WAREHOUSE",
          "masterData.storageLayout.create WAREHOUSE",
          "masterData.storageLayout.update WAREHOUSE",
          "masterData.storageLayout.archive WAREHOUSE",
          "masterData.storageLayout.activate WAREHOUSE",
          "masterData.storageLayout.manage WAREHOUSE",
          "finishedGoods.operations.manage WAREHOUSE",
          "stock.pallets.move WAREHOUSE",
          "stock.goods.handle WAREHOUSE",
          "stock.count WAREHOUSE",
          "stock.plan WAREHOUSE",
          "stock.approve WAREHOUSE",
          "stock.places WAREHOUSE",
          "stock.costs WAREHOUSE",
          "finishedGoods.scanRecords.read WAREHOUSE",
          "finishedGoods.scanRecords.create WAREHOUSE",
          "finishedGoods.scanRecords.update WAREHOUSE",
          "finishedGoods.scanRecords.delete WAREHOUSE",
          "finishedGoods.dashboard.read WAREHOUSE",
          "finishedGoods.dashboard.configure WAREHOUSE",
          "customerLine.groups.read ORG",
          "customerLine.groups.manage ORG",
          "customerLine.reply.send ORG",
          "customerLine.connection.manage ORG",
          "sales.quotation.contact ORG",
          "sales.quotation.cost ORG",
          "sales.quotation.price ORG",
          "sales.quotation.approve ORG",
          "sales.order.plan ORG",
          "hr.self.access ORG",
          "hr.team.review ORG",
          "hr.people.read ORG",
          "hr.people.manage ORG",
          "hr.private.read ORG",
          "hr.private.manage ORG",
          "hr.requests.manage ORG",
          "hr.schedule.manage ORG",
          "hr.warnings.manage ORG",
          "hr.announcements.manage ORG",
          "hr.payslips.manage ORG",
          "hr.rules.manage ORG",
          "access.basicRoles.assign ORG",
          "hr.period.close ORG",
          "hr.period.export ORG",
          "hr.payroll.read ORG",
          "hr.payroll.manage ORG",
          "hr.payroll.approve ORG",
          "hr.payroll.pay ORG",
          "hr.holidays.read ORG",
          "hr.holidays.create ORG",
          "hr.holidays.update ORG",
          "hr.holidays.delete ORG",
          "procurement.request.own ORG",
          "procurement.request.create ORG",
          "procurement.request.update ORG",
          "procurement.approval.decide ORG",
          "procurement.policy.manage ORG",
          "procurement.release.manage ORG",
          "procurement.sourcing.manage ORG",
          "procurement.order.release ORG",
          "procurement.receipt.record ORG",
          "procurement.finance.read ORG",
          "aiUsage.read ORG",
          "aiUsage.configure ORG",
          "staffLine.read ORG",
          "staffLine.manage ORG",
          "access.roles.read ORG",
          "access.roles.manage ORG",
        ]
      `);
    for (const definition of PERMISSION_CATALOGUE) {
      expect(definition).toMatchObject({
        requiresStepUp: false,
        requiresMakerChecker: false,
        requiresThreshold: false,
      });
      expect(Object.isFrozen(definition)).toBe(true);
      expect(definition.code).toMatch(/^[a-z][A-Za-z]*(?:\.[a-z][A-Za-z]*)+$/);
    }
    expect(Object.isFrozen(PERMISSION_CATALOGUE)).toBe(true);
  });

  it("ships the reviewed default role matrix and grants no platform code", () => {
    expect(DEFAULT_ROLES.map(({ key }) => key)).toEqual(
      Object.keys(SHIPPING_ROLES),
    );
    for (const role of DEFAULT_ROLES) {
      expect(role.permissionCodes).toEqual(SHIPPING_ROLES[role.key]);
      expect(new Set(role.permissionCodes).size).toBe(
        role.permissionCodes.length,
      );
      expect(
        role.permissionCodes.every((code) => !code.startsWith("platform.")),
      ).toBe(true);
    }
  });

  it("fails closed for unknown, platform, inactive, ungranted, and foreign-warehouse access", () => {
    expect(
      evaluateAuthorization(
        base({ permissionCode: "invented.permission.use" }),
      ),
    ).toMatchObject({ allowed: false, reason: "NO_PERMISSION" });
    expect(
      evaluateAuthorization(base({ permissionCode: "platform.tenant.read" })),
    ).toMatchObject({ allowed: false, reason: "NO_PERMISSION" });
    expect(
      evaluateAuthorization(base({ membershipStatus: "REVOKED" })),
    ).toMatchObject({ allowed: false, reason: "INACTIVE_MEMBERSHIP" });
    expect(
      evaluateAuthorization(base({ membershipStatus: "SUSPENDED" })),
    ).toMatchObject({ allowed: false, reason: "INACTIVE_MEMBERSHIP" });
    expect(
      evaluateAuthorization(base({ membershipEffectiveFrom: 20_000 })),
    ).toMatchObject({ allowed: false, reason: "INACTIVE_MEMBERSHIP" });
    expect(
      evaluateAuthorization(base({ membershipEffectiveTo: 10_000 })),
    ).toMatchObject({ allowed: false, reason: "INACTIVE_MEMBERSHIP" });
    expect(
      evaluateAuthorization(base({ grantedPermissionCodes: new Set() })),
    ).toMatchObject({ allowed: false, reason: "NO_PERMISSION" });
    expect(
      evaluateAuthorization(base({ targetWarehouseId: "warehouse_b" })),
    ).toMatchObject({ allowed: false, reason: "OUT_OF_WAREHOUSE_SCOPE" });
    expect(evaluateAuthorization(base())).toMatchObject({ allowed: true });
  });

  it("does not let a supervisor manage a layout", () => {
    expect(
      evaluateAuthorization(
        base({
          grantedPermissionCodes: new Set(SHIPPING_ROLES.SUPERVISOR),
        }),
      ),
    ).toMatchObject({ allowed: false, reason: "NO_PERMISSION" });
  });

  it("still enforces the dormant threshold, maker-checker, step-up and entitlement layers", () => {
    // `fixture.transaction.reverse` is test-only (see
    // tests/fixtures/policy-fixture-permissions.ts); the layers ship today.
    const privileged = {
      permissionCode: "fixture.transaction.reverse",
      grantedPermissionCodes: new Set(["fixture.transaction.reverse"]),
      thresholdExceeded: true,
      thresholdApproved: true,
      approvalSatisfied: true,
      makerUserId: "user_maker",
      reverifiedAt: 9_000,
    } satisfies Partial<AuthorizationInput>;

    expect(evaluateAuthorization(base(privileged))).toMatchObject({
      allowed: true,
    });
    expect(
      evaluateAuthorization(base({ ...privileged, thresholdApproved: false })),
    ).toMatchObject({ allowed: false, reason: "THRESHOLD_EXCEEDED" });
    expect(
      evaluateAuthorization(base({ ...privileged, makerUserId: "user_actor" })),
    ).toMatchObject({ allowed: false, reason: "APPROVAL_REQUIRED" });
    expect(
      evaluateAuthorization(base({ ...privileged, reverifiedAt: 1_000 })),
    ).toMatchObject({ allowed: false, reason: "REVERIFICATION_REQUIRED" });
    expect(
      evaluateAuthorization(base({ ...privileged, reverifiedAt: 20_000 })),
    ).toMatchObject({ allowed: false, reason: "REVERIFICATION_REQUIRED" });
    expect(
      evaluateAuthorization(
        base({
          ...privileged,
          entitlementRequired: true,
          entitlementEnabled: false,
        }),
      ),
    ).toMatchObject({ allowed: false, reason: "ENTITLEMENT_DISABLED" });
  });

  it("permits organization-wide membership across warehouses but still needs a target", () => {
    expect(
      evaluateAuthorization(
        base({ scopeMode: "ORG_WIDE", targetWarehouseId: "any" }),
      ),
    ).toMatchObject({ allowed: true });
    const withoutTarget = base({ scopeMode: "ORG_WIDE" });
    Reflect.deleteProperty(withoutTarget, "targetWarehouseId");
    expect(evaluateAuthorization(withoutTarget)).toMatchObject({
      allowed: false,
      reason: "OUT_OF_WAREHOUSE_SCOPE",
    });
  });
});
