/** Pallets on the way between two of our own buildings. */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { stamp } from "../finishedGoods";
import { inventoryWriter } from "../lib/inventoryWriter";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { palletRetirementPatch } from "../model/finishedGoods/palletLifecycle";
import { OWN_REASONS } from "../model/stock/reasons";
import { roundPieces } from "../model/stock/shipping";
import { stockCommand, type StockEvent } from "./command";
import { mayAlso } from "./handlingPallets";
import { buildingReader, labelReader, tooLong, typed } from "./productsShared";
import {
  buildingArgs,
  buildingOf,
  MAX_NOTE,
  MAX_PALLETS,
  ofWarehouse,
  refused,
  rollBack,
  rowOf,
  writeArgs,
  type StockRefusal,
} from "./shared";
import { peopleReader } from "./people";

type Pallet = Doc<"finishedGoodsPallets">;
type Transfer = Doc<"stockTransfers">;

const MAX_LISTED = 50;
/** Pallets one list reads; the transfers after that are left out. */
const MAX_LISTED_PALLETS = 600;

async function onTheWay(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly buildingId: Id<"storageBuildings">;
  },
  side: "to" | "from",
) {
  if (!(await buildingOf(ctx, args))) return null;
  const { rows, truncated } = await ctx.tenantDb
    .byIndex<Transfer>(
      "stockTransfers",
      side === "to"
        ? "by_orgId_toBuildingId_status_sentAt"
        : "by_orgId_fromBuildingId_status_sentAt",
      [
        {
          field: side === "to" ? "toBuildingId" : "fromBuildingId",
          value: args.buildingId,
        },
        { field: "status", value: "ON_THE_WAY" },
      ],
    )
    .upTo(MAX_LISTED);
  const building = buildingReader(ctx);
  const label = labelReader(ctx, args.warehouseId);
  const person = peopleReader(ctx);
  const items = [];
  let read = 0;
  for (const row of rows) {
    if (read >= MAX_LISTED_PALLETS) break;
    read += row.palletIds.length;
    const pallets = await Promise.all(
      row.palletIds.map(async (id) => {
        const pallet = await ctx.tenantDb.getX<Pallet>(
          "finishedGoodsPallets",
          id,
        );
        return {
          id,
          code: pallet.code,
          product: await label(pallet.productId),
          lot: pallet.lot ?? "",
          expiresOn: pallet.expiresOn ?? null,
          pieces: pallet.quantity,
        };
      }),
    );
    items.push({
      id: row._id,
      number: row.number,
      from: await building(row.fromBuildingId),
      to: await building(row.toBuildingId),
      reference: row.reference ?? null,
      sentAt: row.sentAt,
      by: await person(row.sentByUserId),
      pallets,
      pieces: roundPieces(pallets.reduce((sum, p) => sum + p.pieces, 0)),
    });
  }
  return { items, more: truncated || items.length < rows.length };
}

/** On the way to this building. */
export const coming = queryWithOrg({
  args: buildingArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "storageBuildings", id: (args) => args.buildingId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => onTheWay(ctx, args, "to"),
});

/** Sent from this building, and not confirmed by the other one yet. */
export const leaving = queryWithOrg({
  args: buildingArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "storageBuildings", id: (args) => args.buildingId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => onTheWay(ctx, args, "from"),
});

interface ArriveArgs {
  readonly warehouseId: Id<"warehouses">;
  readonly transferId: Id<"stockTransfers">;
  readonly palletIds: readonly Id<"finishedGoodsPallets">[];
  readonly lost: boolean;
  readonly reason?: string | undefined;
}

/** The pallets that arrived and the ones that did not, or why not. */
async function splitArrival(
  ctx: TenantFunctionContext,
  args: ArriveArgs,
): Promise<
  { transfer: Transfer; arrived: Pallet[]; missing: Pallet[] } | StockRefusal
> {
  const { warehouseId } = args;
  const transfer = await rowOf<Transfer>(
    ctx,
    "stockTransfers",
    warehouseId,
    args.transferId,
  );
  if (!transfer) return refused("TRANSFER_NOT_FOUND");
  if (transfer.status !== "ON_THE_WAY")
    return refused(
      transfer.status === "ARRIVED" ? "TRANSFER_ARRIVED" : "TRANSFER_CANCELLED",
      { number: transfer.number },
    );
  const long = tooLong({ reason: args.reason }, MAX_NOTE);
  if (long) return long;
  if (args.palletIds.length > MAX_PALLETS)
    return refused("TOO_MANY_PALLETS", { most: MAX_PALLETS });
  const ticked = new Set(args.palletIds);
  for (const id of ticked)
    if (!transfer.palletIds.includes(id)) {
      const other = await ctx.tenantDb.get<Pallet>("finishedGoodsPallets", id);
      return refused("PALLET_NOT_IN_TRANSFER", {
        pallet: other?.warehouseId === warehouseId ? other.code : "",
      });
    }
  const pallets = await Promise.all(
    transfer.palletIds.map((id) =>
      ctx.tenantDb.getX<Pallet>("finishedGoodsPallets", id),
    ),
  );
  const stray = pallets.find(({ transferId }) => transferId !== transfer._id);
  if (stray) return refused("PALLET_NOT_IN_TRANSFER", { pallet: stray.code });
  const arrived = pallets.filter(({ _id }) => ticked.has(_id));
  const missing = pallets.filter(({ _id }) => !ticked.has(_id));
  return arrived.length || (args.lost && missing.length)
    ? { transfer, arrived, missing }
    : refused("NOTHING_TICKED");
}

