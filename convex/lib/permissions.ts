import {
  ACCESS_PERMISSION,
  CUSTOMER_LINE_PERMISSION,
  HR_PERMISSION,
  HR_PERMISSION_CODES,
  ORDER_PERMISSION,
  SALES_PERMISSION,
  type HrPermissionCode,
} from "../model/authorization/navigationPermissions";
import { CODE, FEATURE_CELLS } from "../model/authorization/featureRegistry";
import type { DenialReason, MembershipScopeMode } from "./validators";

export {
  ACCESS_PERMISSION,
  HR_PERMISSION,
  HR_PERMISSION_CODES,
  type HrPermissionCode,
};

export interface PermissionDefinition {
  readonly code: string;
  readonly scope: "ORG" | "WAREHOUSE" | "PLATFORM";
  readonly requiresStepUp: boolean;
  readonly requiresMakerChecker: boolean;
  readonly requiresThreshold: boolean;
}

export const AI_USAGE_PERMISSION_CODES = Object.freeze(
  Object.values(CODE.aiUsage),
);

/** Customers' Read, Update (Manage), Create and Archive cells. */
export const CUSTOMER_PERMISSION_CODES = Object.freeze([
  CODE.customers.read,
  CODE.customers.update,
  CODE.customers.create,
  CODE.customers.delete,
] as const);

export { CUSTOMER_LINE_PERMISSION };
export const CUSTOMER_LINE_PERMISSION_CODES = Object.freeze(
  Object.values(CUSTOMER_LINE_PERMISSION),
);

/** Granted to the seeded ORG_ADMIN only by opt-in provisioning. */
export const STAFF_LINE_PERMISSION_CODES: readonly string[] = Object.freeze(
  Object.values(CODE.staffLine),
);

/** Every registry cell, at the scope its row declares; no elevated flags. */
export const PERMISSION_CATALOGUE: readonly PermissionDefinition[] =
  Object.freeze(
    FEATURE_CELLS.map(({ code, scope }) =>
      Object.freeze({
        code,
        scope,
        requiresStepUp: false,
        requiresMakerChecker: false,
        requiresThreshold: false,
      }),
    ),
  );
export const PERMISSIONS_BY_CODE: ReadonlyMap<string, PermissionDefinition> =
  new Map(PERMISSION_CATALOGUE.map((entry) => [entry.code, entry]));
interface DefaultRoleDefinition {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly permissionCodes: readonly string[];
}
/**
 * The planner grants, listed explicitly, with the Buildings, Building
 * layouts, Finished Goods operations, Scanned records and Inventory dashboard
 * cells. Deriving them from the whole catalogue would hand every future
 * permission (including private HR data) to warehouse managers.
 */
export const PLANNER_PERMISSION_CODES: readonly string[] = Object.freeze([
  CODE.warehouses.read,
  CODE.buildings.read,
  CODE.buildingLayouts.update,
  CODE.finishedGoodsOperations.update,
  CODE.buildings.activate,
  CODE.buildings.create,
  CODE.buildings.update,
  CODE.buildings.delete,
  ...Object.values(CODE.scanRecords),
  ...Object.values(CODE.inventoryDashboard),
]);
/** The storage map's stock work. Existing roles get it by an upgrade. */
export const STOCK_PERMISSION_CODES: readonly string[] = Object.freeze(
  Object.values(CODE.stock),
);
/**
 * A role's codes without the stock rights. The upgrades from before the
 * storage map tell an untouched role by its codes, and the stock rights come
 * on top of any of them.
 */
export const withoutStockRights = (codes: readonly string[]) =>
  codes.filter((code) => !STOCK_PERMISSION_CODES.includes(code));
/** Every HR code, with Company holidays and giving the basic roles. */
export const HR_ADMIN_PERMISSION_CODES: readonly string[] = Object.freeze([
  ...HR_PERMISSION_CODES,
  ...Object.values(CODE.companyHolidays),
  ACCESS_PERMISSION.basicRolesAssign,
]);
/**
 * Salaries and payroll. Pay is private: of the default roles only Payroll
 * officer and Pay approver hold any of these, and neither manages access. An
 * administrator gives those roles on the Access page, where another
 * administrator confirms them.
 */
