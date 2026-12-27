/**
 * Inventory dashboard settings per warehouse: the cut-off day and the alert
 * limits (`convex/model/dashboard/settings.ts`). Anyone who can read the
 * dashboard reads them; saving needs Configure and the version the editor
 * started from.
 */
import { v } from "convex/values";
import { appendDomainAudit, diffFields } from "../lib/masterDataStore";
import { everHadPalletJob } from "../lib/palletJobs";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  dashboardSettingProblem,
  sameDashboardSettings,
} from "../model/dashboard/settings";
import { dashboardSettingsRow, settingsValues } from "./shared";

const TABLE = "dashboardSettings";

/** The saved settings, or the defaults (version 0) before the first save. */
export const get = queryWithOrg({
  args: { warehouseId: v.id("warehouses") },
  permissionCode: CODE.inventoryDashboard.read,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const row = await dashboardSettingsRow(ctx, args.warehouseId);
    return {
      settings: settingsValues(row),
      version: row?.version ?? 0,
      /** For the page's business date: `businessDate(timezone, Date.now())`. */
      timezone: ctx.tenant.organization.settings.timezone,
      /**
       * The warehouse has or had jobs on pallets. Late and due count the open
       * ones, daily history counts none yet: the widgets say so.
       */
      hasPalletJobs: await everHadPalletJob(ctx.tenantDb, args.warehouseId),
    };
  },
});

export const save = mutationWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    /** The version the editor started from; 0 when nothing was saved yet. */
    expectedVersion: v.number(),
    settings: v.object({
      cutoffDay: v.number(),
      soonDays: v.number(),
      veryLateDays: v.number(),
      oldStockDays: v.number(),
      longerThanUsual: v.number(),
      zoneFullPct: v.number(),
    }),
  },
  permissionCode: CODE.inventoryDashboard.update,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const field = dashboardSettingProblem(args.settings);
    if (field !== null)
      return { ok: false as const, code: "SETTING_OUT_OF_RANGE", field };
    const row = await dashboardSettingsRow(ctx, args.warehouseId);
    const current = settingsValues(row);
    const version = row?.version ?? 0;
    // A save that already committed (lost response, retry) finds its own values.
    if (sameDashboardSettings(current, args.settings))
      return { ok: true as const, version, changed: false };
    if (args.expectedVersion !== version)
      return {
        ok: false as const,
        code: "STALE_VERSION",
        version,
        settings: current,
      };
    const now = Date.now();
    const next = {
      ...args.settings,
      version: version + 1,
      updatedAt: now,
      updatedByUserId: ctx.tenant.actor._id,
    };
    const documentId = row
      ? row._id
      : await ctx.tenantDb.insert(TABLE, {
          warehouseId: args.warehouseId,
          ...next,
        });
    if (row) await ctx.tenantDb.patch(TABLE, row._id, next);
    await appendDomainAudit(
      {
        tenantDb: ctx.tenantDb,
        table: TABLE,
        operation: "dashboard.settings.save",
        requestId: ctx.requestId,
        permissionCode: ctx.permission.code,
        actorUserId: ctx.tenant.actor._id,
        warehouseId: args.warehouseId,
        now,
      },
      {
        entityTable: TABLE,
        entityId: documentId,
        changes: diffFields(current, args.settings),
      },
    );
    return { ok: true as const, version: version + 1, changed: true };
  },
});
