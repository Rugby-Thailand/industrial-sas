/**
 * Free stock for a customer's order: what is here and promised to nobody, and
 * booking it. A delivery with a day becomes a planned shipment, which is how
 * the storage map already shows what to send on a day: it books the pallets,
 * so nobody else can have them, and it can take a part of one. What is kept
 * without a day goes to the order's job without a day (`keepForJob`).
 * Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { arrivedOf } from "../model/stock/arrivals";
import { holding, piecesOf } from "../model/stock/palletParts";
import { roundPieces, stackOf, type Leaving } from "../model/stock/shipping";
import { sentBackOf } from "./comingBack";
import { recordedChange } from "./command";
import { arrivalRequired } from "./customerFloor";
import { checked } from "./orderJobs";
import { jobLinesOf, wasPacked, type PalletLine } from "./palletJobs";
import { palletTrucks } from "./palletTrucks";
import { openPlaces } from "./places";
import { dayOf, MAX_PALLETS, rowOf } from "./shared";
import { book, bookingsOf } from "./shipmentsBooking";
import type { Released } from "./orderShipments";
import { leavingReader } from "./shipmentsPicking";
import {
  cancelShipment,
  insertShipment,
  type Party,
} from "./shipmentsPlanning";

type Shipment = Doc<"stockShipments">;
type Dispatch = Doc<"stockDispatches">;
type PalletId = Id<"finishedGoodsPallets">;
type ProductId = Id<"finishedGoodsProducts">;

/** Pallets from stock that one change may book or keep, over all of it. */
export const MAX_FROM_STOCK = 100;

interface Take {
  readonly palletId: PalletId;
  /** Only so many of it; the rest stays free once this has left. */
  readonly pieces?: number;
}
export interface BuildingTake {
  readonly buildingId: Id<"storageBuildings">;
  readonly pieces: number;
  readonly pallets: readonly Take[];
}
export interface Taken {
  readonly pieces: number;
  readonly buildings: readonly BuildingTake[];
  /** There is more, but not in one shipment or one change. */
  readonly tooMany: boolean;
  /**
   * It is less than was asked for, and nobody knows if there is more: the
   * product stands in more places than one look goes through.
   */
  readonly notSeen: boolean;
}

interface Free {
  /** Pallets with the same one stand on each other. */
  readonly stack: string;
  readonly palletId: PalletId;
  readonly buildingId: Id<"storageBuildings">;
  readonly pieces: number;
}
/** Where a pallet stands. `openPlaces` gives every place its zone. */
const buildingOf = ({ place }: Leaving) =>
  (place as Leaving["place"] & { readonly zone: Doc<"storageZones"> }).zone
    .buildingId;

/**
 * What is free in a warehouse, and what is taken of it in one change. Free is
 * a pallet in a spot that no job, shipment or move has, that is not on hold,
 * not too old, needs no machine any more and can be got at. `take` only takes
 * it off the list; `bookFromStock` and `keepForJob` write it. `products`: how
 * many are asked for in this change. They share what one look goes through.
 */
