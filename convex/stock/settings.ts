/** How a warehouse works, and what is still missing before it can. */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { customerFloor } from "../customers";
import { dashboardSettingsRow, settingsValues } from "../dashboard";
import { created, stamp } from "../finishedGoods";
import { inventoryWriter } from "../lib/inventoryWriter";
import { jobScanHistoryRange } from "../lib/jobScanStock";
import { appendDomainAudit, diffFields } from "../lib/masterDataStore";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { sheetsOn } from "../lib/sheetsSwitch";
import { CODE } from "../model/authorization/featureRegistry";
import { FLOOR_SWITCHES, floorKept } from "../model/customers/floor";
import {
  DASHBOARD_SETTING_LIMITS,
  dashboardSettingProblem,
  sameDashboardSettings,
} from "../model/dashboard/settings";
import { DEFAULT_WAIT_PLACES, WAIT_PLACES } from "../model/stock/fetch";
import {
  BUILT,
  changedRules,
  chosenFlow,
  knownChoice,
  type ChosenFlow,
} from "../model/stock/flow";
import {
  FLOOR_LANGUAGES,
  type ChosenLanguages,
} from "../model/stock/languages";
import { SIGN_KINDS, type ChosenSigns } from "../model/stock/nextSigns";
import {
  DEFAULT_STOCK_SETTINGS,
  STOCK_SETTING_FIELDS,
  STOCK_SETTING_LIMITS,
  type StockSettingsValues,
} from "../model/stock/settings";
import { stockCommand, type StockEvent } from "./command";
import { bookOf } from "./productsShared";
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
const SIGN_NAMES = Object.values(SIGN_KINDS);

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
    return {
      rules,
      version: versionOf(own, dashboard),
      // Without the parents, so that the page can work out what a tap does.
      chosen: chosenFlow(own),
    };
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

/**
 * How many sheets one look counts. It reads that many documents at most, and
 * none that were shipped or deleted.
 */
export const MAX_SHEETS_COUNTED = 1_000;

/**
 * Sheets cannot be switched off while some are still in stock. The range that
 * is read here is the one a new sheet goes into, so a sheet saved in the same
 * moment makes one of the two mutations run again.
 */
