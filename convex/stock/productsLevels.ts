/**
 * How much of a product is in a building and how much is coming, for the
 * product page, for what runs low and for orders.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { addDays, type IsoDate } from "../model/hr/calendar";
import { usedADay, USE_DAYS } from "../model/stock/ordering";
import { dueOf } from "../model/stock/receiving";
import { roundPieces } from "../model/stock/shipping";
import { waitingInTotals } from "./board";
import { zoneStockReader } from "./places";
import { bookOf } from "./productsShared";
import { MAX_AREAS } from "./shared";

const MAX_OPEN = 1_000;
const MAX_ON_THE_WAY = 3_000;
const MAX_DAY_ROWS = 2_000;

export interface Amount {
  readonly pieces: number;
  readonly pallets: number;
}
export const NOTHING: Amount = { pieces: 0, pallets: 0 };

class Sums extends Map<string, Amount> {
  add(id: string, pieces: number, pallets = 1) {
    const sum = this.get(id) ?? NOTHING;
    this.set(id, {
      pieces: roundPieces(sum.pieces + pieces),
      pallets: sum.pallets + pallets,
    });
  }
}

interface Building {
  readonly warehouseId: Id<"warehouses">;
  readonly buildingId: Id<"storageBuildings">;
}

/** Sums by product. `more`: there was more than one answer can add up. */
interface Added<T> {
  readonly sums: ReadonlyMap<string, T>;
  readonly more: boolean;
}

/** Everything in one building by product, also what waits or is on hold. */
export async function stockIn(
  ctx: TenantFunctionContext,
  { warehouseId, buildingId }: Building,
): Promise<Added<Amount>> {
  const zones = await ctx.tenantDb
    .byIndex<Doc<"storageZones">>("storageZones", "by_orgId_buildingId_code", [
      { field: "buildingId", value: buildingId },
    ])
    .all(MAX_AREAS);
  const read = zoneStockReader(ctx, warehouseId, { moves: false });
  const sums = new Sums();
  for (const { holds, pallets } of await Promise.all(
    zones.map(({ _id }) => read(_id)),
  ))
    for (const hold of holds) {
      const pallet = pallets.get(hold.palletId);
      // The place a move goes to is only kept free for it.
      if (pallet && pallet.holdId === hold.id)
        sums.add(pallet.productId, pallet.pieces);
    }
  const { waiting, truncated } = await waitingInTotals(
    ctx,
    warehouseId,
    buildingId,
  );
  for (const { productId, quantity } of waiting) sums.add(productId, quantity);
  return { sums, more: truncated };
}

/** Deliveries that are still open, those only asked for as well. */
export async function openDeliveries(
  ctx: TenantFunctionContext,
  buildingId: string,
) {
  const lists = await Promise.all(
    (["EXPECTED", "REQUESTED"] as const).map((status) =>
      ctx.tenantDb
        .byIndex<Doc<"stockDeliveries">>(
          "stockDeliveries",
          "by_orgId_buildingId_status_expectedOn",
          [
            { field: "buildingId", value: buildingId },
            { field: "status", value: status },
          ],
        )
        .upTo(MAX_OPEN),
    ),
  );
  return {
    rows: lists.flatMap(({ rows }) => rows),
    more: lists.some(({ truncated }) => truncated),
  };
}

/** Pieces still due from suppliers or on the way from another building. */
export async function comingTo(
  ctx: TenantFunctionContext,
  buildingId: string,
): Promise<Added<number>> {
  const [deliveries, transfers] = await Promise.all([
    openDeliveries(ctx, buildingId),
    ctx.tenantDb
      .byIndex<Doc<"stockTransfers">>(
        "stockTransfers",
        "by_orgId_toBuildingId_status_sentAt",
        [
          { field: "toBuildingId", value: buildingId },
          { field: "status", value: "ON_THE_WAY" },
        ],
      )
      .upTo(MAX_OPEN),
  ]);
  const sums = new Map<string, number>();
  const add = (id: string, pieces: number) =>
    sums.set(id, roundPieces((sums.get(id) ?? 0) + pieces));
  for (const { lines } of deliveries.rows)
    for (const line of lines) add(line.productId, dueOf(line));
  const ids = transfers.rows.flatMap(({ palletIds }) => palletIds);
  for (const pallet of await Promise.all(
    ids
      .slice(0, MAX_ON_THE_WAY)
      .map((id) =>
        ctx.tenantDb.getX<Doc<"finishedGoodsPallets">>(
          "finishedGoodsPallets",
          id,
        ),
      ),
  ))
    add(pallet.productId, pallet.quantity);
  return {
    sums,
    more: deliveries.more || transfers.truncated || ids.length > MAX_ON_THE_WAY,
  };
}

