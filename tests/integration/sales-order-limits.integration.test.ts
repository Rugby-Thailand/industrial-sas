import { expect, it } from "vitest";

import { ORDER_LIMITS } from "../../convex/model/sales/orders";
import {
  day,
  ordered,
  orderWorld,
  pieces,
  type OrderWorld,
} from "../fixtures/order-world";
import { allowed, sales } from "../fixtures/sales-world";

const create = (
  w: OrderWorld,
  lines: Parameters<
    typeof w.nok.as.mutation<typeof sales.orders.create>
  >[1]["lines"],
) =>
  w.nok.as.mutation(sales.orders.create, {
    requestId: w.requestId(),
    customerId: w.customerId,
    lines,
  });

it("makes a job for each of the most deliveries an order can have, at once", async () => {
  const w = await orderWorld();
  const { lines: most, deliveries } = ORDER_LIMITS;
  const each = Math.floor(deliveries / most);
  const products = [];
  for (let index = 0; index < most; index += 1)
    products.push(await w.product(`SKU-${index}`, `Box ${index}`));
  const order = ordered(
    await create(
      w,
      products.map((productId, index) => ({
        kind: "PRODUCT" as const,
        productId,
        text: `Box ${index}`,
        unit: "ใบ",
        // One more than the deliveries take: a job without a day besides.
        quantity: pieces(each * 1_000 + 1_000),
        theirSatang: 500,
        deliveries: Array.from({ length: each }, (_, at) => ({
          quantity: pieces(1_000),
          wantedOn: day(10 + at),
        })),
      })),
    ),
  );
  const { questions } = await w.read(order.orderId);
  expect(questions).toHaveLength(most);
  for (const { key } of questions)
    ordered(await w.answer(order, w.fah.as, key, { choice: "TAKE" }));
  expect(ordered(await w.confirm(order)).status).toBe("RUNNING");
  const jobs = await w.jobs();
  expect(jobs).toHaveLength(most * (each + 1));
  expect(new Set(jobs.map(({ number }) => number)).size).toBe(jobs.length);
  expect((await w.read(order.orderId)).jobs).toHaveLength(jobs.length);
}, 60_000);

it("refuses more items or deliveries than fit", async () => {
  const w = await orderWorld();
  const line = {
    kind: "TEXT" as const,
    text: "Repair",
    unit: "งาน",
    quantity: pieces(100),
    deliveries: [],
  };
  expect(
    allowed(
      await create(
        w,
        Array.from({ length: ORDER_LIMITS.lines + 1 }, () => line),
      ),
    ),
  ).toMatchObject({ code: "TOO_MANY_LINES" });
  expect(
    allowed(
      await create(w, [
        {
          ...line,
          deliveries: Array.from(
            { length: ORDER_LIMITS.deliveries + 1 },
            () => ({ quantity: pieces(1) }),
          ),
        },
      ]),
    ),
  ).toMatchObject({ code: "TOO_MANY_DELIVERIES" });
});
