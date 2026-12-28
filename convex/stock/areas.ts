/**
 * Rows of the hall that are for one customer or one height, and where the
 * colours of the painted pole end. They only say where a pallet is sent first:
 * see `model/stock/areas.ts`.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { created, stamp } from "../finishedGoods";
import { inventoryWriter } from "../lib/inventoryWriter";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { POLE_HEIGHTS, POLE_LIMITS, poleOk } from "../model/stock/areas";
import { flowRules } from "../model/stock/flow";
import { DEFAULT_STOCK_SETTINGS } from "../model/stock/settings";
import { stockCommand, type StockChange } from "./command";
import { signedCustomerReader } from "./jobsReading";
import { bookOf } from "./productsShared";
import { poleOf, stockSettingsRow } from "./rules";
import {
  MAX_AREAS,
  ofWarehouse,
  refused,
  warehouseArgs,
  writeArgs,
  type StockRefusal,
} from "./shared";
import { poleChange, poleHeight } from "./settingsSchema";

type Zone = Doc<"storageZones">;
type Building = Doc<"storageBuildings">;
type Settings = Doc<"stockSettings"> | null;
const MAX_BUILDINGS = 50;

/** The rows of one building, whose they are, and the pole. */
export const get = queryWithOrg({
  args: {
    ...warehouseArgs,
    /** From the address, so it may be anything. None: the first building. */
    buildingId: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockSettings" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const { warehouseId } = args;
    const [settings, { rows: buildings }] = await Promise.all([
      stockSettingsRow(ctx, warehouseId),
      ctx.tenantDb
        .byIndex<Building>(
          "storageBuildings",
          "by_orgId_warehouseId_status_code",
          [
            { field: "warehouseId", value: warehouseId },
            { field: "status", value: "ACTIVE" },
          ],
        )
        .upTo(MAX_BUILDINGS),
    ]);
    const building =
      buildings.find(({ _id }) => _id === args.buildingId) ?? buildings[0];
    return {
      pole: poleOf(settings),
      height: flowRules(settings).height,
      building: building?._id ?? null,
      buildings: buildings.map(({ _id, code }) => ({ id: _id, code })),
      rows: building ? await rowsOf(ctx, building._id, settings) : [],
    };
  },
});

/** Goods wait at the door for their truck, whoever they are for. */
const isForSomebody = ({ status, use }: Zone) =>
  status === "ACTIVE" && use !== "STAGING";

async function rowsOf(
  ctx: TenantFunctionContext,
  buildingId: Id<"storageBuildings">,
  settings: Settings,
) {
  const zones = await ctx.tenantDb
    .byIndex<Zone>("storageZones", "by_orgId_buildingId_code", [
      { field: "buildingId", value: buildingId },
    ])
    .all(MAX_AREAS);
  const areas = new Map(
    (settings?.areas ?? [])
      .filter((area) => area.buildingId === buildingId)
      .map((area) => [area.row, area]),
  );
  const spots = new Map<string, { count: number; order: number }>();
  for (const zone of zones) {
    const { rowName, planOrder = 0 } = zone;
    if (rowName === undefined || !isForSomebody(zone)) continue;
    const row = spots.get(rowName);
    spots.set(rowName, {
      count: (row?.count ?? 0) + 1,
      order: Math.min(row?.order ?? Infinity, planOrder),
    });
  }
  const customer = signedCustomerReader(ctx);
  return Promise.all(
    [...spots]
      .sort(([, a], [, b]) => a.order - b.order)
      .map(async ([name, { count }]) => {
        const { customerId, height } = areas.get(name) ?? {};
        return {
          name,
          spots: count,
          customer: customerId ? await customer(customerId) : null,
          height: height ?? null,
        };
      }),
  );
}

const rowArgs = v.object({
  buildingId: v.id("storageBuildings"),
  name: v.string(),
  /** Left out: as it is. Null: of nobody. */
  customerId: v.optional(v.union(v.id("customers"), v.null())),
  height: v.optional(v.union(poleHeight, v.null())),
});