export function freeStock(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  {
    products,
    today = dayOf(ctx),
  }: { readonly products: number; readonly today?: string },
) {
  const reader = leavingReader(ctx, {
    warehouseId,
    buildingId: null,
    today,
    places: openPlaces(ctx, warehouseId, { together: true }),
    toBuilding: false,
    onlyFree: true,
    products,
  });
  const lists = new Map<ProductId, Free[]>();
  /** What comes free with the change goes first. */
  const released = new Map<ProductId, Free[]>();
  let booked = 0;
  const listOf = async (productId: ProductId) => {
    const known = lists.get(productId);
    if (known) return known;
    const order = await reader.order(
      { productId, unit: "PALLETS", quantity: 1 },
      new Set(),
      { all: true },
    );
    const found = order.map((item) => ({
      stack: stackOf(item),
      palletId: item.seat.pallet.id as PalletId,
      buildingId: buildingOf(item),
      pieces: item.seat.pallet.pieces,
    }));
    const list = [...(released.get(productId) ?? []), ...found];
    lists.set(productId, list);
    return list;
  };
  /** Those that never had a job. */
  const neverPacked = async (productId: ProductId, list: readonly Free[]) => {
    const pallets = new Map(
      (await reader.stored(productId)).map((pallet) => [pallet._id, pallet]),
    );
    const ids = await Promise.all(
      list.map(async ({ palletId }) => {
        // One that the change itself takes off a shipment is not among them.
        const pallet =
          pallets.get(palletId) ??
          (await ctx.tenantDb.getX<Doc<"finishedGoodsPallets">>(
            "finishedGoodsPallets",
            palletId,
          ));
        return wasPacked(pallet) || (await jobLinesOf(ctx, palletId)).length
          ? []
          : [palletId];
      }),
    );
    return new Set(ids.flat());
  };
  const sum = (list: readonly Free[]) =>
    list.reduce((all, { pieces }) => roundPieces(all + pieces), 0);

  return {
    /** Pallets that the same change takes off a shipment are free for it too. */
    release({ productId, buildingId, pallets }: Released) {
      // Nobody has to look for more of it when nothing is taken.
      const all = lists.has(productId) ? lists : released;
      all.set(productId, [
        ...pallets.map(({ palletId, pieces }) => ({
          stack: `released|${palletId}`,
          palletId,
          buildingId,
          pieces,
        })),
        ...(all.get(productId) ?? []),
      ]);
    },
    async free(productId: ProductId) {
      return {
        pieces: sum(await listOf(productId)),
        /** It may be more: one look does not go through all there is. */
        more: reader.mayBeMore(productId),
      };
    },
    /**
     * Up to so many pieces. From one building when one has them all, so the
     * customer gets one shipment. `whole`: only whole pallets, and none that
     * ever had a job; a building counts with what can be used of it.
     */
    async take(
      productId: ProductId,
      pieces: number,
      { whole = false }: { readonly whole?: boolean } = {},
    ): Promise<Taken> {
      const list = await listOf(productId);
      const fits = whole ? await neverPacked(productId, list) : null;
      const buildings = new Map<Id<"storageBuildings">, Free[]>();
      for (const one of fits
        ? list.filter(({ palletId }) => fits.has(palletId))
        : list)
        buildings.set(one.buildingId, [
          ...(buildings.get(one.buildingId) ?? []),
          one,
        ]);
      /** What it gives: as whole pallets, one that is too large gives none. */
      const gives = (own: readonly Free[]) =>
        whole
          ? own.reduce(
              (all, one) =>
                roundPieces(all + one.pieces) > pieces
                  ? all
                  : roundPieces(all + one.pieces),
              0,
            )
          : sum(own);
      const enough = [...buildings.values()].find(
        (own) => gives(own) >= pieces,
      );
      const order = enough
        ? [enough]
        : [...buildings.values()].sort((a, b) => gives(b) - gives(a));
      const gone = new Set<PalletId>();
      const stacks = new Set<string>();
      let need = pieces;
      let tooMany = false;
      const found: BuildingTake[] = [];
      for (const own of order) {
        const pallets: Take[] = [];
        for (const one of own) {
          if (need <= 0) break;
          if (stacks.has(one.stack)) continue;
          const part = one.pieces > need;
          if (whole && part) continue;
          if (pallets.length >= MAX_PALLETS || booked >= MAX_FROM_STOCK) {
            tooMany = true;
            break;
          }
          pallets.push({
            palletId: one.palletId,
            ...(part ? { pieces: need } : {}),
          });
          booked += 1;
          gone.add(one.palletId);
          // The rest of it stays on what is below.
          if (part) stacks.add(one.stack);
          need = part ? 0 : roundPieces(need - one.pieces);
        }
        const took = own
          .filter(({ palletId }) => gone.has(palletId))
          .reduce(
            (all, { palletId, pieces: has }) =>
              roundPieces(
                all +
                  (pallets.find((one) => one.palletId === palletId)?.pieces ??
                    has),
              ),
            0,
          );
        if (pallets.length)
          found.push({
            buildingId: own[0]!.buildingId,
            pieces: took,
            pallets,
          });
      }
      lists.set(
        productId,
        list.filter(
          ({ palletId, stack }) => !gone.has(palletId) && !stacks.has(stack),
        ),
      );
      return {
        pieces: roundPieces(pieces - need),
        buildings: found,
        tooMany,
        notSeen: need > 0 && !tooMany && reader.mayBeMore(productId),
      };
    },
  };
}
export type FreeStockReader = ReturnType<typeof freeStock>;