/** Pieces of a product that leave a building on an average day. */
export async function dailyUse(
  ctx: TenantFunctionContext,
  buildingId: string,
  productId: string,
  today: IsoDate,
) {
  const { rows } = await ctx.tenantDb
    .byIndex<Doc<"stockDailyFlow">>(
      "stockDailyFlow",
      "by_orgId_buildingId_productId_day_kind_reason",
      [
        { field: "buildingId", value: buildingId },
        { field: "productId", value: productId },
      ],
      {
        field: "day",
        lower: { value: addDays(today, 1 - USE_DAYS), inclusive: true },
        upper: { value: today, inclusive: true },
      },
    )
    .upTo(MAX_DAY_ROWS);
  return usedADay(rows);
}

export interface LivePallet {
  readonly pallet: Doc<"finishedGoodsPallets">;
  /** Null: on the way between two buildings, or nobody said where it waits. */
  readonly buildingId: Id<"storageBuildings"> | null;
  readonly placement: Doc<"finishedGoodsPlacements"> | null;
}
const MAX_OF_PRODUCT = 1_500;

/** Pallets of a product that we still have, in any building. */
export async function livePallets(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  productId: string,
  {
    only = () => true,
    most = MAX_OF_PRODUCT,
    listed = most,
  }: {
    readonly only?: (pallet: Doc<"finishedGoodsPallets">) => boolean;
    /** Of the product, and of everything that waits in the warehouse. */
    readonly most?: number;
    /** Of those it is about. Each costs a read of its own. */
    readonly listed?: number;
  } = {},
): Promise<{ readonly items: LivePallet[]; readonly more: boolean }> {
  const db = ctx.tenantDb;
  type Pallet = Doc<"finishedGoodsPallets">;
  const lists = await Promise.all([
    ...(["STORED", "RESERVED"] as const).map((status) =>
      db
        .byIndex<Pallet>("finishedGoodsPallets", "by_orgId_productId_status", [
          { field: "productId", value: productId },
          { field: "status", value: status },
        ])
        .upTo(most),
    ),
    // Pallets that left keep this status, so ask only for those still here.
    ...(["AWAITING_PLACEMENT", "AWAITING_MEASUREMENT"] as const).map((status) =>
      db
        .byIndex<Pallet>(
          "finishedGoodsPallets",
          "by_orgId_warehouseId_retiredAt_status_statusChangedAt",
          [
            { field: "warehouseId", value: warehouseId },
            { field: "retiredAt", value: undefined, missing: true },
            { field: "status", value: status },
          ],
        )
        .upTo(most),
    ),
  ]);
  const pallets = lists
    .flatMap(({ rows }) => rows)
    .filter(
      (pallet) =>
        pallet.productId === productId &&
        pallet.warehouseId === warehouseId &&
        pallet.retiredAt === undefined &&
        only(pallet),
    );
  // Pallets of older screens do not say where they wait. They count as in the
  // totals (`waitingInTotals`): in the first building.
  const unsaid = pallets.some(
    ({ placementId, waitingBuildingId, transferId }) =>
      !placementId && !waitingBuildingId && !transferId,
  );
  const first = unsaid ? await bookOf(ctx, warehouseId) : null;
  return {
    items: await Promise.all(
      pallets.slice(0, listed).map(async (pallet) => {
        const placement = pallet.placementId
          ? await db.get<Doc<"finishedGoodsPlacements">>(
              "finishedGoodsPlacements",
              pallet.placementId,
            )
          : null;
        return {
          pallet,
          placement,
          buildingId: pallet.transferId
            ? null
            : (placement?.buildingId ?? pallet.waitingBuildingId ?? first),
        };
      }),
    ),
    more: pallets.length > listed || lists.some(({ truncated }) => truncated),
  };
}
