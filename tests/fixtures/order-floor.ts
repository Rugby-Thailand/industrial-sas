/**
 * The world of the orders with a real floor: a building with room, three
 * products, and what the packers, the trucks and the arrivals do.
 */
import type { Doc, Id, TableNames } from "../../convex/_generated/dataModel";
import * as arrivals from "../../convex/stock/arrivals";
import * as handling from "../../convex/stock/handling";
import * as jobs from "../../convex/stock/jobs";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
import * as settings from "../../convex/stock/settings";
import * as shipments from "../../convex/stock/shipments";
import { dashboardRows } from "./dashboard-world";
import { call, expectAllowed, expectWritten } from "./domain-results";
import { orderWorld } from "./order-world";
import { usualPallet } from "./pack-jobs";

type ProductId = Id<"finishedGoodsProducts">;
type PalletId = Id<"finishedGoodsPallets">;
type ShipmentId = Id<"stockShipments">;
const SIZE = { widthMm: 1_100, depthMm: 1_000, heightMm: 1_000 };

/** `arrive: "must"`: somebody has to say that a truck arrived. */
export async function orderFloor(arrive: "skip" | "must") {
  const w = await orderWorld();
  const { world } = w;
  const warehouseId = world.warehouses.alphaA;
  const { buildingId, locationId } = await world.t.run(async (ctx) => {
    const { building, zone } = dashboardRows(ctx, world);
    const hall = await building("FG", {
      widthMm: 400_000,
      depthMm: 20_000,
      defaultFloorHeightMm: 6_000,
    });
    return zone(hall, "A01", {
      mode: "SIMPLE",
      widthMm: 300 * SIZE.widthMm,
      load: { ...SIZE, high: 1, columns: 300, rows: 1 },
    });
  });
  let requests = 0;
  /** Only who has a right on orders may take the day of a job away. */
  const planners: unknown[] = [jobs.create, jobs.change];
  const floor = async (fn: unknown, args: object = {}) => {
    const answer = await call(
      world,
      fn,
      {
        warehouseId,
        requestId: `floor-${(requests += 1)}`,
        ...args,
      },
      planners.includes(fn) ? w.office.subject : undefined,
    );
    expectWritten(answer);
    return expectAllowed(answer);
  };
  if (arrive === "must")
    await floor(settings.save, {
      expectedVersion: 0,
      set: { flow: { arrive } },
    });
  const rows = <T extends TableNames>(table: T) =>
    world.t.run((ctx) => ctx.db.query(table).collect()) as Promise<Doc<T>[]>;
  const box = await w.product("BPT-SHIP", "Shipping box");
  const tray = await w.product("BPT-TRAY", "Tray insert");
  const lid = await w.product("BPT-LID", "Lid of the box");
  for (const id of [box, tray, lid]) await usualPallet(world, id);

  /** Orders look at what the stock told them right after it was saved. */
  const told = async () => {
    for (let round = 0; round < 3; round += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      await world.t.finishInProgressScheduledFunctions();
    }
  };
  const store = (palletIds: readonly PalletId[]) =>
    floor(handling.putAway, {
      buildingId,
      locationId,
      palletIds,
      how: "PLACE",
    });
  /** Boxes that stand here for nobody. */
  const inStock = async (productId: ProductId, count: number, each: number) => {
    const before = new Set(
      (await rows("finishedGoodsPallets")).map((one) => one._id),
    );
    await floor(handling.addPallets, {
      buildingId,
      productId,
      pieces: count,
      piecesPerPallet: each,
      size: SIZE,
    });
    const added = (await rows("finishedGoodsPallets")).flatMap(({ _id }) =>
      before.has(_id) ? [] : [_id],
    );
    await store(added);
    return added;
  };
  /** One pallet of a job, packed and in its place. */
  const packJob = async (jobId: Id<"stockPackJobs">, count: number) => {
    const { palletIds } = await floor(packing.full, {
      jobId,
      buildingId,
      pieces: count,
    });
    await store(palletIds as PalletId[]);
    return (palletIds as PalletId[])[0]!;
  };
  const load = async (palletIds: readonly PalletId[]) =>
    (await floor(loads.put, { buildingId, palletIds, anyway: ["OTHER_DAY"] }))
      .documentId as Id<"stockShipments">;
  /** What was booked from stock leaves with all of its pallets. */
  const sendPlanned = async (shipmentId: ShipmentId) =>
    floor(shipments.send, {
      shipmentId,
      palletIds: (await rows("stockShipmentPallets")).flatMap((one) =>
        one.shipmentId === shipmentId && one.active ? [one.palletId] : [],
      ),
      rest: "KEEP",
    });
  const arrived = async (
    shipmentId: ShipmentId,
    notAll: { palletId: PalletId; arrived: number }[] = [],
  ) => {
    const sent = (await rows("stockDispatches")).find(
      (one) => one.shipmentId === shipmentId,
    )!;
    await floor(arrivals.confirm, { dispatchId: sent._id, notAll });
  };

  return {
    ...w,
    ...{ warehouseId, buildingId, box, tray, lid, floor, rows, told, store },
    ...{ inStock, packJob, load, sendPlanned, arrived },
  };
}
