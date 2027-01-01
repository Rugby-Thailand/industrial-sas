import { expect, it } from "vitest";
import * as shipments from "../../convex/stock/shipments";

import { runningWorld } from "../fixtures/order-running";
import { day, ordered, pieces } from "../fixtures/order-world";
import { allowed, sales } from "../fixtures/sales-world";

it("does not keep boxes on a job changed to trays, even after seeing the edit", async () => {
  const w = await runningWorld();
  const orderId = await w.running([w.line(w.box, 1_000)]);
  await w.byHand("SO-0001-1", { productId: w.tray });
  await w.told();
  const job = await w.job("SO-0001-1");
  await w.inStock(w.box, 500, 500);
  const [line] = await w.asAgreed(orderId);
  const deliveries = [{ quantity: pieces(500), fromStock: pieces(500) }];
  expect(
    await w.startAnswered(orderId, [{ ...line!, deliveries }]),
  ).toMatchObject({ ok: true });
  const seen = [{ jobId: job._id, rev: job.updatedAt }];
  const refusal = { code: "JOB_PRODUCT_DIFFERS", field: "lines.0" };
  expect(await w.confirm(orderId, seen)).toMatchObject({
    ok: false,
    ...refusal,
  });
  expect(await w.work(orderId)).toMatchObject({ refused: refusal });
  expect((await w.job(job.number)).here).toBe(0);
  const second = await w.running([w.line(w.box, 500, {}, { deliveries })]);
  expect((await w.follow(second)).lines[0]!.waits?.here).toBe(500);
});

it("asks the Planner again when 900 replace the 100 approved for day 10", async () => {
  const w = await runningWorld();
  const orderId = await w.running([
    w.line(w.box, 1000, { [day(25)]: 100, [day(30)]: 900 }),
  ]);
  const [line] = await w.asAgreed(orderId);
  const changed = (early: number) => [
    {
      ...line!,
      deliveries: line!.deliveries!.map((delivery, index) => ({
        ...delivery,
        wantedOn: index === 0 ? day(10) : day(30),
        quantity: pieces(index === 0 ? early : 1000 - early),
      })),
    },
  ];
  await w.startAnswered(orderId, changed(100));
  expect((await w.changed(orderId)).questions).toMatchObject([
    { kind: "DAY", state: "ANSWERED" },
  ]);
  ordered(
    await w.nok.as.mutation(sales.orders.save, {
      ...(await w.at(orderId)),
      lines: changed(900),
    }),
  );
  expect(await w.confirm(orderId)).toMatchObject({ code: "QUESTIONS_OPEN" });
  expect((await w.changed(orderId)).questions).toMatchObject([
    { kind: "DAY", state: "NEW" },
  ]);
  expect(await w.jobsOf(orderId)).toEqual({
    "SO-0001-1": [100, day(25)],
    "SO-0001-2": [900, day(30)],
  });
});

it.each(["loaded", "booked"])(
  "leaves a %s pallet and its job intact for a partial or whole send",
  async (state) => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 1000)]);
    await w.byHand("SO-0001-1", { deliveryOn: day(10) });
    const palletId = await w.pack("SO-0001-1", 1000);
    if (state === "loaded") await w.load([palletId]);
    else
      await w.floor(shipments.save, {
        buildingId: w.buildingId,
        lines: [],
        byHand: [palletId],
        leavesOn: day(10),
        to: { kind: "CUSTOMER", name: "", customerId: w.customerId },
      });
    for (const count of [500, 1000]) {
      expect(
        allowed(
          await w.nok.as.mutation(sales.ordersSends.send, {
            ...(await w.at(orderId)),
            line: 1,
            quantity: pieces(count),
            on: day(15),
          }),
        ),
      ).toMatchObject({ code: "ON_A_TRUCK" });
    }
    expect(await w.jobsOf(orderId)).toEqual({ "SO-0001-1": [1000, day(10)] });
  },
);

const half = { units: 5, scale: 1 };
async function pieceWorld() {
  const w = await runningWorld();
  await w.world.t.run((ctx) =>
    ctx.db.patch("finishedGoodsProducts", w.box, { unit: "PCS" }),
  );
  return w;
}

it("checks pieces on each order and delivery field against the product unit", async () => {
  const w = await pieceWorld();
  await w.inStock(w.box, 500, 500);
  const create = async (
    quantity: typeof half,
    delivery: typeof half,
    fromStock: typeof half,
  ) =>
    allowed(
      await w.nok.as.mutation(sales.orders.create, {
        requestId: w.requestId(),
        customerId: w.customerId,
        lines: [
          w.line(
            w.box,
            1,
            {},
            {
              quantity,
              deliveries: [
                { quantity: delivery, fromStock, wantedOn: day(10) },
              ],
            },
          ),
        ],
      }),
    );
  expect(await create(half, half, half)).toMatchObject({
    code: "FIELD_INVALID",
    field: "lines.0.quantity",
  });
  expect(await create(pieces(1), half, half)).toMatchObject({
    code: "FIELD_INVALID",
    field: "lines.0.deliveries.0.quantity",
  });
  expect(await create(pieces(1), pieces(1), half)).toMatchObject({
    code: "FIELD_INVALID",
    field: "lines.0.deliveries.0.fromStock",
  });
  const orderId = await w.running([w.line(w.box, 1000)]);
  const [line] = await w.asAgreed(orderId);
  expect(await w.start(orderId, [{ ...line!, quantity: half }])).toMatchObject({
    code: "FIELD_INVALID",
    field: "lines.0.quantity",
  });
  for (const fromStock of [true, false]) {
    expect(
      allowed(
        await w.nok.as.mutation(sales.ordersSends.send, {
          ...(await w.at(orderId)),
          line: 1,
          quantity: half,
          on: day(15),
          fromStock,
        }),
      ),
    ).toMatchObject({ code: "FIELD_INVALID", field: "quantity" });
  }
});

it("cannot keep half a piece when closing a job changed by hand", async () => {
  const w = await pieceWorld();
  const orderId = await w.running([w.line(w.box, 1000)]);
  await w.byHand("SO-0001-1", { productId: w.tray });
  await w.pack("SO-0001-1", 0.5);
  expect(
    await w.close(orderId, [{ line: 1, here: 0.5, made: "KEEP" }]),
  ).toMatchObject({ code: "FIELD_INVALID", field: "lines.0.quantity" });
});

it("keeps decimals for measured goods, text and a product still to be chosen", async () => {
  const w = await pieceWorld();
  await w.world.t.run((ctx) =>
    ctx.db.patch("finishedGoodsProducts", w.tray, { unit: "KG" }),
  );
  const line = { text: "Weight", unit: "PCS", quantity: half, deliveries: [] };
  ordered(
    await w.nok.as.mutation(sales.orders.create, {
      requestId: w.requestId(),
      customerId: w.customerId,
      lines: [
        { ...line, kind: "TEXT" },
        { ...line, kind: "PRODUCT" },
        { ...line, kind: "PRODUCT", productId: w.tray },
      ],
    }),
  );
  const orderId = await w.running([w.line(w.tray, 1)]);
  await w.pack("SO-0002-1", 0.5);
  expect(
    await w.close(orderId, [{ line: 1, here: 0.5, made: "KEEP" }]),
  ).toMatchObject({ ok: true });
});
