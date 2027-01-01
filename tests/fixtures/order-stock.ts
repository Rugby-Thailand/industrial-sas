/**
 * The orders of a customer with the real stock behind them: a building, boxes
 * that are here and free, and the packers, trucks and arrivals of the floor.
 */
import type { Doc, Id, TableNames } from "../../convex/_generated/dataModel";
import * as arrivals from "../../convex/stock/arrivals";
import * as handling from "../../convex/stock/handling";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
import * as settings from "../../convex/stock/settings";
import * as shipments from "../../convex/stock/shipments";
import { dashboardRows } from "./dashboard-world";
import { call, expectAllowed, expectWritten } from "./domain-results";
import { day, ordered, orderWorld, pieces } from "./order-world";
import { usualPallet } from "./pack-jobs";
import { allowed, sales } from "./sales-world";

type ProductId = Id<"finishedGoodsProducts">;
type JobId = Id<"stockPackJobs">;
type PalletId = Id<"finishedGoodsPallets">;
type OrderId = Id<"salesOrders">;
const SIZE = { widthMm: 1_100, depthMm: 1_000, heightMm: 1_000 };

export async function orderStockWorld() {
  const w = await orderWorld();
  const { world } = w;
  const warehouseId = world.warehouses.alphaA;
  const { buildingId, locationId } = await world.t.run(async (ctx) => {
    const { building, zone } = dashboardRows(ctx, world);
    const floor = await building("FG", {
      widthMm: 400_000,
      depthMm: 20_000,
      defaultFloorHeightMm: 6_000,
    });
    return zone(floor, "A01", {
      mode: "SIMPLE",
      widthMm: 300 * SIZE.widthMm,
      load: { ...SIZE, high: 1, columns: 300, rows: 1 },
    });
  });
  let requests = 0;
  const floor = async (fn: unknown, args: object = {}) => {
    const answer = await call(world, fn, {
      warehouseId,
      requestId: `floor-${(requests += 1)}`,
      ...args,
    });
    expectWritten(answer);
    return expectAllowed(answer);
  };
  const rows = <T extends TableNames>(table: T) =>
    world.t.run((ctx) => ctx.db.query(table).collect()) as Promise<Doc<T>[]>;
  const store = (palletIds: readonly PalletId[]) =>
    floor(handling.putAway, {
      buildingId,
      locationId,
      palletIds,
      how: "PLACE",
    });

  /** Orders look at what the stock told them right after it was saved. */
  const told = async () => {
    for (let round = 0; round < 3; round += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      await world.t.finishInProgressScheduledFunctions();
    }
  };
  /** Boxes that stand here for nobody. */
  const inStock = async (productId: ProductId, count: number, each: number) => {
    const before = new Set(
      (await rows("finishedGoodsPallets")).map((p) => p._id),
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
  const pack = async (jobId: JobId, count: number) => {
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
  const leave = (shipmentId: Id<"stockShipments">) =>
    floor(loads.leave, { shipmentId });
  const arrive = async (shipmentId: Id<"stockShipments">) => {
    const sent = (await rows("stockDispatches")).find(
      (one) => one.shipmentId === shipmentId,
    )!;
    await floor(arrivals.confirm, { dispatchId: sent._id, notAll: [] });
  };
  /** A planned shipment leaves with all of its pallets. */
  const sendPlanned = async (shipmentId: Id<"stockShipments">) =>
    floor(shipments.send, {
      shipmentId,
      palletIds: (await rows("stockShipmentPallets")).flatMap((one) =>
        one.shipmentId === shipmentId && one.active ? [one.palletId] : [],
      ),
      rest: "KEEP",
    });

  // Somebody says when a truck arrived.
  await floor(settings.save, {
    expectedVersion: 0,
    set: { flow: { arrive: "must" } },
  });
  const box = await w.product("BPT-SHIP", "Shipping box");
  const tray = await w.product("BPT-TRAY", "Tray insert");
  for (const id of [box, tray]) await usualPallet(world, id);

  type Lines = Parameters<
    typeof w.nok.as.mutation<typeof sales.orders.create>
  >[1]["lines"];
  /** Typed, and every price as the customer wrote it. Not confirmed yet. */
  const typed = async (lines: Lines, customerId = w.customerId) => {
    const order = ordered(
      await w.nok.as.mutation(sales.orders.create, {
        requestId: w.requestId(),
        customerId,
        lines,
      }),
    );
    const { questions } = await w.read(order.orderId);
    for (const { key, step } of questions)
      if (step === "PRICE")
        ordered(await w.answer(order, w.fah.as, key, { choice: "TAKE" }));
    return order.orderId;
  };
  const confirm = async (
    orderId: OrderId,
    more: { pays?: "EACH" | "ORDER"; makeMissing?: boolean } = {},
  ) => {
    const { revision, answers } = await w.read(orderId);
    return await w.nok.as.mutation(sales.ordersConfirm.confirm, {
      ...w.atOrder({ orderId, revision, answers }),
      expectedAnswers: answers,
      way: "LINE",
      ...more,
    });
  };
  const line = (
    productId: ProductId,
    amount: number,
    deliveries: Lines[number]["deliveries"] = [],
    more: Partial<Lines[number]> = {},
  ): Lines[number] => ({
    kind: "PRODUCT",
    productId,
    text: productId === tray ? "Tray insert" : "Shipping box",
    unit: "ใบ",
    quantity: pieces(amount),
    theirSatang: 160,
    deliveries,
    ...more,
  });
  const running = async (...args: Parameters<typeof typed>) => {
    const orderId = await typed(...args);
    const { status } = ordered(await confirm(orderId));
    if (status !== "RUNNING") throw new Error(`Not running: ${status}`);
    return orderId;
  };
  /** SO-0391, Bang Pu Toys: 2,000 boxes on a day, 8,000 trays without one. */
  const bangPu = async (more: Partial<Lines[number]> = {}) =>
    running([
      line(box, 2_000, [{ quantity: pieces(2_000), wantedOn: day(14) }]),
      line(tray, 8_000, [], more),
    ]);

  const follow = async (orderId: OrderId, as = w.nok.as) =>
    allowed(await as.query(sales.ordersFollow.get, { orderId }))!;
  const now = async (orderId: OrderId) => {
    const { revision, answers } = await w.read(orderId);
    return w.atOrder({ orderId, revision, answers });
  };
  type Send = Parameters<
    typeof w.nok.as.mutation<typeof sales.ordersSends.send>
  >[1];
  const send = async (
    orderId: OrderId,
    amount: number,
    more: Partial<Send> = {},
    as = w.nok.as,
  ) =>
    as.mutation(sales.ordersSends.send, {
      ...(await now(orderId)),
      line: 2,
      quantity: pieces(amount),
      on: day(17),
      ...more,
    });
  const jobsOf = async (orderId: OrderId) =>
    (await w.jobs())
      .filter((job) => job.orderId === orderId)
      .map(({ number, ordered: count, deliveryOn, here, left, status }) => ({
        no: Number(number.split("-").at(-1)),
        ordered: count,
        on: deliveryOn ?? null,
        here,
        left,
        status,
      }));

  return {
    ...w,
    ...{ warehouseId, buildingId, box, tray, floor, rows, told, store },
    ...{ inStock, pack, load, leave, arrive, sendPlanned },
    ...{ typed, confirm, line, running, bangPu, follow, now, send, jobsOf },
  };
}
export type OrderStockWorld = Awaited<ReturnType<typeof orderStockWorld>>;
