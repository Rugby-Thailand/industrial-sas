import type { Doc, Id } from "../_generated/dataModel";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import { TENANT_INDEX_MAX_PAGE_SIZE } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { NAVIGATION_PERMISSION } from "../model/authorization/navigationPermissions";
import { readOnce } from "./childWrites";

// Reserve one row for lookahead within the tenant accessor's take limit.
const MAX_WAREHOUSES = TENANT_INDEX_MAX_PAGE_SIZE - 1;

interface CustomerWarehouseStart {
  readonly key: string;
}

interface AllowedCustomerWarehouses {
  readonly hasWarehouseRead: boolean;
  readonly hasWarehouseOperations: boolean;
  readonly orgWide: boolean;
  readonly warehouses: readonly Doc<"warehouses">[];
  readonly byId: ReadonlyMap<Id<"warehouses">, Doc<"warehouses">>;
  readonly complete: boolean;
  readonly nextStart?: CustomerWarehouseStart;
}

/** Whether the current member holds `masterData.customer.read`. */
export async function canReadCustomers(
  ctx: TenantFunctionContext,
): Promise<boolean> {
  const grants = await grantedPermissionsAmong(ctx, [
    NAVIGATION_PERMISSION.customers,
  ]);
  return grants.includes(NAVIGATION_PERMISSION.customers);
}

/**
 * Strip customer-link metadata from a finished-goods product document when the
 * caller does not hold `masterData.customer.read`. Keeps `customerReference`
 * untouched for warehouse staff.
 */
export function projectProductCustomerFields<
  T extends {
    customerId?: Id<"customers">;
    customerLinkSource?: "AUTO" | "MANUAL" | "UNLINKED";
  },
>(product: T, allowCustomerRead: boolean): T {
  if (allowCustomerRead) return product;
  const {
    customerId: _customerId,
    customerLinkSource: _customerLinkSource,
    ...rest
  } = product;
  return rest as T;
}

/**
 * Exact warehouse access check for mutations and single-record validation.
 * Works independently of the bounded warehouse inventory.
 */
export async function canAccessWarehouse(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
): Promise<boolean> {
  return (await accessibleWarehouse(ctx, warehouseId)) !== null;
}

/**
 * The product when this member may see it: Buildings Read, and a warehouse in
 * their scope. The grant, each warehouse and each product are read once per
 * request, however many records link to them.
 */
export function readableProducts(ctx: TenantFunctionContext) {
  const granted = readOnce(
    async (code: typeof NAVIGATION_PERMISSION.storageLayouts) =>
      (await grantedPermissionsAmong(ctx, [code])).includes(code),
  );
  const canAccess = readOnce((warehouseId: Id<"warehouses">) =>
    canAccessWarehouse(ctx, warehouseId),
  );
  return readOnce(async (productId: Id<"finishedGoodsProducts">) => {
    const product = await ctx.tenantDb.get<Doc<"finishedGoodsProducts">>(
      "finishedGoodsProducts",
      productId,
    );
    return product &&
      (await granted(NAVIGATION_PERMISSION.storageLayouts)) &&
      (await canAccess(product.warehouseId))
      ? product
      : null;
  });
}

async function accessibleWarehouse(
  ctx: TenantFunctionContext,
  warehouseId: string,
): Promise<Doc<"warehouses"> | null> {
  const warehouse = await ctx.tenantDb.get<Doc<"warehouses">>(
    "warehouses",
    warehouseId,
  );
  if (!warehouse || warehouse.status !== "ACTIVE") return null;
  if (ctx.tenant.membership.scopeMode === "ORG_WIDE") return warehouse;
  const membershipWarehouse = await ctx.tenantDb
    .byIndex<Doc<"membershipWarehouses">>(
      "membershipWarehouses",
      "by_orgId_membershipId_warehouseId",
      [
        { field: "membershipId", value: ctx.tenant.membership._id },
        { field: "warehouseId", value: warehouse._id },
      ],
    )
    .unique();
  return membershipWarehouse ? warehouse : null;
}

