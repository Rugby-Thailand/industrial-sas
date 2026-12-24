/** How a warehouse works, and what is still missing before it can. */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { dashboardSettingsRow, settingsValues } from "../dashboard";
import { created, stamp } from "../finishedGoods";
import { inventoryWriter } from "../lib/inventoryWriter";
import { appendDomainAudit, diffFields } from "../lib/masterDataStore";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  DASHBOARD_SETTING_LIMITS,
  dashboardSettingProblem,
  sameDashboardSettings,
} from "../model/dashboard/settings";
import {
  DEFAULT_STOCK_SETTINGS,
  STOCK_SETTING_FIELDS,
  STOCK_SETTING_LIMITS,
  type StockSettingsValues,
} from "../model/stock/settings";
import { stockCommand } from "./command";
import { stockRules, stockSettingsRow } from "./rules";
import { stockTables } from "./schema";
import { setupChecks } from "./settingsChecks";
import {
  buildingArgs,
  buildingOf,
  ofWarehouse,
  refused,
  warehouseArgs,
  writeArgs,
  type StockRefusal,
} from "./shared";

type Dashboard = ReturnType<typeof settingsValues>;

/**
 * Changes with every save of these settings, or of the dashboard's, which
 * hold "full" and "old". 0: nobody saved anything yet.
 */
const versionOf = (
  own: Doc<"stockSettings"> | null,
  dashboard: Doc<"dashboardSettings"> | null,
) => Math.max(own?.updatedAt ?? 0, dashboard?.updatedAt ?? 0);

/** The settings and the version an editor starts from. */
export const get = queryWithOrg({
  args: warehouseArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockSettings" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const [rules, own, dashboard] = await Promise.all([
      stockRules(ctx, args.warehouseId),
      stockSettingsRow(ctx, args.warehouseId),
      dashboardSettingsRow(ctx, args.warehouseId),
    ]);
    return { rules, version: versionOf(own, dashboard) };
  },
});

function rangeProblem(values: StockSettingsValues): StockRefusal | null {
  for (const [field, { min, max }] of Object.entries(STOCK_SETTING_LIMITS)) {
    const value = values[field as keyof typeof STOCK_SETTING_LIMITS];
    if (!Number.isInteger(value) || value < min || value > max)
      return refused("SETTING_OUT_OF_RANGE", { least: min, most: max }, field);
  }
  return null;
}

/** "Full" and "old" are the dashboard's, saved by the dashboard's rules. */
async function saveDashboard(
  ctx: TenantFunctionContext,
  args: { warehouseId: Id<"warehouses">; requestId: string },
  row: Doc<"dashboardSettings"> | null,
  next: Dashboard,
) {
  const now = Date.now();
  const fields = {
    ...next,
    version: (row?.version ?? 0) + 1,
    updatedAt: now,
    updatedByUserId: ctx.tenant.actor._id,
  };
  const entityId =
    row?._id ??
    (await ctx.tenantDb.insert("dashboardSettings", {
      warehouseId: args.warehouseId,
      ...fields,
    }));
  if (row) await ctx.tenantDb.patch("dashboardSettings", row._id, fields);
  await appendDomainAudit(
    {
      tenantDb: ctx.tenantDb,
      table: "dashboardSettings",
      operation: "stock.settings.save",
      requestId: args.requestId,
      permissionCode: ctx.permission.code,
      actorUserId: ctx.tenant.actor._id,
      warehouseId: args.warehouseId,
      now,
    },
    {
      entityTable: "dashboardSettings",
      entityId,
      changes: diffFields(settingsValues(row), next),
    },
  );
}

const fields = stockTables.stockSettings.validator.fields;

