import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { grantedPermissionsForMembership } from "../lib/navigationGrants";
import {
  TENANT_INDEX_ID_SUFFIX,
  TENANT_INDEX_MAX_PAGE_SIZE,
  TENANT_INDEX_TIEBREAKER,
  type TenantIndexEquality,
  type TenantIndexRange,
  type TenantOwnedDocument,
  type TenantTableName,
} from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { fail, ok, type Result } from "../model/result";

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

type OwnerContext = Pick<TenantFunctionContext, "tenantDb" | "members">;

/**
 * Whether a record's owner can still act on it at its destination: an
 * active member holding the permission whose own warehouse scope reaches
 * that destination. Another member may take over a record whose owner
 * cannot, so losing a warehouse never strands the owner's open work.
 */
export function ownerCanAct(ctx: OwnerContext, permissionCode: string) {
  const cache = new Map<string, Promise<boolean>>();
  const check = async (userId: string, warehouseId: string) => {
    const member = await ctx.members.get(userId);
    if (!member?.active) return false;
    const [grants, membership] = await Promise.all([
      grantedPermissionsForMembership(ctx.tenantDb, member.membershipId, [
        permissionCode,
      ]),
      ctx.tenantDb.get<Doc<"memberships">>("memberships", member.membershipId),
    ]);
    if (grants.length === 0 || membership === null) return false;
    if (membership.scopeMode === "ORG_WIDE") return true;
    const grant = await ctx.tenantDb
      .byIndex<Doc<"membershipWarehouses">>(
        "membershipWarehouses",
        "by_orgId_membershipId_warehouseId",
        [
          { field: "membershipId", value: membership._id },
          { field: "warehouseId", value: warehouseId },
        ],
      )
      .unique();
    return grant !== null;
  };
  return (userId: string, warehouseId: string): Promise<boolean> => {
    const key = `${userId}:${warehouseId}`;
    let able = cache.get(key);
    if (able === undefined) {
      able = check(userId, warehouseId);
      cache.set(key, able);
    }
    return able;
  };
}

/** Records of one order, reached through the order's destination. */
const ORDER_RECORDS: ReadonlySet<string> = new Set([
  "procurementReceivingEvents",
  "procurementReceivingExceptions",
  "procurementDispatches",
]);

/**
 * Whether the member still reaches a stored record: a request or order at
 * a destination in their scope, or a record of such an order. Records
 * without a destination (suppliers, rules, settings) are always reached.
 */