async function stillOnTheWay(
  ctx: TenantFunctionContext,
  transfer: Transfer,
  left: readonly Pallet[],
) {
  await ctx.tenantDb.patch("stockTransfers", transfer._id, {
    palletIds: left.map(({ _id }) => _id),
    ...(left.length
      ? {}
      : { status: "ARRIVED" as const, arrivedAt: Date.now() }),
    ...stamp(ctx),
  });
}

/** They are in no building's stock, so the loss has to be spelled out. */
const lostLines = (pallets: readonly Pallet[]) =>
  pallets.map(({ productId, lot, lotId, quantity }) => ({
    productId,
    ...(lot === undefined ? {} : { lot }),
    // Lets the book use what this lot cost.
    ...(lotId === undefined ? {} : { lotId }),
    pallets: -1,
    pieces: -quantity,
  }));

const eventOf = async (
  ctx: TenantFunctionContext,
  transfer: Transfer,
  pallets: readonly Pallet[],
) => {
  const from = (await buildingReader(ctx)(transfer.fromBuildingId)).name;
  return {
    buildingId: transfer.toBuildingId,
    values: {
      pallets: pallets.length,
      from,
      reference: transfer.reference ?? transfer.number,
    },
    party: from,
  } satisfies Partial<StockEvent>;
};

/**
 * What was ticked is here and waits for a place. The rest stays on the way,
 * or was lost: that is a change of its own in the book, a loss of the building
 * that should have received it.
 */
export const arrive = mutationWithOrg({
  args: {
    ...writeArgs,
    transferId: v.id("stockTransfers"),
    palletIds: v.array(v.id("finishedGoodsPallets")),
    /** What is not ticked was lost. */
    lost: v.boolean(),
    reason: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: "stockTransfers", id: (args) => args.transferId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) => {
    const loss = args.lost
      ? await stockCommand(
          ctx,
          args,
          "stock.transfers.lose",
          "stockTransfers",
          async (inner) => {
            const split = await splitArrival(inner, args);
            if ("written" in split) return split;
            const { transfer, arrived, missing } = split;
            if (!missing.length) return { documentId: transfer._id };
            // A loss like any other; without the right they stay on the way.
            if (!(await mayAlso(inner, CODE.stock.approveStock)))
              return refused("NOT_ALLOWED");
            const now = Date.now();
            const note = typed(args.reason);
            for (const pallet of missing)
              await inner.tenantDb.patch("finishedGoodsPallets", pallet._id, {
                transferId: undefined,
                ...palletRetirementPatch(
                  "WRITTEN_OFF",
                  now,
                  note ?? OWN_REASONS.lostOnTheWay,
                ),
                ...stamp(inner),
              });
            await stillOnTheWay(inner, transfer, arrived);
            const event = await eventOf(inner, transfer, missing);
            return {
              documentId: transfer._id,
              event: {
                ...event,
                kind: "WRITTEN_OFF",
                key: note ? "flows.lostWithNote" : "flows.lost",
                values: { ...event.values, ...(note ? { note } : {}) },
                reason: OWN_REASONS.lostOnTheWay,
                lines: lostLines(missing),
              },
            };
          },
        )
      : null;
    if (loss && (!loss.written || !args.palletIds.length)) return loss;
    const outcome = await stockCommand(
      ctx,
      args,
      "stock.transfers.arrive",
      "stockTransfers",
      async (inner) => {
        const split = await splitArrival(inner, args);
        if ("written" in split) {
          if (loss) rollBack(split.error.code, split.error.values);
          return split;
        }
        const { transfer, arrived, missing } = split;
        for (const pallet of arrived)
          await inner.tenantDb.patch("finishedGoodsPallets", pallet._id, {
            transferId: undefined,
            waitingBuildingId: transfer.toBuildingId,
            ...stamp(inner),
          });
        await stillOnTheWay(inner, transfer, missing);
        return {
          documentId: transfer._id,
          event: {
            ...(await eventOf(inner, transfer, arrived)),
            kind: "CAME_FROM_BUILDING",
            key: "flows.arrived",
          },
        };
      },
    );
    return loss?.written && loss.historyId
      ? { ...outcome, lossHistoryId: loss.historyId }
      : outcome;
  },
});
