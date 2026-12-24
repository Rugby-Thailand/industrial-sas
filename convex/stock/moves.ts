/** Moves of pallets inside a building: planned, picked up, put down. */
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { inventoryWriter } from "../lib/inventoryWriter";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { stockCommand } from "./command";
import { moveView } from "./handlingPages";
import { alsoAbout } from "./historyLinks";
import {
  arriveAsPlanned,
  endMoves,
  noteOnMove,
  pickUpPallets,
  planMoves,
  putDown,
} from "./movesSteps";
import { productReader } from "./rules";
import { buildingArgs, buildingOf, ofWarehouse, writeArgs } from "./shared";

const TABLE = "finishedGoodsPallets";
const palletId = v.id("finishedGoodsPallets");
const some = { ...buildingArgs, ...writeArgs, palletIds: v.array(palletId) };
const scanned = v.optional(v.union(v.literal("SCAN"), v.literal("MANUAL")));

export const plan = mutationWithOrg({
  args: {
    ...buildingArgs,
    ...writeArgs,
    moves: v.array(v.object({ palletId, locationId: v.id("locations") })),
  },
  returns: v.any(),
  permissionCode: CODE.stock.movePallets,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.moves.plan", TABLE, (inner) =>
      planMoves(inner, args),
    ),
});

/** Moved already, without a plan. */
export const moveNow = mutationWithOrg({
  args: {
    ...some,
    locationId: v.id("locations"),
    scanned,
    slots: v.optional(
      v.array(v.object({ column: v.number(), level: v.number() })),
    ),
  },
  returns: v.any(),
  permissionCode: CODE.stock.movePallets,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.moves.moveNow", TABLE, (inner) =>
      putDown(inner, args),
    ),
});

export const pickUp = mutationWithOrg({
  args: some,
  returns: v.any(),
  permissionCode: CODE.stock.movePallets,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    alsoAbout(
      ctx,
      await stockCommand(ctx, args, "stock.moves.pickUp", TABLE, (inner) =>
        pickUpPallets(inner, args),
      ),
      { pallets: args.palletIds },
    ),
});

/** Picked up, but it goes back where it was. */
export const putBack = mutationWithOrg({
  args: some,
  returns: v.any(),
  permissionCode: CODE.stock.movePallets,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.moves.putBack", TABLE, (inner) =>
      endMoves(inner, args, "PUT_BACK"),
    ),
});

export const cancel = mutationWithOrg({
  args: some,
  returns: v.any(),
  permissionCode: CODE.stock.movePallets,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.moves.cancel", TABLE, (inner) =>
      endMoves(inner, args, "CANCEL"),
    ),
});

/** Put down at the planned place, or at another one. */
export const arrive = mutationWithOrg({
  args: { ...some, scanned, locationId: v.optional(v.id("locations")) },
  returns: v.any(),
  permissionCode: CODE.stock.movePallets,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.moves.arrive", TABLE, (inner) => {
      const { locationId, ...rest } = args;
      return locationId
        ? putDown(inner, { ...rest, locationId }, true)
        : arriveAsPlanned(inner, rest);
    }),
});

export const note = mutationWithOrg({
  args: { ...writeArgs, palletId, text: v.string() },
  returns: v.any(),
  permissionCode: CODE.stock.movePallets,
  target: { table: TABLE, id: (args) => args.palletId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    alsoAbout(
      ctx,
      await stockCommand(ctx, args, "stock.moves.note", TABLE, (inner) =>
        noteOnMove(inner, args),
      ),
      { pallets: [args.palletId] },
    ),
});

const MAX_MOVES = 200;

/** Planned and running moves from or to this building, the oldest first. */
export const list = queryWithOrg({
  args: buildingArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "finishedGoodsMoves" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    if (!(await buildingOf(ctx, args))) return { items: [], more: false };
    const parts = await Promise.all(
      (["IN_TRANSIT", "RESERVED"] as const).flatMap((status) =>
        (
          [
            ["by_orgId_sourceBuildingId_status", "sourceBuildingId"],
            ["by_orgId_targetBuildingId_status", "targetBuildingId"],
          ] as const
        ).map(([index, field]) =>
          ctx.tenantDb
            .byIndex<Doc<"finishedGoodsMoves">>("finishedGoodsMoves", index, [
              { field, value: args.buildingId },
              { field: "status", value: status },
            ])
            .upTo(MAX_MOVES),
        ),
      ),
    );
    const moves = [
      ...new Map(
        parts.flatMap(({ rows }) => rows).map((move) => [move._id, move]),
      ).values(),
    ];
    const products = productReader(ctx, args.warehouseId);
    const items = await Promise.all(
      moves.slice(0, MAX_MOVES).map(async (move) => {
        const pallet = await ctx.tenantDb.get<Doc<"finishedGoodsPallets">>(
          "finishedGoodsPallets",
          move.palletId,
        );
        if (!pallet) return [];
        const product = await products(pallet.productId);
        return [
          {
            ...(await moveView(ctx, move)),
            pallet: {
              id: pallet._id,
              code: pallet.code,
              pieces: pallet.quantity,
              product: product?.name ?? "",
              unit: product?.unit ?? "",
            },
          },
        ];
      }),
    );
    return {
      items: items.flat(),
      more:
        moves.length > MAX_MOVES || parts.some(({ truncated }) => truncated),
    };
  },
});