export const save = mutationWithOrg({
  args: {
    ...writeArgs,
    row: v.optional(rowArgs),
    pole: v.optional(poleChange),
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
      "stock.areas.save",
      "stockSettings",
      async (ctx): Promise<StockRefusal | StockChange> => {
        const { warehouseId, row, pole: moved } = args;
        const own = await stockSettingsRow(ctx, warehouseId);
        const buildingId = await bookOf(ctx, warehouseId, row?.buildingId);
        if (!buildingId) return refused("BUILDING_NOT_FOUND");
        const next: Partial<Pick<Doc<"stockSettings">, "pole" | "areas">> = {};
        if (moved) {
          const now = poleOf(own);
          const lines = { ...now, ...moved };
          if (!poleOk(lines))
            return refused(
              "POLE_INVALID",
              {
                least: POLE_LIMITS.min / 1000,
                most: POLE_LIMITS.max / 1000,
              },
              "pole",
            );
          if (POLE_HEIGHTS.some((height) => lines[height] !== now[height]))
            next.pole = lines;
        }
        if (row) {
          const areas = await withRow(ctx, own, row);
          if ("written" in areas) return areas;
          if (areas.changed) next.areas = areas.areas;
        }
        const changed = Object.keys(next).length;
        if (!changed) return refused("NOTHING_CHANGED");
        const at = stamp(ctx);
        const documentId =
          own?._id ??
          (await ctx.tenantDb.insert("stockSettings", {
            warehouseId,
            ...DEFAULT_STOCK_SETTINGS,
            ...next,
            ...created(ctx),
            ...at,
          }));
        if (own)
          await ctx.tenantDb.patch("stockSettings", own._id, {
            ...next,
            ...at,
          });
        return {
          documentId,
          event: {
            buildingId,
            kind: "SETTINGS",
            key: "counts.settings",
            values: { changed },
          },
        };
      },
    ),
});

type Areas = NonNullable<Doc<"stockSettings">["areas"]>;

/** The areas with what was chosen for one row. */
async function withRow(
  ctx: TenantFunctionContext,
  own: Settings,
  {
    buildingId,
    name,
    customerId,
    height,
  }: {
    readonly buildingId: Id<"storageBuildings">;
    readonly name: string;
    readonly customerId?: Id<"customers"> | null;
    readonly height?: Areas[number]["height"] | null;
  },
): Promise<
  StockRefusal | { readonly changed: boolean; readonly areas: Areas }
> {
  const [building, zones, customer] = await Promise.all([
    ctx.tenantDb.get<Building>("storageBuildings", buildingId),
    ctx.tenantDb
      .byIndex<Zone>("storageZones", "by_orgId_buildingId_rowName", [
        { field: "buildingId", value: buildingId },
        { field: "rowName", value: name },
      ])
      .all(MAX_AREAS),
    customerId
      ? ctx.tenantDb.get<Doc<"customers">>("customers", customerId)
      : null,
  ]);
  if (building?.status !== "ACTIVE" || !zones.some(isForSomebody))
    return refused("PLACE_NOT_FOUND");
  if (customerId && customer?.status !== "ACTIVE")
    return refused("JOB_CUSTOMER_NEEDED", undefined, "customerId");
  const areas = own?.areas ?? [];
  const isIt = (area: Areas[number]) =>
    area.buildingId === buildingId && area.row === name;
  const was = areas.find(isIt);
  const whose = customerId === undefined ? was?.customerId : customerId;
  const high = height === undefined ? was?.height : height;
  return {
    changed:
      (whose ?? undefined) !== was?.customerId ||
      (high ?? undefined) !== was?.height,
    areas: [
      ...areas.filter((area) => !isIt(area)),
      ...(whose || high
        ? [
            {
              ...{ buildingId, row: name },
              ...(whose ? { customerId: whose } : {}),
              ...(high ? { height: high } : {}),
            },
          ]
        : []),
    ],
  };
}