/** One planned shipment for each building, with its pallets booked. */
export async function bookFromStock(
  ctx: TenantFunctionContext,
  {
    warehouseId,
    productId,
    taken,
    ...fields
  }: {
    readonly warehouseId: Id<"warehouses">;
    readonly productId: ProductId;
    readonly taken: Taken;
    readonly orderId: Id<"salesOrders">;
    readonly to: Party;
    readonly leavesOn: string;
    /** The number of the order, as the shipment list shows it. */
    readonly reference: string;
  },
): Promise<{ shipmentId: Id<"stockShipments">; pieces: number }[]> {
  const made: { shipmentId: Id<"stockShipments">; pieces: number }[] = [];
  for (const { buildingId, pieces, pallets } of taken.buildings) {
    const { documentId } = await checked(
      recordedChange(ctx, warehouseId, async (inner) => {
        const { number, shipmentId } = await insertShipment(inner, {
          ...fields,
          warehouseId,
          buildingId,
          lines: [{ productId, unit: "PIECES", quantity: pieces }],
        });
        await book(
          inner,
          { _id: shipmentId, warehouseId, buildingId },
          pallets.map((one) => ({ ...one, byHand: false })),
        );
        return {
          documentId: shipmentId,
          event: {
            buildingId,
            kind: "PLANNED",
            key: "flows.shipmentPlanned",
            values: { number, pallets: pallets.length },
            party: fields.to.name,
            byOrder: true,
          },
        };
      }),
    );
    made.push({ shipmentId: documentId as Id<"stockShipments">, pieces });
  }
  return made;
}

/** Times one shipment left, with those that were undone: all there are. */
const MAX_SENDINGS = 200;

/** How far a shipment of an order is, for one product. */
export async function shipmentProgress(
  ctx: Pick<TenantFunctionContext, "tenantDb">,
  warehouseId: Id<"warehouses">,
  shipmentId: Id<"stockShipments">,
  productId: ProductId,
) {
  const shipment = await rowOf<Shipment>(
    ctx,
    "stockShipments",
    warehouseId,
    shipmentId,
  );
  if (!shipment) return null;
  const booked = await bookingsOf(ctx, shipmentId);
  const { rows: sendings, truncated } = await ctx.tenantDb
    .byIndex<Dispatch>("stockDispatches", "by_orgId_shipmentId", [
      { field: "shipmentId", value: shipmentId },
    ])
    .upTo(MAX_SENDINGS);
  const here = booked
    .filter(({ pallet }) => pallet.productId === productId)
    .reduce((sum, { pieces }) => roundPieces(sum + pieces), 0);
  let [left, arrived, returned] = [0, 0, 0];
  const required = arrivalRequired(ctx);
  let waiting = truncated;
  for (const sending of sendings) {
    if (sending.undoneAt !== undefined) continue;
    if (!waiting && (await required(sending))) waiting = true;
    for (const one of sending.pallets)
      if (one.productId === productId) {
        // What came back or got lost on the way is still to deliver.
        const got = arrivedOf(one);
        left = roundPieces(left + got);
        if (sending.arrival) arrived = roundPieces(arrived + got);
        returned = roundPieces(returned + sentBackOf(one));
      }
  }
  return {
    waiting,
    number: shipment.number,
    status: shipment.status,
    leavesOn: shipment.leavesOn,
    here,
    left,
    arrived,
    /** Of what left: the customer sent it back. */
    returned,
    /** Pallets that are booked for it, of any product. */
    pallets: booked.length,
    /** A pallet of it is on the truck already. */
    loaded: booked.some(({ row }) => row.loadedAt !== undefined),
  };
}