export const PAYROLL_PERMISSION_CODES: readonly string[] = Object.freeze(
  Object.values(CODE.hrPayroll),
);
/** The Access page (Q1); only the seeded Org admin holds it by default. */
export const ACCESS_PERMISSION_CODES: readonly string[] = Object.freeze(
  Object.values(CODE.accessAdministration),
);
export const DEFAULT_ROLES: readonly DefaultRoleDefinition[] = Object.freeze([
  {
    key: "ORG_ADMIN",
    name: "Organization administrator",
    description: "Manages building and storage plans and HR attendance.",
    permissionCodes: [
      ...PLANNER_PERMISSION_CODES,
      ...STOCK_PERMISSION_CODES,
      ...HR_ADMIN_PERMISSION_CODES,
      ...AI_USAGE_PERMISSION_CODES,
      ...CUSTOMER_PERMISSION_CODES,
      ...ACCESS_PERMISSION_CODES,
    ],
  },
  {
    key: "WAREHOUSE_MANAGER",
    name: "Warehouse manager",
    description: "Manages plans in assigned warehouses.",
    permissionCodes: [...PLANNER_PERMISSION_CODES, ...STOCK_PERMISSION_CODES],
  },
  {
    key: "HR_EMPLOYEE",
    name: "HR employee",
    description: "Records and reviews their own attendance.",
    permissionCodes: [HR_PERMISSION.selfAccess],
  },
  {
    key: "HR_SUPERVISOR",
    name: "HR supervisor",
    description: "Reviews attendance of assigned direct reports.",
    permissionCodes: [HR_PERMISSION.selfAccess, HR_PERMISSION.teamReview],
  },
  {
    key: "HR_OFFICER",
    name: "HR officer",
    description:
      "Looks after employees, requests, shifts, news and holidays. No rules, warnings, payslips or closing.",
    permissionCodes: [
      HR_PERMISSION.selfAccess,
      HR_PERMISSION.teamReview,
      HR_PERMISSION.peopleRead,
      HR_PERMISSION.peopleManage,
      HR_PERMISSION.privateRead,
      HR_PERMISSION.privateManage,
      HR_PERMISSION.requestsManage,
      HR_PERMISSION.scheduleManage,
      HR_PERMISSION.announcementsManage,
      // Without delete, which is permanent.
      CODE.companyHolidays.read,
      CODE.companyHolidays.create,
      CODE.companyHolidays.update,
      ACCESS_PERMISSION.basicRolesAssign,
    ],
  },
  {
    key: "HR_ADMIN",
    name: "HR administrator",
    description: "Maintains HR setup and closes attendance periods.",
    permissionCodes: HR_ADMIN_PERMISSION_CODES,
  },
  {
    key: "PAYROLL_OFFICER",
    name: "Payroll officer",
    description:
      "Prepares payroll, records payments and imports payslips. Cannot approve pay.",
    permissionCodes: [
      HR_PERMISSION.selfAccess,
      HR_PERMISSION.peopleRead,
      HR_PERMISSION.privateRead,
      HR_PERMISSION.periodExport,
      HR_PERMISSION.payslipsManage,
      CODE.hrPayroll.read,
      CODE.hrPayroll.update,
      CODE.hrPayroll.recordPayment,
    ],
  },
  {
    key: "PAYROLL_APPROVER",
    name: "Pay approver",
    description:
      "Reads and approves payroll. No bank accounts or national IDs.",
    permissionCodes: [
      HR_PERMISSION.selfAccess,
      HR_PERMISSION.peopleRead,
      CODE.hrPayroll.read,
      CODE.hrPayroll.approve,
    ],
  },
  {
    key: "SUPERVISOR",
    name: "Supervisor",
    description: "Views plans in assigned warehouses.",
    permissionCodes: [
      CODE.warehouses.read,
      CODE.buildings.read,
      CODE.scanRecords.read,
      CODE.inventoryDashboard.read,
    ],
  },
  // Quotations, one role for each step. Every organization gets the roles and
  // nobody gets them: an administrator gives them on the Access page.
  {
    key: "SALES_CONTACT",
    name: "Customer contact",
    description:
      "Writes down requests, sends quotations and records the answer. Never sees cost or profit.",
    permissionCodes: [
      SALES_PERMISSION.contact,
      // To choose the customer, or add a new one.
      CODE.customers.read,
      CODE.customers.create,
    ],
  },
  {
    key: "SALES_COST",
    name: "Cost maker",
    description: "Works out the cost of a request. Never sees price or profit.",
    permissionCodes: [SALES_PERMISSION.cost],
  },
  {
    key: "SALES_PRICE",
    name: "Price setter",
    description: "Sets prices and discounts. Sees cost and profit.",
    permissionCodes: [SALES_PERMISSION.price],
  },
  {
    key: "SALES_APPROVER",
    name: "Price approver",
    description:
      "Says yes to a low price and sets the limit. Sees cost and profit.",
    permissionCodes: [SALES_PERMISSION.approve],
  },
  {
    key: "SALES_PLANNER",
    name: "Planner",
    description:
      "Says which delivery days are possible and how orders are made. Never sees a price, cost or profit.",
    permissionCodes: [ORDER_PERMISSION.plan],
  },
]);

