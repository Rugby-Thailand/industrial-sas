/**
 * What the largest orders read. Convex stops a call after 4,096 index ranges
 * and 32,000 documents, so these stay well below it. When one of them fails,
 * look first for what is read again for each pallet, place or job.
 */
import { expect, it } from "vitest";

import * as ordersChange from "../../convex/sales/ordersChange";
import * as ordersClose from "../../convex/sales/ordersClose";
import * as ordersConfirm from "../../convex/sales/ordersConfirm";
import * as ordersFollow from "../../convex/sales/ordersFollow";
import * as ordersSends from "../../convex/sales/ordersSends";
import { largeOrders, type Cost } from "../fixtures/order-large";
import { orderStockWorld } from "../fixtures/order-stock";
import { day, ordered, pieces } from "../fixtures/order-world";
import { allowed, sales } from "../fixtures/sales-world";

type OrderId = Parameters<
  Awaited<ReturnType<typeof orderStockWorld>>["follow"]
>[0];
const ITEMS = 20;
const SENDS = 120;

async function world() {
  const w = await orderStockWorld();
  const large = largeOrders(w);
  type Lines = ReturnType<typeof large.items>;

  /** Does it, and looks at what it read. */
  const within = async (fn: unknown, args: object) => {
    const { value, cost } = await large.cost<{ readonly value: unknown }>(
      fn,
      args,
    );
    const seen: Cost = cost;
    expect(seen.ranges).toBeLessThan(3_500);
    expect(seen.documents).toBeLessThan(25_000);
    expect(seen.megabytes).toBeLessThan(12);
    expect(seen.written).toBeLessThan(12_000);
    return value.value;
  };
  const confirm = async (orderId: OrderId) => {
    const { revision, answers } = await w.read(orderId);
    return within(ordersConfirm.confirm, {
      ...w.atOrder({ orderId, revision, answers }),
      expectedAnswers: answers,
      way: "LINE",
    });
  };
  /** Changes every item, and everybody says yes to it. */
  const change = async (orderId: OrderId, versionNo: number, items: Lines) => {
    const known = new Set(
      (await w.read(orderId)).lines.flatMap(({ deliveries }) =>
        deliveries.map(({ no }) => no),
      ),
    );
    ordered(
      await w.nok.as.mutation(sales.ordersChange.start, {
        ...(await w.now(orderId)),
        lines: items.map(({ theirSatang: _, ...line }, index) => ({
          ...line,
          no: index + 1,
          deliveries: line.deliveries!.map((one, at) => {
            const no = index * 3 + at + 1;
            return known.has(no) ? { ...one, no } : one;
          }),
        })),
      }),
    );
    const read = async (as = w.nok.as) =>
      allowed(await as.query(sales.ordersReads.get, { orderId, versionNo }))!;
    for (const { key, step, state } of (await read()).questions) {
      if (state === "ANSWERED") continue;
      const as = step === "PLAN" ? w.krit.as : w.fah.as;
      const { revision } = (await read(as)).questions.find(
        (one) => one.key === key,
      )!;
      ordered(
        await as.mutation(sales.ordersQuestions.answer, {
          ...w.on({ orderId }),
          key,
          expectedRevision: revision,
          choice: step === "PLAN" ? "TAKE" : "KEEP",
        }),
      );
    }
  };
  /** Closes the rest of these items, and frees what is made. */
  const close = async (orderId: OrderId, only?: (line: number) => boolean) => {
    const rest = allowed(
      await w.nok.as.query(sales.ordersClose.rest, { orderId }),
    )!;
    return within(ordersClose.closeRest, {
      ...(await w.now(orderId)),
      way: "LINE",
      lines: rest
        .filter(({ line }) => !only || only(line))
        .map(({ line, here }) => ({
          line,
          here,
          ...(here > 0 ? { made: "FREE" } : {}),
        })),
    });
  };
  return { w, large, within, confirm, change, close };
}
const done = { ok: true };

it.concurrent(
  "starts 80 jobs beside 400 paper sheets without a number that can be read",
  async () => {
    const { w, large, confirm } = await world();
    const products = await large.stored(ITEMS, 20, 10);
    await large.oldSheets(400);
    const orderId = await w.typed(large.items(products, 0));
    expect(await confirm(orderId)).toMatchObject(done);
    expect(await w.jobs()).toHaveLength(80);
  },
  300_000,
);