/** Frees the pallets of a shipment that has not left. */
export const dropShipment = (
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  shipmentId: Id<"stockShipments">,
) =>
  checked(
    recordedChange(ctx, warehouseId, async (inner) => {
      const done = await cancelShipment(inner, { warehouseId, shipmentId });
      return "event" in done && done.event
        ? { ...done, event: { ...done.event, byOrder: true as const } }
        : done;
    }),
  );

/** Pallets whose trucks one read looks at, over all jobs of an order. */
const MAX_LOOKED_AT = 400;

/**
 * Of a job's pieces on one truck: those the customer sent back later. When
 * some of a pallet came back that jobs share, nobody knows of which job.
 */
const sentBackOfJob = (
  one: Dispatch["pallets"][number],
  ofJob: (sent: Pick<typeof one, "pieces" | "jobs">) => number,
) => {
  const back = sentBackOf(one);
  const own = ofJob(one) - (one.short ? ofJob(one.short) : 0);
  if (back >= arrivedOf(one)) return own;
  return holding(one.jobs ?? []).length > 1 ? 0 : Math.min(back, own);
};

/**
 * Pieces of a job that somebody said the customer got, and those that came
 * back after that. Without that word they only left. `cut`: there were more
 * pallets than one read looks at.
 */
export function arrivalReader(ctx: Pick<TenantFunctionContext, "tenantDb">) {
  const trucksOf = palletTrucks(ctx);
  const required = arrivalRequired(ctx);
  let most = MAX_LOOKED_AT;
  return async ({ _id, left }: Pick<Doc<"stockPackJobs">, "_id" | "left">) => {
    if (left <= 0)
      return { arrived: 0, returned: 0, cut: false, waiting: false };
    const { rows, truncated } = await ctx.tenantDb
      .byIndex<PalletLine>("stockPalletLines", "by_orgId_jobId_no", [
        { field: "jobId", value: _id },
      ])
      .upTo(Math.max(1, most));
    const gone = rows.filter((line) => line.left > 0);
    most -= rows.length;
    let waiting = false;
    const pieces = await Promise.all(
      gone.map(async ({ palletId, left: ofLine }) => {
        const [[first], trucks] = await Promise.all([
          jobLinesOf(ctx, palletId),
          trucksOf(palletId),
        ]);
        const of = (sent: {
          pieces: number;
          jobs?: Dispatch["pallets"][number]["jobs"];
        }) =>
          sent.jobs
            ? piecesOf(sent.jobs, _id)
            : first?.jobId === _id
              ? sent.pieces
              : 0;
        let [went, arrived, returned] = [0, 0, 0];
        for (const { sending, one } of trucks
          .filter(({ sending }) => sending.undoneAt === undefined)
          .sort((a, b) => a.sending.sentAt - b.sending.sentAt)) {
          // It came back whole without its job, and left again for others.
          if (went >= ofLine) break;
          const got = of(one) - (one.short ? of(one.short) : 0);
          if (got > 0 && !waiting && (await required(sending))) waiting = true;
          went = roundPieces(went + got);
          if (sending.arrival) arrived += got;
          returned += sentBackOfJob(one, of);
        }
        return { arrived, returned };
      }),
    );
    const inAll = (of: "arrived" | "returned") =>
      Math.min(
        left,
        roundPieces(pieces.reduce((sum, one) => sum + one[of], 0)),
      );
    return {
      arrived: inAll("arrived"),
      returned: inAll("returned"),
      waiting,
      cut: truncated,
    };
  };
}
