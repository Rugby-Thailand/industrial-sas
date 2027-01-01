/**
 * Products that stand in more places than one look opens (300). What was not
 * looked at is never said to be gone, and nothing is made instead of it.
 */
import { expect, it } from "vitest";

import { largeOrders } from "../fixtures/order-large";
import { orderStockWorld } from "../fixtures/order-stock";
import { day, pieces } from "../fixtures/order-world";
import { allowed, sales } from "../fixtures/sales-world";

/** 20 products, each in 20 places with 10 pieces: 400 places together. */
async function many() {
  const w = await orderStockWorld();
  const products = await largeOrders(w).stored(20, 400, 10);
  /** One order for each of them, so many from stock. */
  const typed = (amount: number) =>
    w.typed(
      products.map((id) =>
        w.line(id, 500, [
          {
            quantity: pieces(500),
            wantedOn: day(9),
            fromStock: pieces(amount),
          },
        ]),
      ),
    );
  return { w, products, typed };
}

it(
  "finds boxes of every product, and says that there may be more",
  { timeout: 60_000 },
  async () => {
    const { w, products } = await many();
    const found = allowed(
      await w.nok.as.query(sales.ordersFollow.stock, {
        productIds: products,
        today: day(0),
      }),
    );
    expect(found).toHaveLength(20);
    // 15 places for each.
    for (const one of found)
      expect(one).toMatchObject({ pieces: 150, more: true });

    // Alone it is looked at in all of its places.
    const [alone] = allowed(
      await w.nok.as.query(sales.ordersFollow.stock, {
        productIds: products.slice(0, 1),
        today: day(0),
      }),
    );
    expect(alone).toMatchObject({ pieces: 200, more: false });
  },
);

it("books what it found of every product", { timeout: 60_000 }, async () => {
  const { w, typed } = await many();
  const orderId = await typed(50);
  expect(allowed(await w.confirm(orderId))).toMatchObject({ ok: true });
  const { lines } = await w.follow(orderId);
  expect(lines.map(({ deliveries: [one] }) => one!.here)).toEqual(
    lines.map(() => 50),
  );
});

it(
  "says that it could not look at all of it, and makes nothing instead",
  { timeout: 60_000 },
  async () => {
    const { w, typed } = await many();
    const orderId = await typed(200);
    for (const makeMissing of [false, true])
      expect(allowed(await w.confirm(orderId, { makeMissing }))).toMatchObject({
        ok: false,
        code: "STOCK_NOT_ALL_SEEN",
        field: "lines.0.deliveries.0.fromStock",
        numbers: { wanted: 200, left: 150 },
      });
    expect(await w.jobs()).toHaveLength(0);
  },
);
