/** What waits for somebody in a building this morning. */
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  isShort,
  piecesHere,
  type MorningFacts,
} from "../model/stock/reporting";
import { buildingStock, type Building } from "./reportsStock";
import { productReader, stockRules } from "./rules";
import { dayOf } from "./shared";

const MAX_OPEN = 200;
const MAX_BOOKED = 3_000;
const MAX_MINIMUMS = 5_000;

export async function morningFacts(
  ctx: TenantFunctionContext,
  at: Building,
): Promise<MorningFacts & { more: boolean }> {
  const db = ctx.tenantDb;
  const building = { field: "buildingId", value: at.buildingId };
  const waiting = (status: string) => [
    building,
    { field: "status", value: status },
  ];
  const [
    stock,
    rules,
    shipments,
    trucks,
    booked,
    deliveries,
    transfers,
    reviews,
    minimums,
  ] = await Promise.all([
    buildingStock(ctx, at),
    stockRules(ctx, at.warehouseId),
    db
      .byIndex<Doc<"stockShipments">>(
        "stockShipments",
        "by_orgId_buildingId_hasStops_status_leavesOn",
        [
          building,
          // A truck with stops counts as a truck once something is on it.
          { field: "hasStops", value: undefined, missing: true },
          { field: "status", value: "PLANNED" },
        ],
      )
      .upTo(MAX_OPEN),
    db
      .byIndex<Doc<"stockShipments">>(
        "stockShipments",
        "by_orgId_buildingId_status_leavesOn",
        waiting("LOADING"),
      )
      .upTo(MAX_OPEN),
    db
      .byIndex<Doc<"stockShipmentPallets">>(
        "stockShipmentPallets",
        "by_orgId_buildingId_active",
        [building, { field: "active", value: true }],
      )
      .upTo(MAX_BOOKED),
    db
      .byIndex<Doc<"stockDeliveries">>(
        "stockDeliveries",
        "by_orgId_buildingId_status_expectedOn",
        waiting("EXPECTED"),
      )
      .upTo(MAX_OPEN),
    db
      .byIndex<Doc<"stockTransfers">>(
        "stockTransfers",
        "by_orgId_toBuildingId_status_sentAt",
        [
          { field: "toBuildingId", value: at.buildingId },
          { field: "status", value: "ON_THE_WAY" },
        ],
      )
      .upTo(MAX_OPEN),
    db
      .byIndex<Doc<"stockCounts">>(
        "stockCounts",
        "by_orgId_buildingId_status_createdAt",
        waiting("REVIEW"),
      )
      .upTo(MAX_OPEN),
    db
      .byIndex<Doc<"stockMinimums">>(
        "stockMinimums",
        "by_orgId_buildingId_productId",
        [building],
      )
      .upTo(MAX_MINIMUMS),
  ]);
  const filled = new Set<string>(trucks.rows.map(({ _id }) => _id));
  const onTruck = new Set(
    booked.rows.flatMap(({ shipmentId, palletId }) =>
      filled.has(shipmentId) ? [String(palletId)] : [],
    ),
  );
  const pallets = new Map(stock.pallets.map((pallet) => [pallet.id, pallet]));
  const here = piecesHere(stock.pallets);
  const product = productReader(ctx, at.warehouseId);
  const low = await Promise.all(
    minimums.rows
      .filter(({ productId, least }) => (here.get(productId) ?? 0) < least)
      .map(async ({ productId }) => (await product(productId))?.name ?? ""),
  );
  const lots = new Map(
    stock.pallets.flatMap(({ lot, expires }) =>
      expires === undefined ? [] : [[lot, { code: lot, expires }] as const],
    ),
  );
  return {
    today: dayOf(ctx),
    expirySoonDays: rules.expirySoonDays,
    shipments: shipments.rows.map(({ _id, leavesOn, lines }) => ({
      leavesOn,
      short: isShort(
        lines,
        booked.rows
          .filter(({ shipmentId }) => shipmentId === _id)
          .flatMap(({ palletId, pieces, byHand }) => {
            const pallet = pallets.get(palletId);
            return pallet
              ? [
                  {
                    productId: pallet.productId,
                    pieces: Math.min(pieces ?? pallet.pieces, pallet.pieces),
                    byHand,
                  },
                ]
              : [];
          }),
      ),
    })),
    deliveries: deliveries.rows.map(({ expectedOn, supplierName }) => ({
      expectedOn,
      from: supplierName,
    })),
    transfers: transfers.rows.length,
    /** Neither on a place, nor with one kept for it, nor on a truck. */
    waiting: stock.pallets.filter(
      ({ id, placeId, holdId }) => !placeId && !holdId && !onTruck.has(id),
    ).length,
    lots: [...lots.values()],
    low,
    toApprove: reviews.rows.length,
    more:
      stock.more ||
      [
        shipments,
        trucks,
        booked,
        deliveries,
        transfers,
        reviews,
        minimums,
      ].some(({ truncated }) => truncated),
  };
}
