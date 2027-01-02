/**
 * Running orders with the real floor behind them: people pack boxes for their
 * jobs, trucks leave with them, and somebody says that they arrived.
 */
import type { Id } from "../../convex/_generated/dataModel";
import * as jobFunctions from "../../convex/stock/jobs";
import * as loads from "../../convex/stock/loads";
import * as shipments from "../../convex/stock/shipments";
import { orderFloor } from "./order-floor";
import { day, ordered, pieces } from "./order-world";
import { allowed, sales } from "./sales-world";

type ProductId = Id<"finishedGoodsProducts">;
type PalletId = Id<"finishedGoodsPallets">;
type OrderId = Id<"salesOrders">;

/** `arrive: "must"`: somebody has to say that a truck arrived. */
export async function runningWorld(arrive: "skip" | "must" = "skip") {
  const w = await orderFloor(arrive);
  const { tray, floor, rows, told, load } = w;
  const job = async (number: string) => {
    const found = (await rows("stockPackJobs")).filter(
      (one) => one.number === number,
    );
    if (found.length !== 1) throw new Error(`${found.length} jobs ${number}`);
    return found[0]!;
  };
  const pack = async (number: string, count: number) =>
    w.packJob((await job(number))._id, count);
  /** They leave on a truck. */
  const send = async (...palletIds: PalletId[]) => {
    const shipmentId = await load(palletIds);
    const { historyId } = await floor(loads.leave, { shipmentId });
    await told();
    return { shipmentId, historyId };
  };
  /** What was booked from stock leaves with all of its pallets. */
  const sendPlanned = async (shipmentId: Id<"stockShipments">) => {
    await w.sendPlanned(shipmentId);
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
  const arrived = async (...args: Parameters<typeof w.arrived>) => {
    await w.arrived(...args);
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
    ...{ job, pack, send, arrived, byHand, sendPlanned, tick },
    ...{ line, running, changed, at, asAgreed, start, confirm, work },
    ...{ startAnswered, change, follow, sendSome, rest, close, jobsOf, events },
  };
}
export type RunningWorld = Awaited<ReturnType<typeof runningWorld>>;
