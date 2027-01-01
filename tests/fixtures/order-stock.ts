/**
 * The orders of a customer with the real stock behind them: a building, boxes
 * that are here and free, and the packers, trucks and arrivals of the floor.
 */
import type { Id } from "../../convex/_generated/dataModel";
import * as loads from "../../convex/stock/loads";
import { orderFloor } from "./order-floor";
import { day, ordered, pieces } from "./order-world";
import { allowed, sales } from "./sales-world";

type ProductId = Id<"finishedGoodsProducts">;
type OrderId = Id<"salesOrders">;

export async function orderStockWorld() {
  // Somebody says when a truck arrived.
  const w = await orderFloor("must");
  const { box, tray, floor } = w;
  const leave = (shipmentId: Id<"stockShipments">) =>
    floor(loads.leave, { shipmentId });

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
    ...{ pack: w.packJob, leave, arrive: w.arrived },
    ...{ typed, confirm, line, running, bangPu, follow, now, send, jobsOf },
  };
}
export type OrderStockWorld = Awaited<ReturnType<typeof orderStockWorld>>;
