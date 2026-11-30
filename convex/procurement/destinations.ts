import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { TENANT_INDEX_MAX_PAGE_SIZE } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { ok, type Result } from "../model/result";
import { refuse, type Refusal } from "./shared";

/*
 * Receiving destinations are warehouses of the organization, and the
 * membership warehouse scope applies to them as it does elsewhere: an
 * organization-wide member reaches every destination, and a
 * warehouse-scoped member only those named by its `membershipWarehouses`
 * rows. A record whose destination the member cannot reach reads as
 * missing, and lists only show reachable destinations.
 */

type Warehouse = Doc<"warehouses">;
/** The session's member and its tenant-scoped reads. */
type ScopeContext = Pick<TenantFunctionContext, "tenant" | "tenantDb">;

/** Scoped warehouses read up front; any further grant is looked up exactly. */
const MAX_SCOPED = TENANT_INDEX_MAX_PAGE_SIZE - 1;

export type DestinationScope =
  | { readonly all: true; readonly complete: true }
  | {
      readonly all: false;
      readonly ids: readonly string[];
      /** False when the member has more grants than a list reads. */
      readonly complete: boolean;
    };

export async function destinationScope(
  ctx: ScopeContext,
): Promise<DestinationScope> {
  if (ctx.tenant.membership.scopeMode === "ORG_WIDE")
    return { all: true, complete: true };
  const rows = await ctx.tenantDb
    .byIndex<Doc<"membershipWarehouses">>(
      "membershipWarehouses",
      "by_orgId_membershipId_warehouseId",
      [{ field: "membershipId", value: ctx.tenant.membership._id }],
    )
    .take(MAX_SCOPED + 1);
  return {
    all: false,
    ids: rows.slice(0, MAX_SCOPED).map((row) => row.warehouseId),
    complete: rows.length <= MAX_SCOPED,
  };
}

/**
 * Whether the member may reach a destination, exactly: one grant lookup
 * per warehouse and request, never limited by a list bound. A destination
 * keeps its records reachable after its warehouse is deactivated.
 */
export function destinationAccess(ctx: ScopeContext) {
  const cache = new Map<string, Promise<boolean>>();
  return (warehouseId: string): Promise<boolean> => {
    if (ctx.tenant.membership.scopeMode === "ORG_WIDE")
      return Promise.resolve(true);
    let allowed = cache.get(warehouseId);
    if (allowed === undefined) {
      allowed = ctx.tenantDb
        .byIndex<Doc<"membershipWarehouses">>(
          "membershipWarehouses",
          "by_orgId_membershipId_warehouseId",
          [
            { field: "membershipId", value: ctx.tenant.membership._id },
            { field: "warehouseId", value: warehouseId },
          ],
        )
        .unique()
        .then((grant) => grant !== null);
      cache.set(warehouseId, allowed);
    }
    return allowed;
  };
}

/** Whether the member reaches each order's destination, read once per order. */
export function orderAccess(ctx: ScopeContext) {
  const reach = destinationAccess(ctx);
  const cache = new Map<string, Promise<boolean>>();
  return (orderId: string): Promise<boolean> => {
    let allowed = cache.get(orderId);
    if (allowed === undefined) {
      allowed = ctx.tenantDb
        .get<Doc<"procurementOrders">>("procurementOrders", orderId)
        .then((order) =>
          order === null ? false : reach(order.destinationWarehouseId),
        );
      cache.set(orderId, allowed);
    }
    return allowed;
  };
}

/** The row when the member may reach its destination, else null. */
export async function reachable<
  Row extends { readonly destinationWarehouseId: string },
>(ctx: ScopeContext, row: Row | null): Promise<Row | null> {
  return row !== null &&
    (await destinationAccess(ctx)(row.destinationWarehouseId))
    ? row
    : null;
}

/**
 * Read a destination-keyed list: the organization-wide index for an
 * organization-wide member, otherwise the destination index once per
 * scoped warehouse. The caller sorts and bounds the merged rows.
 */
export async function scopedRows<Row>(
  ctx: ScopeContext,
  read: (destinationWarehouseId: string | undefined) => Promise<readonly Row[]>,
): Promise<{ readonly rows: readonly Row[]; readonly complete: boolean }> {
  const scope = await destinationScope(ctx);
  if (scope.all) return { rows: await read(undefined), complete: true };
  const batches = await Promise.all(scope.ids.map((id) => read(id)));
  return { rows: batches.flat(), complete: scope.complete };
}

/** A new record's destination: an active warehouse the member may reach. */
export async function chooseDestination(
  ctx: ScopeContext,
  warehouseId: string,
  field: string,
): Promise<Result<Warehouse, Refusal>> {
  const warehouse = await ctx.tenantDb.get<Warehouse>(
    "warehouses",
    warehouseId,
  );
  if (
    warehouse === null ||
    warehouse.status !== "ACTIVE" ||
    !(await destinationAccess(ctx)(warehouse._id))
  )
    return refuse("DESTINATION_UNAVAILABLE", field);
  return ok(warehouse);
}

export const destinationOption = v.object({
  warehouseId: v.string(),
  code: v.string(),
  name: v.string(),
});

/** Active warehouses the member may choose as a destination, by code. */
export async function destinationOptions(ctx: ScopeContext) {
  const scope = await destinationScope(ctx);
  let warehouses: readonly Warehouse[];
  let complete: boolean;
  if (scope.all) {
    const rows = await ctx.tenantDb
      .byIndex<Warehouse>("warehouses", "by_orgId_status_code", [
        { field: "status", value: "ACTIVE" },
      ])
      .take(MAX_SCOPED + 1);
    warehouses = rows.slice(0, MAX_SCOPED);
    complete = rows.length <= MAX_SCOPED;
  } else {
    const rows = await Promise.all(
      scope.ids.map((id) => ctx.tenantDb.get<Warehouse>("warehouses", id)),
    );
    warehouses = rows
      .filter((row): row is Warehouse => row?.status === "ACTIVE")
      .sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
    complete = scope.complete;
  }
  return {
    items: warehouses.map((row) => ({
      warehouseId: row._id,
      code: row.code,
      name: row.name,
    })),
    isDone: complete,
  };
}
