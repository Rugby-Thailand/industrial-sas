/** Limits of one place or of several: closed, pallet size, how high they stack. */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { created, stamp } from "../finishedGoods";
import { inventoryWriter } from "../lib/inventoryWriter";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { conditionKey, type PlaceSettings } from "../model/stock/board";
import {
  clashOf,
  fitOf,
  positionsOf,
  reseated,
  seatOrigin,
  type ClashReason,
} from "../model/stock/fit";
import { stockCommand } from "./command";
import {
  heightOk,
  isRefusal,
  placeHere,
  placeValues,
  sideOk,
  typed,
} from "./handlingPallets";
import { alsoAbout } from "./historyLinks";
import {
  openPlaces,
  placeSettingsRow,
  settingsOf,
  type OpenPlace,
} from "./places";
import {
  buildingArgs,
  buildingOf,
  MAX_PLACES,
  ofWarehouse,
  refused,
  writeArgs,
  type StockRefusal,
} from "./shared";

const TABLE = "stockPlaceSettings";
const MOST_LEVELS = 20;
const mm = v.optional(v.union(v.number(), v.null()));

type SettingsRow = Doc<"stockPlaceSettings">;
interface Wanted {
  readonly closedReason?: string | null | undefined;
  readonly palletWidthMm?: number | null | undefined;
  readonly palletDepthMm?: number | null | undefined;
  readonly palletHeightMm?: number | null | undefined;
  readonly stackHigh?: number | null | undefined;
  readonly condition?: string | null | undefined;
}
type Limits = Pick<
  SettingsRow,
  | "closedReason"
  | "palletWidthMm"
  | "palletDepthMm"
  | "palletHeightMm"
  | "stackHigh"
  | "condition"
>;
const FIELDS = [
  "closedReason",
  "palletWidthMm",
  "palletDepthMm",
  "palletHeightMm",
  "stackHigh",
  "condition",
] as const satisfies readonly (keyof Limits)[];

/** These decide what fits. */
const SIZES = [
  "palletWidthMm",
  "palletDepthMm",
  "palletHeightMm",
  "stackHigh",
] as const satisfies readonly (keyof Limits)[];

function wrongValue(set: Wanted): StockRefusal | null {
  if (typeof set.closedReason === "string" && !typed(set.closedReason))
    return refused(
      set.closedReason.trim() ? "TEXT_TOO_LONG" : "REASON_NEEDED",
      undefined,
      "closedReason",
    );
  if (typeof set.condition === "string" && !typed(set.condition))
    return refused("TEXT_TOO_LONG", undefined, "condition");
  for (const field of ["palletWidthMm", "palletDepthMm"] as const) {
    const value = set[field];
    if (typeof value === "number" && !sideOk(value))
      return refused("SIZE_INVALID", undefined, field);
  }
  const { palletHeightMm: height, stackHigh: high } = set;
  if (typeof height === "number" && !heightOk(height))
    return refused("SIZE_INVALID", undefined, "palletHeightMm");
  if (
    typeof high === "number" &&
    !(Number.isInteger(high) && high >= 1 && high <= MOST_LEVELS)
  )
    return refused("LEVELS_INVALID", { most: MOST_LEVELS }, "stackHigh");
  return null;
}

/** The limits with what was asked for: null gives the plan's value again. */
function limitsWith(row: SettingsRow | null, set: Wanted): Limits {
  const next: Record<string, string | number> = {};
  for (const field of FIELDS) {
    const asked = set[field];
    const value =
      asked === undefined
        ? row?.[field]
        : typeof asked === "string"
          ? field === "condition"
            ? conditionKey(asked) || "ANY"
            : typed(asked)
          : asked;
    if (value !== undefined && value !== null) next[field] = value;
  }
  return next;
}

function clashRefusal(
  clash: ClashReason,
  place: string,
  others: number,
): StockRefusal {
  if (others) return refused("SETTINGS_DO_NOT_FIT", { place, others });
  switch (clash.code) {
    case "STACKS_TOO_HIGH":
      return refused("STACKS_TOO_HIGH", { place, high: clash.high });
    case "TOO_MANY_STACKS":
      return refused("TOO_MANY_STACKS", {
        place,
        stacks: clash.stacks,
        fits: clash.fits,
      });
    case "PALLET_TOO_HIGH":
      return refused("PALLET_TOO_HIGH", {
        place,
        pallet: clash.pallet,
        height: clash.height / 1000,
        level: Math.floor(clash.level / 10) / 100,
      });
  }
}

interface Change {
  readonly open: OpenPlace;
  readonly row: SettingsRow | null;
  readonly limits: Limits;
  readonly next: PlaceSettings;
}