it.concurrent(
  "takes 100 pallets from 300 places, is sent 120 times, and is closed",
  async () => {
    const { w, large, within, confirm, close } = await world();
    const products = await large.stored(ITEMS, 300, 10);
    const orderId = await w.typed(large.items(products, 100));
    expect(await confirm(orderId)).toMatchObject(done);
    await large.sendAll(orderId, SENDS - 1);
    expect(
      await within(ordersSends.send, {
        ...(await w.now(orderId)),
        line: 1,
        quantity: pieces(10),
        on: day(17),
      }),
    ).toMatchObject(done);
    const all = await large.cost<{ readonly lines: readonly unknown[] }>(
      ordersFollow.get,
      { orderId },
    );
    expect(all.cost.ranges).toBeLessThan(3_500);
    expect(await close(orderId)).toMatchObject(done);
  },
  300_000,
);

it.concurrent(
  "changes every item with 100 pallets that are booked and 100 more",
  async () => {
    const { w, large, within, confirm, change } = await world();
    const products = await large.stored(ITEMS, 300, 10);
    const orderId = await w.running(large.items(products, 100));
    await large.sendAll(orderId);
    await change(orderId, 2, large.items(products, 200, 9));
    await within(ordersChange.work, { orderId, today: day(0) });
    expect(await confirm(orderId)).toMatchObject(done);

    // All of them again, and 60 more: that is too much for one change.
    await change(orderId, 3, large.items(products, 260, 12));
    const before = await w.jobsOf(orderId);
    expect(await confirm(orderId)).toMatchObject({
      ok: false,
      code: "TOO_MANY_PALLETS",
    });
    expect(await w.jobsOf(orderId)).toEqual(before);
  },
  300_000,
);

it.concurrent(
  "says how many pallets closing can free at once, and closes in parts",
  async () => {
    const { w, large, close } = await world();
    const products = await large.stored(ITEMS, 20, 10);
    const orderId = await w.running(large.items(products, 0));
    await large.packed(orderId, 170);
    await large.sendAll(orderId);
    const refused = (await close(orderId)) as {
      readonly numbers: { readonly left: number };
    };
    expect(refused).toMatchObject({
      ok: false,
      code: "BOXES_NOT_FREE",
      reason: "TOO_MANY_PALLETS",
      numbers: { wanted: 170 },
    });
    expect(refused.numbers.left).toBeGreaterThan(85);
    expect(await close(orderId, (line) => line <= 10)).toMatchObject(done);
    expect(await close(orderId)).toMatchObject(done);
  },
  300_000,
);

it.concurrent.each([
  // A pallet that goes to another job counts for two.
  { each: 50, answer: done },
  { each: 51, answer: { ok: false, code: "TOO_MANY_PALLETS" } },
])(
  "gives a day to $each packed pallets of both items",
  async ({ each, answer }) => {
    const { w, large, confirm, change } = await world();
    const products = await large.stored(2, 2, 10);
    const lines = (count: number) =>
      products.map((productId) =>
        w.line(
          productId,
          5_000,
          count > 0 ? [{ quantity: pieces(count), wantedOn: day(9) }] : [],
        ),
      );
    const orderId = await w.running(lines(0));
    await large.packed(orderId, 220);
    await change(orderId, 2, lines(each * 10));
    expect(await confirm(orderId)).toMatchObject(answer);
  },
  300_000,
);

it.concurrent.each([
  // One item always fits, with as many pallets as a job can have.
  { items: 1, each: 900, answer: done },
  // Each split looks at all of its job: together that is too much.
  { items: 9, each: 460, answer: { ok: false, code: "TOO_MANY_PALLETS" } },
])(
  "gives a day to a part of $items items with $each packed pallets",
  async ({ items, each, answer }) => {
    const { w, large, within, confirm, change } = await world();
    const products = await large.stored(items, items, 10);
    const lines = (count: number) =>
      products.map((productId) =>
        w.line(
          productId,
          10_000,
          count > 0 ? [{ quantity: pieces(count), wantedOn: day(9) }] : [],
        ),
      );
    const orderId = await w.running(lines(0));
    await large.packed(orderId, items * each);
    await change(orderId, 2, lines(1_000));
    await within(ordersChange.work, { orderId, today: day(0) });
    expect(await confirm(orderId)).toMatchObject(answer);
  },
  300_000,
);