export interface AuthorizationInput {
  readonly permissionCode: string;
  readonly actorUserId: string;
  readonly membershipStatus: "ACTIVE" | "SUSPENDED" | "REVOKED";
  readonly membershipEffectiveFrom: number;
  readonly membershipEffectiveTo?: number;
  readonly scopeMode: MembershipScopeMode;
  readonly warehouseIds: ReadonlySet<string>;
  readonly targetWarehouseId?: string;
  readonly grantedPermissionCodes: ReadonlySet<string>;
  readonly now: number;
  readonly reverifiedAt?: number;
  readonly maxStepUpAgeMs: number;
  readonly makerUserId?: string;
  readonly approvalSatisfied?: boolean;
  readonly thresholdExceeded?: boolean;
  readonly thresholdApproved?: boolean;
  readonly entitlementRequired?: boolean;
  readonly entitlementEnabled?: boolean;
}

export type AuthorizationDecision =
  | { readonly allowed: true; readonly permission: PermissionDefinition }
  | {
      readonly allowed: false;
      readonly permission?: PermissionDefinition;
      readonly reason: DenialReason;
    };

const denied = (
  reason: DenialReason,
  permissionDefinition?: PermissionDefinition,
): AuthorizationDecision => ({
  allowed: false,
  reason,
  ...(permissionDefinition === undefined
    ? {}
    : { permission: permissionDefinition }),
});

export function evaluateAuthorization(
  input: AuthorizationInput,
): AuthorizationDecision {
  const definition = PERMISSIONS_BY_CODE.get(input.permissionCode);
  if (definition === undefined || definition.scope === "PLATFORM") {
    return denied("NO_PERMISSION");
  }
  if (
    input.membershipStatus !== "ACTIVE" ||
    input.now < input.membershipEffectiveFrom ||
    (input.membershipEffectiveTo !== undefined &&
      input.now >= input.membershipEffectiveTo)
  ) {
    return denied("INACTIVE_MEMBERSHIP", definition);
  }
  if (!input.grantedPermissionCodes.has(definition.code)) {
    return denied("NO_PERMISSION", definition);
  }
  if (
    definition.scope === "WAREHOUSE" &&
    (input.targetWarehouseId === undefined ||
      (input.scopeMode === "WAREHOUSE_SCOPED" &&
        !input.warehouseIds.has(input.targetWarehouseId)))
  ) {
    return denied("OUT_OF_WAREHOUSE_SCOPE", definition);
  }
  if (input.entitlementRequired && input.entitlementEnabled !== true) {
    return denied("ENTITLEMENT_DISABLED", definition);
  }
  if (
    definition.requiresThreshold &&
    (input.thresholdExceeded === undefined ||
      (input.thresholdExceeded && !input.thresholdApproved))
  ) {
    return denied("THRESHOLD_EXCEEDED", definition);
  }
  if (
    definition.requiresMakerChecker &&
    (!input.approvalSatisfied ||
      input.makerUserId === undefined ||
      input.makerUserId === input.actorUserId)
  ) {
    return denied("APPROVAL_REQUIRED", definition);
  }
  if (
    definition.requiresStepUp &&
    (input.reverifiedAt === undefined ||
      input.reverifiedAt > input.now ||
      input.now - input.reverifiedAt > input.maxStepUpAgeMs)
  ) {
    return denied("REVERIFICATION_REQUIRED", definition);
  }
  return { allowed: true, permission: definition };
}

for (const role of DEFAULT_ROLES) {
  for (const code of role.permissionCodes) {
    const definition = PERMISSIONS_BY_CODE.get(code);
    if (definition === undefined || definition.scope === "PLATFORM") {
      throw new Error(
        `Default role ${role.key} contains an invalid permission.`,
      );
    }
  }
}