async function sheetsInStockProblem(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
): Promise<StockRefusal | null> {
  const { index, equality } = jobScanHistoryRange(warehouseId, "ALL");
  const { rows, truncated } = await ctx.tenantDb
    .byIndex("finishedGoodsJobScans", index, equality)
    .upTo(MAX_SHEETS_COUNTED);
  if (!rows.length) return null;
  const values = { sheets: rows.length };
  if (truncated) return refused("MORE_SHEETS_IN_STOCK", values);
  return refused("SHEETS_IN_STOCK", values);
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
  return now;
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
      /** Ignored: a page that was left open may still send it. */
      scanLabels: v.optional(v.boolean()),
      countEveryDays: v.optional(v.number()),
      expirySoonDays: v.optional(v.number()),
      shortShipments: v.optional(fields.shortShipments),
      secondApprover: v.optional(v.boolean()),
      blindCounts: v.optional(v.boolean()),
      overReceivePercent: v.optional(v.number()),
      fullPercent: v.optional(v.number()),
      oldDays: v.optional(v.number()),
      /** Only the steps that change; the others stay as they are. */
      flow: fields.flow,
      /** Only the signs that change; the others stay as they are. */
      signs: fields.signs,
      /** Only the languages that change; the others stay as they are. */
      languages: fields.languages,
      sheets: fields.sheets,
      waitPlaces: fields.waitPlaces,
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
          bookOf(ctx, warehouseId, args.buildingId),
        ]);
        if (!buildingId) return refused("BUILDING_NOT_FOUND");
        if (
          args.expectedVersion !== undefined &&
          args.expectedVersion !== versionOf(own, row)
        )
          return refused("SETTINGS_CHANGED_MEANWHILE");
        const {
          fullPercent,
          oldDays,
          flow,
          signs,
          languages,
          sheets,
          waitPlaces,
          // The steps took its place. What is stored still speaks for them.
          scanLabels: _ignored,
          ...set
        } = args.set;
        const sheetsSwitched = sheets !== undefined && sheets !== sheetsOn(own);
        const before: StockSettingsValues = own ?? DEFAULT_STOCK_SETTINGS;
        const sent: Partial<StockSettingsValues> = set;
        const next = Object.fromEntries(
          STOCK_SETTING_FIELDS.map((field) => [
            field,
            sent[field] ?? before[field],
          ]),
        ) as unknown as StockSettingsValues;
        // A step that is not built yet is as if it was not sent.
        const steps = changedRules(own, flow ?? {}).filter((id) =>
          BUILT.includes(id),
        );
        // What was not changed stays unsaved, and keeps following its default.
        const nextFlow: { flow?: ChosenFlow } = steps.length
          ? {
              flow: {
                ...knownChoice(own?.flow),
                ...Object.fromEntries(steps.map((id) => [id, flow![id]])),
              },
            }
          : {};
        const switched = SIGN_NAMES.filter(
          (name) =>
            signs?.[name] !== undefined &&
            signs[name] !== (own?.signs?.[name] ?? true),
        );
        const nextSigns: { signs?: ChosenSigns } = switched.length
          ? { signs: { ...own?.signs, ...signs } }
          : {};
        const spoken = FLOOR_LANGUAGES.filter(
          (name) =>
            languages?.[name] !== undefined &&
            languages[name] !== (own?.languages?.[name] ?? false),
        );
        const nextLanguages: { languages?: ChosenLanguages } = spoken.length
          ? {
              languages: {
                ...own?.languages,
                ...Object.fromEntries(
                  spoken.map((name) => [name, languages![name]]),
                ),
              },
            }
          : {};
        const nextSheets: { sheets?: boolean } = sheetsSwitched
          ? { sheets }
          : {};
        const places =
          waitPlaces !== undefined &&
          waitPlaces !== (own?.waitPlaces ?? DEFAULT_WAIT_PLACES);
        const nextPlaces: { waitPlaces?: number } = places
          ? { waitPlaces }
          : {};
        if (
          places &&
          (!Number.isInteger(waitPlaces) ||
            waitPlaces < WAIT_PLACES.min ||
            waitPlaces > WAIT_PLACES.max)
        )
          return refused(
            "SETTING_OUT_OF_RANGE",
            { least: WAIT_PLACES.min, most: WAIT_PLACES.max },
            "waitPlaces",
          );
        const others =
          Number(places) +
          Number(sheetsSwitched) +
          switched.length +
          spoken.length +
          STOCK_SETTING_FIELDS.filter((field) => next[field] !== before[field])
            .length;
        const changed = steps.length + others;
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
        if (sheetsSwitched && !sheets) {
          const inStock = await sheetsInStockProblem(ctx, warehouseId);
          if (inStock) return inStock;
        }

        const sharedAt = changesShared
          ? await saveDashboard(ctx, args, row, nextShared)
          : (row?.updatedAt ?? 0);
        const at = stamp(ctx);
        const documentId =
          own?._id ??
          (await ctx.tenantDb.insert("stockSettings", {
            warehouseId,
            ...next,
            ...nextFlow,
            ...nextSigns,
            ...nextLanguages,
            ...nextSheets,
            ...nextPlaces,
            ...created(ctx),
            ...at,
          }));
        if (own && changed)
          await ctx.tenantDb.patch("stockSettings", own._id, {
            ...next,
            ...nextFlow,
            ...nextSigns,
            ...nextLanguages,
            ...nextSheets,
            ...nextPlaces,
            ...at,
          });
        const all =
          changed +
          Number(shared.zoneFullPct !== nextShared.zoneFullPct) +
          Number(shared.oldStockDays !== nextShared.oldStockDays);
        const [step] = steps;
        // The history names a step, unless other settings changed with it.
        const said: Pick<StockEvent, "key" | "values"> =
          !step || all > steps.length
            ? { key: "counts.settings", values: { changed: all } }
            : steps.length > 1
              ? { key: "counts.steps", values: { changed: all } }
              : {
                  key: "counts.step",
                  values: { rule: step, state: flow![step]! },
                };
        return {
          documentId,
          // Where the next change starts from, so that a page can send one.
          answer: {
            version:
              own && !changed
                ? Math.max(own.updatedAt, sharedAt)
                : Math.max(at.updatedAt, sharedAt),
          },
          event: { buildingId, kind: "SETTINGS", ...said },
        };
      },
    ),
});

/**
 * What the floor does for one customer although the steps do not ask it of
 * everybody. A switch that is not named stays as it is.
 */
export const saveCustomer = mutationWithOrg({
  args: { ...writeArgs, customerId: v.id("customers"), set: customerFloor },
  returns: v.any(),
  permissionCode: CODE.stock.changePlaces,
  target: { table: "customers", id: (args) => args.customerId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.settings.saveCustomer",
      "customers",
      async (ctx) => {
        const { warehouseId, customerId } = args;
        const [customer, buildingId] = await Promise.all([
          ctx.tenantDb.get<Doc<"customers">>("customers", customerId),
          bookOf(ctx, warehouseId, undefined),
        ]);
        if (customer?.status !== "ACTIVE")
          return refused("JOB_CUSTOMER_NEEDED", undefined, "customerId");
        if (!buildingId) return refused("BUILDING_NOT_FOUND");
        const { floor, name } = customer;
        const next = floorKept(floor, args.set);
        const changed = FLOOR_SWITCHES.filter(
          (id) => next?.[id] !== floorKept(floor, {})?.[id],
        );
        if (!changed.length) return refused("NOTHING_CHANGED");
        await ctx.tenantDb.patch("customers", customerId, {
          floor: next,
          ...stamp(ctx),
        });
        return {
          documentId: customerId,
          event: {
            buildingId,
            kind: "SETTINGS",
            key: "counts.customer",
            values: {
              customer: name,
              ...Object.fromEntries(
                FLOOR_SWITCHES.map((id) => [
                  id,
                  !changed.includes(id) ? "same" : next?.[id] ? "on" : "off",
                ]),
              ),
            },
          },
        };
      },
    ),
});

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