export async function recordReachable(
  ctx: ScopeContext,
  table: TenantTableName,
  id: string,
): Promise<boolean> {
  if (
    table === "procurementRequests" ||
    table === "procurementOrders" ||
    table === "procurementDemandLines"
  )
    return (
      (await reachable(
        ctx,
        await ctx.tenantDb.get<
          | Doc<"procurementRequests">
          | Doc<"procurementOrders">
          | Doc<"procurementDemandLines">
        >(table, id),
      )) !== null
    );
  if (!ORDER_RECORDS.has(table)) return true;
  const row = await ctx.tenantDb.get<
    | Doc<"procurementReceivingEvents">
    | Doc<"procurementReceivingExceptions">
    | Doc<"procurementDispatches">
  >(table, id);
  return row !== null && (await orderAccess(ctx)(row.orderId));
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

/** Rows a queue scan reads per page and, in all, per index range. */
const SCAN_PAGE = TENANT_INDEX_MAX_PAGE_SIZE;
const SCAN_LIMIT = 3 * SCAN_PAGE;

/** One queue index range: its equality prefix and the field ordering it. */
export interface QueueRange {
  readonly table: TenantTableName;
  readonly index: string;
  readonly equality: TenantIndexEquality;
  /** The declared index field after `equality`, a number. */
  readonly field: string;
}

type QueueRow = { readonly _id: string; readonly _creationTime: number };
/** Where a scan resumes: at this key, from this creation time on. */
type QueuePosition = { readonly key: number; readonly creationTime: number };

const queueKey = (range: QueueRange, row: QueueRow) =>
  (row as unknown as Readonly<Record<string, number>>)[range.field]!;

/**
 * Up to `size` rows of the range in index order, from a position on: the
 * rest of its key by the `_creationTime` tie-breaker, then later keys. The
 * last row read comes again (a shared creation time is never skipped).
 */
async function queuePage<Row extends QueueRow>(
  ctx: ScopeContext,
  range: QueueRange,
  from: QueuePosition | undefined,
  size: number,
): Promise<readonly Row[]> {
  const read = (
    equality: TenantIndexEquality,
    bound: TenantIndexRange | undefined,
    limit: number,
  ) =>
    ctx.tenantDb
      .byIndex<Row & TenantOwnedDocument>(
        range.table,
        range.index,
        equality,
        bound,
      )
      .take(limit);
  if (from === undefined) return await read(range.equality, undefined, size);
  const same = await read(
    [...range.equality, { field: range.field, value: from.key }],
    {
      field: TENANT_INDEX_TIEBREAKER,
      lower: { value: from.creationTime, inclusive: true },
    },
    size,
  );
  if (same.length === size) return same;
  const later = await read(
    range.equality,
    { field: range.field, lower: { value: from.key, inclusive: false } },
    size - same.length,
  );
  return [...same, ...later];
}

/**
 * Up to `limit` rows of one index range, in index order, that `keep`
 * accepts. Later pages page past rejected rows from the last row's key and
 * creation time, so rows sharing one key never stall the scan. At most
 * `SCAN_LIMIT` rows are read; `complete` is false when the scan stopped
 * before the range ended.
 */
export async function scanRange<Row extends QueueRow>(
  ctx: ScopeContext,
  range: QueueRange,
  keep: (row: Row) => Promise<boolean>,
  limit: number,
): Promise<{ readonly rows: readonly Row[]; readonly complete: boolean }> {
  const kept: Row[] = [];
  const seen = new Set<string>();
  let from: QueuePosition | undefined;
  for (let scanned = 0; scanned < SCAN_LIMIT;) {
    const page = await queuePage<Row>(ctx, range, from, SCAN_PAGE);
    scanned += page.length;
    const fresh = page.filter((row) => !seen.has(row._id));
    for (const row of fresh) seen.add(row._id);
    const accepted = await Promise.all(fresh.map(keep));
    kept.push(...fresh.filter((_, index) => accepted[index]));
    if (page.length < SCAN_PAGE) return { rows: kept, complete: true };
    // Only a page of one repeated key and creation time cannot advance.
    if (kept.length >= limit || fresh.length === 0) break;
    const last = page[page.length - 1]!;
    from = { key: queueKey(range, last), creationTime: last._creationTime };
  }
  return { rows: kept, complete: false };
}

/**
 * A destination-keyed queue, oldest first: `scanRange` over the range
 * `rangeOf(undefined)` names for an organization-wide member, otherwise
 * over each scoped warehouse's range, so the warehouse scope applies at
 * the index before any bound. The caller bounds the merged rows.
 */
export async function scopedQueue<Row extends QueueRow>(
  ctx: ScopeContext,
  rangeOf: (destinationWarehouseId: string | undefined) => QueueRange,
  keep: (row: Row) => Promise<boolean>,
  limit: number,
): Promise<{ readonly rows: readonly Row[]; readonly complete: boolean }> {
  const scope = await destinationScope(ctx);
  const ranges = (scope.all ? [undefined] : scope.ids).map(rangeOf);
  const scans = await Promise.all(
    ranges.map((range) => scanRange(ctx, range, keep, limit)),
  );
  // Every range orders by the same field.
  const order = (row: QueueRow) => queueKey(ranges[0]!, row);
  return {
    rows: scans
      .flatMap((scan) => scan.rows)
      .sort((a, b) => order(a) - order(b) || a._creationTime - b._creationTime),
    complete: scope.complete && scans.every((scan) => scan.complete),
  };
}

/** A new record's destination: an active warehouse the member may reach. */
export async function chooseDestination(
  ctx: ScopeContext,
  warehouseId: string,
  field: string,
): Promise<
  Result<Warehouse, { readonly code: string; readonly field: string }>
> {
  const warehouse = await ctx.tenantDb.get<Warehouse>(
    "warehouses",
    warehouseId,
  );
  if (
    warehouse === null ||
    warehouse.status !== "ACTIVE" ||
    !(await destinationAccess(ctx)(warehouse._id))
  )
    return fail({ code: "DESTINATION_UNAVAILABLE", field });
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

type Table = "procurementOrders" | "procurementDemandLines";
type Position = { key: number; created: number; id: string };

function decode(cursor: string | undefined): Position | undefined {
  if (!cursor) return;
  const p = JSON.parse(cursor) as Position;
  if (
    !p ||
    !Number.isFinite(p.key) ||
    !Number.isFinite(p.created) ||
    typeof p.id !== "string"
  )
    throw new Error("Invalid queue cursor");
  return p;
}

function compare(a: Position, b: Position) {
  return (
    a.key - b.key ||
    a.created - b.created ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/** Merge disjoint tenant index ranges in their real (key, creation time, id)
 * order. Filtered-out rows advance the cursor even on an empty page. */
export async function scopedQueuePage<T extends Table>(
  ctx: TenantFunctionContext,
  table: T,
  field: "updatedAt" | "approvedAt",
  direction: "asc" | "desc",
  branches: readonly TenantIndexEquality[],
  cursor: string | undefined,
  limit: number,
  key: (row: Doc<T>) => number,
  keep?: (row: Doc<T>) => Promise<boolean>,
) {
  const size = Math.max(1, Math.min(Math.floor(limit), 50));
  const position = decode(cursor);
  const scope = await destinationScope(ctx);
  // Many grants would multiply every range. Scan one bounded tenant window
  // and check the actual grants for each destination in that case.
  const checkScope = !scope.all && (!scope.complete || scope.ids.length > 8);
  const destinations = scope.all || checkScope ? [undefined] : scope.ids;
  const reach = destinationAccess(ctx);
  const scanSize = keep || checkScope ? TENANT_INDEX_MAX_PAGE_SIZE : size + 1;
  const ranges = destinations.flatMap((destination) =>
    branches.map((branch) =>
      destination === undefined
        ? branch
        : [{ field: "destinationWarehouseId", value: destination }, ...branch],
    ),
  );
  const pages = await Promise.all(
    ranges.map(async (prefix) => {
      const fieldIndex = [
        "by_orgId",
        ...prefix.map((term) => term.field),
        field,
      ].join("_");
      // The full field-based name for this range exceeds Convex’s 64-character limit.
      const index =
        fieldIndex ===
        "by_orgId_destinationWarehouseId_status_dispatchStatus_receivingStatus_updatedAt"
          ? "by_orgId_warehouse_status_dispatch_receiving_updatedAt"
          : fieldIndex;
      const take = (
        terms: TenantIndexEquality,
        n: number,
        range?: TenantIndexRange,
      ) =>
        ctx.tenantDb
          .byIndex<Doc<T> & TenantOwnedDocument>(table, index, terms, range)
          .take(n, direction);
      if (!position) return take(prefix, scanSize);
      const beyond = (name: string, value: number | string) => ({
        field: name,
        [direction === "asc" ? "lower" : "upper"]: { value, inclusive: false },
      });
      const sameKey = [...prefix, { field, value: position.key }];
      const sameTime = [
        ...sameKey,
        { field: TENANT_INDEX_TIEBREAKER, value: position.created },
      ];
      const rows = [
        ...(await take(
          sameTime,
          scanSize,
          beyond(TENANT_INDEX_ID_SUFFIX, position.id),
        )),
      ];
      if (rows.length < scanSize)
        rows.push(
          ...(await take(
            sameKey,
            scanSize - rows.length,
            beyond(TENANT_INDEX_TIEBREAKER, position.created),
          )),
        );
      if (rows.length < scanSize)
        rows.push(
          ...(await take(
            prefix,
            scanSize - rows.length,
            beyond(field, position.key),
          )),
        );
      return rows;
    }),
  );
  const pos = (row: Doc<T>): Position => ({
    key: key(row),
    created: row._creationTime,
    id: row._id,
  });
  const combined = pages
    .flat()
    .sort((a, b) => compare(pos(a), pos(b)) * (direction === "asc" ? 1 : -1));
  const scanned = combined.slice(0, scanSize);
  const accepted = await Promise.all(
    scanned.map(
      async (row) =>
        (!checkScope || (await reach(row.destinationWarehouseId))) &&
        (!keep || (await keep(row))),
    ),
  );
  const matches = scanned.filter((_, i) => accepted[i]);
  const rows = matches.slice(0, size);
  const moreMatches = matches.length > size;
  const next = moreMatches
    ? rows.at(-1)
    : combined.length >= scanSize
      ? scanned.at(-1)
      : undefined;
  return {
    rows,
    isDone: next === undefined,
    continueCursor: next ? JSON.stringify(pos(next)) : undefined,
  };
}