export const save = mutationWithOrg({
  args: {
    ...writeArgs,
    /** The version the editor started from. */
    expectedVersion: v.optional(v.number()),
    /** The building whose history shows the change. */
    buildingId: v.optional(v.id("storageBuildings")),
    set: v.object({
      suggest: v.optional(fields.suggest),
      scanLabels: v.optional(v.boolean()),
      countEveryDays: v.optional(v.number()),
      expirySoonDays: v.optional(v.number()),
      shortShipments: v.optional(fields.shortShipments),
      secondApprover: v.optional(v.boolean()),
      blindCounts: v.optional(v.boolean()),
      overReceivePercent: v.optional(v.number()),
      fullPercent: v.optional(v.number()),
      oldDays: v.optional(v.number()),
    }),
  },
  returns: v.any(),
  permissionCode: CODE.stock.changePlaces,
  target: { table: "stockSettings" },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.settings.save",
      "stockSettings",
      async (ctx) => {
        const { warehouseId } = args;
        const [own, row, buildingId] = await Promise.all([
          stockSettingsRow(ctx, warehouseId),
          dashboardSettingsRow(ctx, warehouseId),
          bookOf(ctx, args),
        ]);
        if (!buildingId) return refused("BUILDING_NOT_FOUND");
        if (
          args.expectedVersion !== undefined &&
          args.expectedVersion !== versionOf(own, row)
        )
          return refused("SETTINGS_CHANGED_MEANWHILE");
        const { fullPercent, oldDays, ...set } = args.set;
        const before: StockSettingsValues = own ?? DEFAULT_STOCK_SETTINGS;
        const next = Object.fromEntries(
          STOCK_SETTING_FIELDS.map((field) => [
            field,
            set[field] ?? before[field],
          ]),
        ) as unknown as StockSettingsValues;
        const changed = STOCK_SETTING_FIELDS.filter(
          (field) => next[field] !== before[field],
        ).length;
        const problem = rangeProblem(next);
        if (problem) return problem;

        const shared = settingsValues(row);
        const nextShared: Dashboard = {
          ...shared,
          zoneFullPct: fullPercent ?? shared.zoneFullPct,
          oldStockDays: oldDays ?? shared.oldStockDays,
        };
        const field = dashboardSettingProblem(nextShared);
        if (field) {
          const { min, max } = DASHBOARD_SETTING_LIMITS[field];
          return refused(
            "SETTING_OUT_OF_RANGE",
            { least: min, most: max },
            field === "zoneFullPct" ? "fullPercent" : "oldDays",
          );
        }
        const changesShared = !sameDashboardSettings(shared, nextShared);
        if (!changed && !changesShared) return refused("NOTHING_CHANGED");

        if (changesShared) await saveDashboard(ctx, args, row, nextShared);
        const documentId =
          own?._id ??
          (await ctx.tenantDb.insert("stockSettings", {
            warehouseId,
            ...next,
            ...created(ctx),
          }));
        if (own && changed)
          await ctx.tenantDb.patch("stockSettings", own._id, {
            ...next,
            ...stamp(ctx),
          });
        return {
          documentId,
          event: {
            buildingId,
            kind: "SETTINGS",
            key: "counts.settings",
            values: {
              changed:
                changed +
                Number(shared.zoneFullPct !== nextShared.zoneFullPct) +
                Number(shared.oldStockDays !== nextShared.oldStockDays),
            },
          },
        };
      },
    ),
});

/** Settings are the warehouse's; the change is in one building's book. */
async function bookOf(
  ctx: TenantFunctionContext,
  args: {
    warehouseId: Id<"warehouses">;
    buildingId?: Id<"storageBuildings">;
  },
) {
  if (args.buildingId)
    return (
      await buildingOf(ctx, {
        warehouseId: args.warehouseId,
        buildingId: args.buildingId,
      })
    )?._id;
  const first = await ctx.tenantDb
    .byIndex<Doc<"storageBuildings">>(
      "storageBuildings",
      "by_orgId_warehouseId_status_code",
      [
        { field: "warehouseId", value: args.warehouseId },
        { field: "status", value: "ACTIVE" },
      ],
    )
    .first();
  return first?._id;
}

/** What to fill in before the numbers of this building can be trusted. */
export const setup = queryWithOrg({
  args: buildingArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockSettings" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) =>
    (await buildingOf(ctx, args)) ? setupChecks(ctx, args) : null,
});
