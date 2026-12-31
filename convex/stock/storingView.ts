/**
 * What the storing page shows of one spot: whether it would do, its row and
 * where the rows of its floor are. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { zoneOccupancyReady } from "../lib/zoneOccupancy";
import { noRoom } from "./handlingPallets";
import {
  activeCountLines,
  keptStill,
  openPlaces,
  palletRowOf,
  placeSettingsRow,
  settingsOf,
} from "./places";
import type { StepState } from "../model/stock/flow";
import {
  drawingOfRow,
  floorsOfRows,
  placeOfRows,
} from "../model/storageMap/rows";
import { waysToRow } from "../model/storageMap/rowWays";
import { ALL_OF_ONE_PLACE, blocksSooner, rowOrder } from "./rowOrder";
import { productReader } from "./rules";
import { MAX_AREAS, type RefusalValues } from "./shared";
import {
  type Pallet,
  type Zone,
  type Building,
  isSpot,
  openProblems,
  heldBy,
  roomOf,
} from "./storingSpots";

/** Why a spot cannot take the pallet: the code of a refusal and its values. */
export interface SpotRefusal {
  readonly code: string;
  readonly values?: RefusalValues | undefined;
}

/** Whether a spot would do for a pallet. */
export interface SpotVerdict {
  /** Why it cannot take the pallet now, as `putAway` would say it. */
  readonly refused: SpotRefusal | null;
  /** It may go there, in front of so many that leave sooner. */
  readonly blocks?: number;
}

export async function verdictOf(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  pallet: Pallet,
  zone: Zone,
  deep: StepState,
): Promise<SpotVerdict> {
  const open = await openPlaces(ctx, warehouseId).open(zone.locationId);
  if (!open?.active)
    return {
      refused: { code: "PLACE_NOT_IN_USE", values: { place: zone.code } },
    };
  const product = await productReader(ctx, warehouseId)(pallet.productId);
  const said = (refusal: ReturnType<typeof noRoom>) =>
    refusal && { code: refusal.error.code, values: refusal.error.values };
  const refused = said(
    noRoom(open, [palletRowOf(pallet)], () => product?.condition ?? ""),
  );
  if (refused || deep === "off") return { refused };
  const order = rowOrder(ctx, ALL_OF_ONE_PLACE);
  const { blocks } = await order.seatFor(open, await order.dayOf(pallet));
  if (!blocks) return { refused: null };
  return deep === "must"
    ? { refused: said(blocksSooner(zone.code, pallet.code, blocks)) }
    : { refused: null, blocks };
}

const rowNameOf = (zone: Zone) => zone.rowName ?? zone.label;

/** The spots of the row of one spot, and what each of them holds. */
export async function rowView(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  spot: Zone,
) {
  const { buildingId, floorId, rowName } = spot;
  const [ready, floor, inRow, reported] = await Promise.all([
    zoneOccupancyReady(ctx.tenantDb, warehouseId),
    ctx.tenantDb.get<Doc<"storageFloors">>("storageFloors", floorId),
    // A spot drawn before layouts were code has no row of its own.
    rowName === undefined
      ? [spot]
      : ctx.tenantDb
          .byIndex<Zone>("storageZones", "by_orgId_buildingId_rowName", [
            { field: "buildingId", value: buildingId },
            { field: "rowName", value: rowName },
          ])
          .all(MAX_AREAS),
    openProblems(ctx, buildingId),
  ]);
  const zones = inRow
    .filter((zone) => isSpot(zone) && zone.floorId === floorId)
    .sort((a, b) => (a.planOrder ?? 0) - (b.planOrder ?? 0));
  return {
    name: rowNameOf(spot),
    floorId,
    spots: await Promise.all(
      zones.map(async (zone) => {
        const [held, setting, lines] = await Promise.all([
          heldBy(ctx, ready, zone._id),
          placeSettingsRow(ctx, zone.locationId),
          activeCountLines(ctx, zone.locationId),
        ]);
        const settings = settingsOf(setting);
        const shut =
          reported.has(zone.locationId) ||
          lines.some(keptStill) ||
          settings.closed !== undefined;
        const room = roomOf(zone, floor?.floorNumber ?? 1, settings);
        return {
          id: zone.locationId,
          code: zone.code,
          held,
          free: shut ? 0 : Math.max(0, room - held),
        };
      }),
    ),
  };
}

/**
 * The floor of a spot: where its rows are, and how a pallet gets to the row of
 * the spot. That is worked out here, as the phone would need the whole layout.
 */
export async function floorView(
  ctx: TenantFunctionContext,
  building: Building,
  spot: Zone,
  more: {
    /** The active areas of the building, when they were read already. */
    readonly known?: readonly Zone[];
    /** Somebody may go to this one instead, so its row comes along. */
    readonly next?: Zone | undefined;
  } = {},
) {
  const { floorId } = spot;
  const [floor, drawing, zones] = await Promise.all([
    ctx.tenantDb.get<Doc<"storageFloors">>("storageFloors", floorId),
    ctx.tenantDb
      .byIndex<Doc<"storageLayoutDrawings">>(
        "storageLayoutDrawings",
        "by_orgId_buildingId",
        [{ field: "buildingId", value: building._id }],
      )
      .unique(),
    more.known?.filter((zone) => zone.floorId === floorId) ??
      ctx.tenantDb
        .byIndex<Zone>("storageZones", "by_orgId_floorId_status_code", [
          { field: "floorId", value: floorId },
          { field: "status", value: "ACTIVE" },
        ])
        .all(MAX_AREAS),
  ]);
  const rows = new Map<
    string,
    { x: number; y: number; right: number; bottom: number }
  >();
  for (const zone of zones.filter(
    (zone) => isSpot(zone) && zone.buildingId === building._id,
  )) {
    const name = rowNameOf(zone);
    const box = rows.get(name);
    rows.set(name, {
      x: Math.min(box?.x ?? Infinity, zone.xMm),
      y: Math.min(box?.y ?? Infinity, zone.yMm),
      right: Math.max(box?.right ?? 0, zone.xMm + zone.widthMm),
      bottom: Math.max(box?.bottom ?? 0, zone.yMm + zone.depthMm),
    });
  }
  const boxes = [...rows].map(([name, { x, y, right, bottom }]) => ({
    name,
    x,
    y,
    w: right - x,
    d: bottom - y,
  }));
  const layout = {
    floors: floorsOfRows(building, floor ? [floor] : []),
    areas: drawingOfRow(drawing).areas,
    places: [...zones]
      .sort((a, b) => (a.planOrder ?? 0) - (b.planOrder ?? 0))
      .map((zone) => placeOfRows(zone, null, floor?.floorNumber ?? 1)),
  };
  const { next } = more;
  const others =
    next?.floorId === floorId && rowNameOf(next) !== rowNameOf(spot);
  return {
    plan: {
      floorId,
      w: floor?.widthMm ?? Math.max(1, ...boxes.map((b) => b.x + b.w)),
      d: floor?.depthMm ?? Math.max(1, ...boxes.map((b) => b.y + b.d)),
      rows: boxes,
    },
    ways: [spot, ...(others ? [next] : [])].flatMap(
      ({ code }) => waysToRow(layout, code) ?? [],
    ),
  };
}