/**
 * Active warehouses the current member may read or work in for linked jobs
 * and products. Customers themselves are organization records; linked
 * warehouse data is shown only when the member also holds Buildings Read,
 * and scans are linked with Finished Goods operations.
 * Inventory keys are warehouse codes for organization-wide access and
 * warehouse IDs for scoped access. Continuations include the lookahead key.
 */
export async function allowedCustomerWarehouses(
  ctx: TenantFunctionContext,
  start?: CustomerWarehouseStart,
  /** Narrow the inventory to this one warehouse when the member may access it. */
  only?: string,
): Promise<AllowedCustomerWarehouses> {
  const grants = await grantedPermissionsAmong(ctx, [
    NAVIGATION_PERMISSION.storageLayouts,
    NAVIGATION_PERMISSION.finishedGoodsOperations,
  ]);
  const hasWarehouseRead = grants.includes(
    NAVIGATION_PERMISSION.storageLayouts,
  );
  const hasWarehouseOperations = grants.includes(
    NAVIGATION_PERMISSION.finishedGoodsOperations,
  );
  if (!hasWarehouseRead && !hasWarehouseOperations) {
    return {
      hasWarehouseRead: false,
      hasWarehouseOperations: false,
      orgWide: ctx.tenant.membership.scopeMode === "ORG_WIDE",
      warehouses: [],
      byId: new Map(),
      complete: true,
    };
  }

  if (only !== undefined) {
    const warehouse = await accessibleWarehouse(ctx, only);
    const warehouses = warehouse ? [warehouse] : [];
    return {
      hasWarehouseRead,
      hasWarehouseOperations,
      orgWide: ctx.tenant.membership.scopeMode === "ORG_WIDE",
      warehouses,
      byId: new Map(warehouses.map((row) => [row._id, row])),
      complete: true,
    };
  }

  if (ctx.tenant.membership.scopeMode === "ORG_WIDE") {
    const rows = await ctx.tenantDb
      .byIndex<Doc<"warehouses">>(
        "warehouses",
        "by_orgId_status_code",
        [{ field: "status", value: "ACTIVE" }],
        start && {
          field: "code",
          lower: { value: start.key, inclusive: true },
        },
      )
      .take(MAX_WAREHOUSES + 1);
    const warehouses = rows.slice(0, MAX_WAREHOUSES);
    const next = rows[MAX_WAREHOUSES];
    return {
      hasWarehouseRead,
      hasWarehouseOperations,
      orgWide: true,
      warehouses,
      byId: new Map(warehouses.map((warehouse) => [warehouse._id, warehouse])),
      complete: next === undefined,
      ...(next && { nextStart: { key: next.code } }),
    };
  }

  const scope = await ctx.tenantDb
    .byIndex<Doc<"membershipWarehouses">>(
      "membershipWarehouses",
      "by_orgId_membershipId_warehouseId",
      [{ field: "membershipId", value: ctx.tenant.membership._id }],
      start && {
        field: "warehouseId",
        lower: { value: start.key, inclusive: true },
      },
    )
    .take(MAX_WAREHOUSES + 1);
  const next = scope[MAX_WAREHOUSES];
  const docs = await Promise.all(
    scope
      .slice(0, MAX_WAREHOUSES)
      .map((entry) =>
        ctx.tenantDb.get<Doc<"warehouses">>("warehouses", entry.warehouseId),
      ),
  );
  const warehouses = docs.filter(
    (warehouse): warehouse is Doc<"warehouses"> =>
      warehouse !== null && warehouse.status === "ACTIVE",
  );
  return {
    hasWarehouseRead,
    hasWarehouseOperations,
    orgWide: false,
    warehouses,
    byId: new Map(warehouses.map((warehouse) => [warehouse._id, warehouse])),
    complete: next === undefined,
    ...(next && { nextStart: { key: next.warehouseId } }),
  };
}
