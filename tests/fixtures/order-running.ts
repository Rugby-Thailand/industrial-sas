/**
 * Running orders with the real floor behind them: people pack boxes for their
 * jobs, trucks leave with them, and somebody says that they arrived.
 */
import type { Doc, Id, TableNames } from "../../convex/_generated/dataModel";
import * as arrivals from "../../convex/stock/arrivals";
import * as handling from "../../convex/stock/handling";
import * as jobFunctions from "../../convex/stock/jobs";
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
type PalletId = Id<"finishedGoodsPallets">;
type OrderId = Id<"salesOrders">;
const SIZE = { widthMm: 1_100, depthMm: 1_000, heightMm: 1_000 };

/** `arrive: "must"`: somebody has to say that a truck arrived. */
export async function runningWorld(arrive: "off" | "must" = "off") {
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
  const floor = async (fn: unknown, args: object = {}) => {
    const answer = await call(world, fn, {
      warehouseId,
      requestId: `floor-${(requests += 1)}`,
      ...args,
    });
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
  const job = async (number: string) => {
    const found = (await rows("stockPackJobs")).filter(
      (one) => one.number === number,
    );
    if (found.length !== 1) throw new Error(`${found.length} jobs ${number}`);
    return found[0]!;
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
  const pack = async (number: string, count: number) => {
    const { palletIds } = await floor(packing.full, {
      jobId: (await job(number))._id,
      buildingId,
      pieces: count,
    });
    await store(palletIds as PalletId[]);
    return (palletIds as PalletId[])[0]!;
  };
  const load = async (palletIds: readonly PalletId[]) =>
    (await floor(loads.put, { buildingId, palletIds, anyway: ["OTHER_DAY"] }))
      .documentId as Id<"stockShipments">;
  /** They leave on a truck. */
  const send = async (...palletIds: PalletId[]) => {
    const shipmentId = await load(palletIds);
    const { historyId } = await floor(loads.leave, { shipmentId });
    await told();
    return { shipmentId, historyId };
  };
  /** What was booked from stock leaves with all of its pallets. */
  const sendPlanned = async (shipmentId: Id<"stockShipments">) => {
    await floor(shipments.send, {
      shipmentId,
      palletIds: (await rows("stockShipmentPallets")).flatMap((one) =>
        one.shipmentId === shipmentId && one.active ? [one.palletId] : [],
      ),
      rest: "KEEP",
    });
    await told();
  };
  /** Somebody puts its pallets on the truck, which stands there still. */
  const tick = async (shipmentId: Id<"stockShipments">) => {
    for (const one of await rows("stockShipmentPallets"))
      if (one.shipmentId === shipmentId && one.active)
        await floor(shipments.tick, {
          shipmentId,
          palletId: one.palletId,
          on: true,
        });
  };
  const arrived = async (
    shipmentId: Id<"stockShipments">,
    notAll: { palletId: PalletId; arrived: number }[] = [],
  ) => {
    const sent = (await rows("stockDispatches")).find(
      (one) => one.shipmentId === shipmentId,
    )!;
    await floor(arrivals.confirm, { dispatchId: sent._id, notAll });
    await told();
  };
  /** Somebody of the office changes a job on the Jobs page. */
  const byHand = async (
    number: string,
    change: {
      ordered?: number;
      deliveryOn?: string | null;
      productId?: ProductId;
    },
  ) => {
    const { _id: jobId, updatedAt: rev } = await job(number);
    await floor(jobFunctions.change, { jobId, rev, ...change });
  };

  type Lines = Parameters<
    typeof w.nok.as.mutation<typeof sales.orders.create>
  >[1]["lines"];
  type Line = Lines[number];
  const line = (
    productId: ProductId,
    amount: number,
    /** Pieces by day. */
    days: Readonly<Record<string, number>> = {},
    more: Partial<Line> = {},
  ): Line => ({
    kind: "PRODUCT",
    productId,
    text: productId === tray ? "Tray insert" : "Shipping box",
    unit: "ใบ",
    quantity: pieces(amount),
    deliveries: Object.entries(days).map(([wantedOn, count]) => ({
      quantity: pieces(count),
      wantedOn,
    })),
    ...more,
  });
  /** An order at 5.00 for one, confirmed and running. */
  const running = async (lines: Lines, customerId = w.customerId) => {
    const order = ordered(
      await w.nok.as.mutation(sales.orders.create, {
        requestId: w.requestId(),
        customerId,
        poNumber: "PO-1",
        lines: lines.map((one) => ({ theirSatang: 500, ...one })),
      }),
    );
    for (const { key, step } of (await w.read(order.orderId)).questions)
      if (step === "PRICE")
        ordered(await w.answer(order, w.fah.as, key, { choice: "TAKE" }));
    const { status } = ordered(await w.confirm(order));
    if (status !== "RUNNING") throw new Error(`Not running: ${status}`);
    return order.orderId;
  };

  /** The change of an order as somebody reads it; else the order itself. */
  const changed = async (orderId: OrderId, as = w.nok.as) => {
    const { change } = await w.read(orderId, as);
    return allowed(
      await as.query(sales.ordersReads.get, {
        orderId,
        ...(change ? { versionNo: change.versionNo } : {}),
      }),
    )!;
  };
  const at = async (orderId: OrderId) => w.atOrder(await w.read(orderId));
  /** All that is on the order, as the page sends it back. */
  const asAgreed = async (orderId: OrderId): Promise<Line[]> =>
    (await w.read(orderId)).lines.map(
      ({
        no,
        kind,
        productId,
        text,
        unit,
        quantity,
        deliveries,
        whenNeeded,
      }) => ({
        no,
        kind,
        ...(productId ? { productId } : {}),
        text,
        unit,
        quantity,
        ...(whenNeeded ? { whenNeeded } : {}),
        deliveries: deliveries.map((one) => ({
          no: one.no,
          quantity: one.quantity,
          ...(one.siteId ? { siteId: one.siteId } : {}),
          ...(one.fromStock ? { fromStock: one.fromStock } : {}),
          ...(one.on ? { wantedOn: one.on } : {}),
          ...(one.place ? { place: one.place } : {}),
        })),
      }),
    );
  const start = async (orderId: OrderId, lines: Lines, more: object = {}) =>
    allowed(
      await w.nok.as.mutation(sales.ordersChange.start, {
        ...(await at(orderId)),
        poNumber: "PO-1",
        lines,
        ...more,
      }),
    );
  const confirm = async (
    orderId: OrderId,
    jobsSeen?: { jobId: Id<"stockPackJobs">; rev: number }[],
    more: Partial<
      Parameters<
        typeof w.nok.as.mutation<typeof sales.ordersConfirm.confirm>
      >[1]
    > = {},
  ) =>
    allowed(
      await w.nok.as.mutation(sales.ordersConfirm.confirm, {
        ...(await at(orderId)),
        expectedAnswers: (await w.read(orderId)).answers,
        way: "LINE",
        ...(jobsSeen ? { jobsSeen } : {}),
        ...more,
      }),
    );
  /** Starts a change, and answers its questions as the customer wants it. */
  const startAnswered = async (orderId: OrderId, lines: Lines) => {
    const started = await start(orderId, lines);
    if (!started.ok) return started;
    for (const { key, step, state } of (await changed(orderId)).questions)
      if (state !== "ANSWERED") {
        const as = step === "PLAN" ? w.krit.as : w.fah.as;
        const { revision, price } = (await changed(orderId, as)).questions.find(
          (one) => one.key === key,
        )!;
        ordered(
          await as.mutation(sales.ordersQuestions.answer, {
            ...w.on({ orderId }),
            key,
            expectedRevision: revision,
            choice: step === "PLAN" || price?.theirSatang ? "TAKE" : "KEEP",
          }),
        );
      }
    return started;
  };
  const change = async (
    orderId: OrderId,
    lines: Lines,
    more: Parameters<typeof confirm>[2] = {},
  ) => {
    const started = await startAnswered(orderId, lines);
    return started.ok ? await confirm(orderId, undefined, more) : started;
  };
  const follow = async (orderId: OrderId, as = w.nok.as) =>
    allowed(await as.query(sales.ordersFollow.get, { orderId }))!;
  /** Some of what waits without a day goes on one. */
  const sendSome = async (
    orderId: OrderId,
    count: number,
    on: string,
    more: { line?: number; fromStock?: boolean } = {},
  ) =>
    ordered(
      await w.nok.as.mutation(sales.ordersSends.send, {
        ...(await at(orderId)),
        line: 1,
        quantity: pieces(count),
        on,
        ...more,
      }),
    );
  const work = async (
    orderId: OrderId,
    as = w.nok.as,
    more: { makeMissing?: boolean } = {},
  ) =>
    allowed(
      await as.query(sales.ordersChange.work, {
        orderId,
        today: day(0),
        ...more,
      }),
    );
  const rest = async (orderId: OrderId, as = w.nok.as) =>
    allowed(await as.query(sales.ordersClose.rest, { orderId }));
  type Close = Parameters<
    typeof w.nok.as.mutation<typeof sales.ordersClose.closeRest>
  >[1];
  const close = async (orderId: OrderId, lines: Close["lines"]) =>
    allowed(
      await w.nok.as.mutation(sales.ordersClose.closeRest, {
        ...(await at(orderId)),
        way: "LINE",
        lines,
      }),
    );
  /** The jobs of an order by their number, as the floor sees them. */
  const jobsOf = async (orderId: OrderId) =>
    Object.fromEntries(
      (await rows("stockPackJobs"))
        .filter((one) => one.orderId === orderId)
        .map(({ number, ordered: count, deliveryOn, closedBecause }) => [
          number,
          [
            count,
            deliveryOn ?? null,
            ...(closedBecause ? [closedBecause] : []),
          ],
        ]),
    );
  const events = async (orderId: OrderId, as = w.nok.as) =>
    allowed(await as.query(sales.ordersReads.history, { orderId })).events;

  return {
    ...w,
    ...{ warehouseId, buildingId, box, tray, lid, floor, rows, told },
    ...{ job, pack, load, send, arrived, byHand, inStock, sendPlanned, tick },
    ...{ line, running, changed, at, asAgreed, start, confirm, work },
    ...{ startAnswered, change, follow, sendSome, rest, close, jobsOf, events },
  };
}
export type RunningWorld = Awaited<ReturnType<typeof runningWorld>>;
