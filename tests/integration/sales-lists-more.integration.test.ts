/**
 * More waits for a person than the first list shows. The rest is in the other
 * list then, and nothing is in neither.
 */
import { expect, it } from "vitest";

import { orderStockWorld } from "../fixtures/order-stock";
import { allowed, sales, salesWorld } from "../fixtures/sales-world";

const MORE = 55;

it("has the orders past the longest waits in the list with everything", async () => {
  const w = await orderStockWorld();
  await w.typed([w.line(w.box, 100)]);
  await w.world.t.run(async (ctx) => {
    const { _id, _creationTime, ...order } = (await ctx.db
      .query("salesOrders")
      .first())!;
    for (let no = 1; no < MORE; no += 1) {
      const orderId = await ctx.db.insert("salesOrders", {
        ...order,
        number: `SO-9${no}`,
        updatedAt: order.updatedAt + no,
      });
      for (const wait of await ctx.db.query("salesOrderWaits").collect())
        if (wait.orderId === _id)
          await ctx.db.insert("salesOrderWaits", {
            orgId: wait.orgId,
            orderId,
            step: wait.step,
            since: wait.since + no,
          });
    }
  });
  const { as } = w.nok;
  const { orders, more } = allowed(
    await as.query(sales.ordersReads.waiting, {}),
  );
  expect({ shown: orders.length, more }).toEqual({ shown: 50, more: true });

  const all = async (withMine?: true) => {
    const ids: string[] = [];
    let cursor: string | undefined;
    do {
      const page = allowed(
        await as.query(sales.ordersReads.list, {
          group: "OPEN",
          pageSize: 20,
          ...(withMine && { withMine }),
          ...(cursor === undefined ? {} : { cursor }),
        }),
      );
      ids.push(...page.orders.map(({ orderId }) => orderId));
      cursor = page.cursor;
    } while (cursor !== undefined);
    return ids;
  };
  expect(await all()).toEqual([]);
  expect(new Set(await all(true)).size).toBe(MORE);
});

it("has the quotations past the longest waits there too", async () => {
  const w = await salesWorld();
  await w.requested();
  await w.world.t.run(async (ctx) => {
    const { _id, _creationTime, ...quotation } = (await ctx.db
      .query("salesQuotations")
      .first())!;
    for (let no = 1; no < MORE; no += 1)
      await ctx.db.insert("salesQuotations", {
        ...quotation,
        number: `QT-9${no}`,
        waitsSince: quotation.waitsSince + no,
      });
  });
  const { as } = w.beam;
  const [cost] = allowed(await as.query(sales.reads.waiting, {}));
  expect(cost).toMatchObject({ step: "COST", more: true });
  expect(cost!.quotations).toHaveLength(50);
  const first = async (withMine?: true) =>
    allowed(
      await as.query(sales.reads.list, {
        group: "OPEN",
        pageSize: 50,
        ...(withMine && { withMine }),
      }),
    ).quotations.length;
  expect(await first()).toBe(0);
  expect(await first(true)).toBe(50);
});