/** Fewer positions than before: the stacks move up to the ones that are left. */
async function reseat(
  ctx: TenantFunctionContext,
  { open: { place, seats, zone }, next }: Change,
) {
  const fit = fitOf(place, next);
  const columns = reseated(seats, fit);
  for (const { c, l, holdId, boxed } of seats) {
    const column = columns.get(c);
    if (column === undefined || column === c || !boxed) continue;
    const at = seatOrigin(place, fit, column);
    await ctx.tenantDb.patch("finishedGoodsPlacements", holdId, {
      slot: { c: column, l },
      xMm: at.x + place.x - zone.xMm,
      yMm: at.y + place.y - zone.yMm,
      ...stamp(ctx),
    });
  }
}

async function saveLimits(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly buildingId: Id<"storageBuildings">;
    readonly set: Wanted;
  },
  locationIds: readonly Id<"locations">[],
) {
  const { warehouseId, buildingId, set } = args;
  if (!locationIds.length) return refused("NO_PLACES");
  if (locationIds.length > MAX_PLACES)
    return refused("TOO_MANY_PLACES", { most: MAX_PLACES });
  if (!(await buildingOf(ctx, args))) return refused("BUILDING_NOT_FOUND");
  const wrong = wrongValue(set);
  if (wrong) return wrong;
  const places = openPlaces(ctx, warehouseId);
  const changes: Change[] = [];
  const clashes: { clash: ClashReason; place: string }[] = [];
  for (const id of locationIds) {
    const open = await placeHere(places, id, buildingId);
    if (isRefusal(open)) return open;
    const row = await placeSettingsRow(ctx, id);
    const limits = limitsWith(row, set);
    if (FIELDS.every((field) => row?.[field] === limits[field])) continue;
    const next = settingsOf({ ...limits } as SettingsRow);
    const sized = SIZES.some((field) => row?.[field] !== limits[field]);
    if (sized) {
      const { place, seats } = open;
      const fit = fitOf(place, next);
      const clash = clashOf(place, seats, fit);
      if (clash) clashes.push({ clash, place: place.code });
      else if (!positionsOf(fit))
        return refused("PLACE_TOO_SMALL", { place: place.code });
    }
    changes.push({ open, row, limits, next });
  }
  const first = clashes[0];
  if (first) return clashRefusal(first.clash, first.place, clashes.length - 1);
  if (!changes.length) return refused("NOTHING_CHANGED");

  let documentId: string | undefined;
  for (const change of changes) {
    const { open, row, limits } = change;
    // An `undefined` clears the field.
    const fields = Object.fromEntries(
      FIELDS.map((field) => [field, limits[field]]),
    );
    if (row)
      await ctx.tenantDb.patch(TABLE, row._id, { ...fields, ...stamp(ctx) });
    const id =
      row?._id ??
      (await ctx.tenantDb.insert(TABLE, {
        warehouseId,
        buildingId,
        locationId: open.place.id,
        ...limits,
        ...created(ctx),
      }));
    documentId ??= id;
    await reseat(ctx, change);
  }
  const asked = FIELDS.filter((field) => set[field] !== undefined);
  const onlyClosing = asked.length === 1 && asked[0] === "closedReason";
  const reason = onlyClosing && set.closedReason && typed(set.closedReason);
  return {
    documentId: documentId!,
    event: {
      buildingId,
      kind: "SETTINGS" as const,
      key: !onlyClosing
        ? "pallets.limits"
        : reason
          ? "pallets.closed"
          : "pallets.opened",
      values: placeValues(changes.map(({ open }) => open.place.code)),
      ...(reason ? { reason } : {}),
    },
  };
}

export const save = mutationWithOrg({
  args: {
    ...buildingArgs,
    ...writeArgs,
    locationIds: v.array(v.id("locations")),
    /** Left out: as it is. Null: the plan's value again. */
    set: v.object({
      closedReason: v.optional(v.union(v.string(), v.null())),
      palletWidthMm: mm,
      palletDepthMm: mm,
      palletHeightMm: mm,
      stackHigh: mm,
      /** Storage conditions; "ANY" when it is good for everything. */
      condition: v.optional(v.union(v.string(), v.null())),
    }),
  },
  returns: v.any(),
  permissionCode: CODE.stock.changePlaces,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) => {
    const ids = [...new Set(args.locationIds)];
    const outcome = await stockCommand(
      ctx,
      args,
      "stock.placeSettings.save",
      TABLE,
      (inner) => saveLimits(inner, args, ids),
    );
    return alsoAbout(ctx, outcome, { places: ids });
  },
});
