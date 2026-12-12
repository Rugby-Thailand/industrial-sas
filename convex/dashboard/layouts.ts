/**
 * Dashboard arrangements: each person's own layout per warehouse, and the
 * warehouse default everyone starts on (`convex/model/dashboard/layout.ts`).
 * Anyone who can read the dashboard saves their own layout; the default
 * needs Configure. Saves carry a request ID and the version the editor
 * started from (`./commands.ts`).
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { appendDomainAudit } from "../lib/masterDataStore";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  cleanDashboardLayout,
  dashboardLayoutProblem,
  describeDashboardLayout,
  knownDashboardLayout,
  type DashboardLayoutTab,
} from "../model/dashboard/layout";
import { commandProblem, recordReceipt, refuse, replayOf } from "./commands";
import { dashboardLayoutTabs } from "./validators";

const OWN = "dashboardLayouts";
const DEFAULT = "dashboardDefaultLayouts";

const ownRow = (ctx: TenantFunctionContext, warehouseId: Id<"warehouses">) =>
  ctx.tenantDb
    .byIndex<Doc<"dashboardLayouts">>(OWN, "by_orgId_userId_warehouseId", [
      { field: "userId", value: ctx.tenant.actor._id },
      { field: "warehouseId", value: warehouseId },
    ])
    .unique();

const defaultRow = (
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
) =>
  ctx.tenantDb
    .byIndex<Doc<"dashboardDefaultLayouts">>(DEFAULT, "by_orgId_warehouseId", [
      { field: "warehouseId", value: warehouseId },
    ])
    .unique();

/** Inserts leave out an unset layout; patches clear it with undefined. */
const withoutUndefinedTabs = <Fields extends { tabs?: unknown }>({
  tabs,
  ...rest
}: Fields) => (tabs === undefined ? rest : { tabs, ...rest });

const stored = (
  row: { tabs?: DashboardLayoutTab[]; version: number } | null,
) => ({
  tabs: row?.tabs ? knownDashboardLayout(row.tabs) : null,
  version: row?.version ?? 0,
});

/**
 * Your layout and the warehouse default. A null `tabs` means "not set":
 * yours follows the default, and the default follows the registry.
 */
export const get = queryWithOrg({
  args: { warehouseId: v.id("warehouses") },
  permissionCode: CODE.inventoryDashboard.read,
  target: { table: OWN },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const [own, warehouseDefault] = await Promise.all([
      ownRow(ctx, args.warehouseId),
      defaultRow(ctx, args.warehouseId),
    ]);
    return { own: stored(own), warehouseDefault: stored(warehouseDefault) };
  },
});

const saveArgs = {
  warehouseId: v.id("warehouses"),
  requestId: v.string(),
  /** The version the editor started from; 0 before the first save. */
  expectedVersion: v.number(),
  /** Null clears it: yours then follows the default, the default the registry. */
  tabs: v.union(v.null(), dashboardLayoutTabs),
};

type SaveArgs = {
  readonly warehouseId: Id<"warehouses">;
  readonly requestId: string;
  readonly expectedVersion: number;
  readonly tabs: DashboardLayoutTab[] | null;
};

/** Checks shared by both saves, before any row is read. */
async function precheck(
  ctx: TenantFunctionContext,
  operation: string,
  args: SaveArgs,
) {
  const problem = commandProblem(args);
  if (problem !== null) return { done: refuse(problem) };
  const layoutProblem =
    args.tabs === null ? null : dashboardLayoutProblem(args.tabs);
  if (layoutProblem !== null)
    return { done: refuse("LAYOUT_INVALID", { problem: layoutProblem }) };
  const command = {
    operation,
    requestId: args.requestId,
    payload: {
      warehouseId: args.warehouseId,
      expectedVersion: args.expectedVersion,
      tabs: args.tabs,
    },
  };
  const version = args.expectedVersion + 1;
  const replay = await replayOf(ctx, command, version);
  if (replay.kind === "REFUSED") return { done: refuse(replay.code) };
  if (replay.kind === "CONFIRMED")
    return {
      done: { ok: true as const, replayed: true, version: replay.version },
    };
  return { command, version };
}

export const save = mutationWithOrg({
  args: saveArgs,
  permissionCode: CODE.inventoryDashboard.read,
  target: { table: OWN },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const checked = await precheck(ctx, "dashboard.layout.save", args);
    if ("done" in checked) return checked.done;
    const row = await ownRow(ctx, args.warehouseId);
    const current = row?.version ?? 0;
    if (current !== args.expectedVersion)
      return refuse("VERSION_STALE", { currentVersion: current });
    const now = Date.now();
    const tabs =
      args.tabs === null ? undefined : cleanDashboardLayout(args.tabs);
    const fields = { tabs, version: checked.version, updatedAt: now };
    const documentId = row
      ? row._id
      : await ctx.tenantDb.insert(OWN, {
          userId: ctx.tenant.actor._id,
          warehouseId: args.warehouseId,
          ...withoutUndefinedTabs(fields),
        });
    if (row) await ctx.tenantDb.patch(OWN, row._id, fields);
    await recordReceipt(ctx, checked.command, documentId, checked.version, now);
    return { ok: true as const, replayed: false, version: checked.version };
  },
});

/** The warehouse default: what everyone without their own layout sees. */
export const saveDefault = mutationWithOrg({
  args: saveArgs,
  permissionCode: CODE.inventoryDashboard.update,
  target: { table: DEFAULT },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const checked = await precheck(ctx, "dashboard.defaultLayout.save", args);
    if ("done" in checked) return checked.done;
    const row = await defaultRow(ctx, args.warehouseId);
    const current = row?.version ?? 0;
    if (current !== args.expectedVersion)
      return refuse("VERSION_STALE", { currentVersion: current });
    const now = Date.now();
    const tabs =
      args.tabs === null ? undefined : cleanDashboardLayout(args.tabs);
    const fields = {
      tabs,
      version: checked.version,
      updatedAt: now,
      updatedByUserId: ctx.tenant.actor._id,
    };
    const documentId = row
      ? row._id
      : await ctx.tenantDb.insert(DEFAULT, {
          warehouseId: args.warehouseId,
          ...withoutUndefinedTabs(fields),
        });
    if (row) await ctx.tenantDb.patch(DEFAULT, row._id, fields);
    await recordReceipt(ctx, checked.command, documentId, checked.version, now);
    await appendDomainAudit(
      {
        tenantDb: ctx.tenantDb,
        table: DEFAULT,
        operation: "dashboard.defaultLayout.save",
        requestId: ctx.requestId,
        permissionCode: ctx.permission.code,
        actorUserId: ctx.tenant.actor._id,
        warehouseId: args.warehouseId,
        now,
      },
      {
        entityTable: DEFAULT,
        entityId: documentId,
        changes: [
          {
            field: "tabs",
            from: describeDashboardLayout(row?.tabs ?? null),
            to: describeDashboardLayout(tabs ?? null),
          },
        ],
      },
    );
    return { ok: true as const, replayed: false, version: checked.version };
  },
});
