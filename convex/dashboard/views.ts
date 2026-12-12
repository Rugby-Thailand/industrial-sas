/**
 * Saved dashboard views: a name for a set of filters and a period. Anyone who
 * can read the dashboard keeps their own views; views shared with the whole
 * warehouse need Configure. Saves carry a request ID and the version the
 * editor started from (`./commands.ts`).
 */
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { appendDomainAudit } from "../lib/masterDataStore";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  DASHBOARD_FILTER_ID,
  MAX_DASHBOARD_VIEWS,
  cleanDashboardName,
  dashboardNameProblem,
} from "../model/dashboard/layout";
import { inclusiveDayCount } from "../model/hr/calendar";
import { MAX_PERIOD_DAYS, periodBounds } from "../model/dashboard/period";
import {
  canConfigure,
  commandProblem,
  recordReceipt,
  refuse,
  replayOf,
} from "./commands";
import { MAX_FILTER_VALUES } from "./shared";
import { dashboardFilters, dashboardPeriod } from "./validators";

const TABLE = "dashboardViews";
type View = Doc<"dashboardViews">;

const viewsOf = (
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  shared: boolean,
) =>
  ctx.tenantDb
    .byIndex<View>(TABLE, "by_orgId_warehouseId_shared_ownerUserId", [
      { field: "warehouseId", value: warehouseId },
      { field: "shared", value: shared },
      ...(shared
        ? []
        : [{ field: "ownerUserId", value: ctx.tenant.actor._id }]),
    ])
    .take(MAX_DASHBOARD_VIEWS + 1);

/** Your views and the warehouse's shared views, by name. */
export const list = queryWithOrg({
  args: { warehouseId: v.id("warehouses") },
  permissionCode: CODE.inventoryDashboard.read,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const [own, shared] = await Promise.all([
      viewsOf(ctx, args.warehouseId, false),
      viewsOf(ctx, args.warehouseId, true),
    ]);
    const views = [...shared, ...own]
      .map((row) => ({
        id: row._id,
        name: row.name,
        shared: row.shared,
        mine: row.ownerUserId === ctx.tenant.actor._id,
        filters: row.filters,
        period: row.period ?? null,
        version: row.version,
      }))
      .sort(
        (left, right) =>
          Number(right.shared) - Number(left.shared) ||
          left.name.localeCompare(right.name),
      );
    return { views };
  },
});

type Filters = Infer<typeof dashboardFilters>;
type Period = Infer<typeof dashboardPeriod>;

function viewProblem(args: {
  readonly name: string;
  readonly filters: Filters;
  readonly period?: Period | undefined;
}) {
  const name = dashboardNameProblem(args.name);
  if (name !== null) return name;
  const {
    customerIds = [],
    buildingIds = [],
    storageFormats = [],
  } = args.filters;
  const lists = [customerIds, buildingIds, storageFormats];
  if (lists.some((list) => list.length > MAX_FILTER_VALUES))
    return "FILTER_TOO_LARGE";
  // What a link's filters may hold (`?d=`): ID-shaped and each value once.
  if (
    lists.some((list) => new Set<string>(list).size !== list.length) ||
    [...customerIds, ...buildingIds].some((id) => !DASHBOARD_FILTER_ID.test(id))
  )
    return "FILTER_INVALID";
  if (args.period) {
    // The cut-off day only moves a cycle's edges; any valid day checks it.
    const bounds = periodBounds(args.period, 1);
    if (!bounds || inclusiveDayCount(bounds.from, bounds.to) > MAX_PERIOD_DAYS)
      return "PERIOD_INVALID";
  }
  return null;
}

/**
 * The view the caller may change: your own, or a shared one with Configure.
 * Someone else's own view answers as missing, so its existence stays private.
 */
async function editableView(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  viewId: string,
): Promise<
  | { ok: false; refusal: "VIEW_NOT_FOUND" | "CONFIGURE_REQUIRED" }
  | { ok: true; row: View }
> {
  const row = await ctx.tenantDb.get<View>(TABLE, viewId);
  if (
    row === null ||
    row.warehouseId !== warehouseId ||
    (!row.shared && row.ownerUserId !== ctx.tenant.actor._id)
  )
    return { ok: false, refusal: "VIEW_NOT_FOUND" };
  if (row.shared && !(await canConfigure(ctx)))
    return { ok: false, refusal: "CONFIGURE_REQUIRED" };
  return { ok: true, row };
}

/** Only shared views are audited, and changing one needed Configure. */
async function audit(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  operation: string,
  viewId: string,
  changes: { field: string; from?: string; to?: string }[],
  now: number,
) {
  await appendDomainAudit(
    {
      tenantDb: ctx.tenantDb,
      table: TABLE,
      operation,
      requestId: ctx.requestId,
      permissionCode: CODE.inventoryDashboard.update,
      actorUserId: ctx.tenant.actor._id,
      warehouseId,
      now,
    },
    { entityTable: TABLE, entityId: viewId, changes },
  );
}

/**
 * Create a view (no `viewId`, expected version 0) or change one's name,
 * filters and period. A shared view needs Configure; a view stays shared or
 * your own for its whole life.
 */
export const save = mutationWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    requestId: v.string(),
    viewId: v.optional(v.string()),
    expectedVersion: v.number(),
    name: v.string(),
    shared: v.boolean(),
    filters: dashboardFilters,
    /** Absent follows today (the month that holds it). */
    period: v.optional(dashboardPeriod),
  },
  permissionCode: CODE.inventoryDashboard.read,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const problem = commandProblem(args) ?? viewProblem(args);
    if (problem !== null) return refuse(problem);
    const { requestId, ...payload } = args;
    const command = { operation: "dashboard.view.save", requestId, payload };
    const version = args.expectedVersion + 1;
    const replay = await replayOf(ctx, command, version);
    if (replay.kind === "REFUSED") return refuse(replay.code);
    if (replay.kind === "CONFIRMED")
      return {
        ok: true as const,
        replayed: true,
        viewId: replay.documentId,
        version,
      };
    if (args.shared && !(await canConfigure(ctx)))
      return refuse("CONFIGURE_REQUIRED");
    const now = Date.now();
    const fields = {
      name: cleanDashboardName(args.name),
      shared: args.shared,
      filters: args.filters,
      ...(args.period ? { period: args.period } : {}),
      version,
      updatedAt: now,
      updatedByUserId: ctx.tenant.actor._id,
    };
    let viewId: string;
    let before: View | null = null;
    if (args.viewId === undefined) {
      if (args.expectedVersion !== 0)
        return refuse("VERSION_STALE", { currentVersion: 0 });
      const existing = await viewsOf(ctx, args.warehouseId, args.shared);
      if (existing.length >= MAX_DASHBOARD_VIEWS)
        return refuse("TOO_MANY_VIEWS");
      viewId = await ctx.tenantDb.insert(TABLE, {
        warehouseId: args.warehouseId,
        ownerUserId: ctx.tenant.actor._id,
        ...fields,
      });
    } else {
      const found = await editableView(ctx, args.warehouseId, args.viewId);
      if (!found.ok) return refuse(found.refusal);
      before = found.row;
      if (before.shared !== args.shared) return refuse("SHARING_FIXED");
      if (before.version !== args.expectedVersion)
        return refuse("VERSION_STALE", { currentVersion: before.version });
      viewId = before._id;
      // An absent period clears the one saved before.
      await ctx.tenantDb.patch(TABLE, viewId, {
        ...fields,
        period: args.period,
      });
    }
    await recordReceipt(ctx, command, viewId, version, now);
    if (args.shared)
      await audit(
        ctx,
        args.warehouseId,
        "dashboard.view.save",
        viewId,
        [
          {
            field: "name",
            ...(before ? { from: before.name } : {}),
            to: fields.name,
          },
        ],
        now,
      );
    return { ok: true as const, replayed: false, viewId, version };
  },
});

export const remove = mutationWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    requestId: v.string(),
    viewId: v.string(),
    expectedVersion: v.number(),
  },
  permissionCode: CODE.inventoryDashboard.read,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const problem = commandProblem(args);
    if (problem !== null) return refuse(problem);
    const { requestId, ...payload } = args;
    const command = { operation: "dashboard.view.remove", requestId, payload };
    // A removal writes no new version; its receipt binds the one it removed.
    const replay = await replayOf(ctx, command, args.expectedVersion);
    if (replay.kind === "REFUSED") return refuse(replay.code);
    if (replay.kind === "CONFIRMED")
      return { ok: true as const, replayed: true };
    const found = await editableView(ctx, args.warehouseId, args.viewId);
    if (!found.ok) return refuse(found.refusal);
    const row = found.row;
    if (row.version !== args.expectedVersion)
      return refuse("VERSION_STALE", { currentVersion: row.version });
    const now = Date.now();
    await ctx.tenantDb.delete(TABLE, row._id);
    await recordReceipt(ctx, command, row._id, args.expectedVersion, now);
    if (row.shared)
      await audit(
        ctx,
        args.warehouseId,
        "dashboard.view.remove",
        row._id,
        [{ field: "name", from: row.name }],
        now,
      );
    return { ok: true as const, replayed: false };
  },
});
