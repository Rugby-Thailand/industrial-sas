/**
 * What the first audit of numbers, races and data found in the orders of
 * customers, each as it happened.
 */
import { describe, expect, it } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import { numberKey } from "../../convex/model/stock/packJobs";
import { confirm } from "../../convex/sales/ordersConfirm";
import * as handling from "../../convex/stock/handling";
import { countedReads } from "../fixtures/counted-reads";
import { dashboardRows, jobScan } from "../fixtures/dashboard-world";
import { day, ordered, orderWorld, pieces } from "../fixtures/order-world";
import { orderStockWorld, type OrderStockWorld } from "../fixtures/order-stock";
import { insertPackJob, usualPallet } from "../fixtures/pack-jobs";
import {
  allowed,
  BOX,
  BOX_COST,
  REQUEST,
  sales,
  salesWorld,
  saved,
} from "../fixtures/sales-world";

type OrderId = Id<"salesOrders">;
type World = Omit<Awaited<ReturnType<typeof orderWorld>>, "confirm">;
const AMOUNT_OFF = { kind: "AMOUNT", value: 5_000_000 } as const;

/** Both worlds have a `confirm`, each with its own arguments. */
async function confirmed(w: World, { orderId }: { orderId: OrderId }) {
  const { revision, answers } = await w.read(orderId);
  return w.nok.as.mutation(sales.ordersConfirm.confirm, {
    ...w.atOrder({ orderId, revision, answers }),
    expectedAnswers: answers,
    way: "LINE",
  });
}
/** 10,000 boxes at 10.00 with 50,000 baht off: 5.00 each, as accepted. */
async function discounted(
  w: World,
  discount: Doc<"salesQuotationLines">["discount"] = AMOUNT_OFF,
) {
  const product = await w.product("BPT-BIG", "Big box");
  await usualPallet(w.world, product);
  const quotation = await w.quoted([
    {
      productId: product,
      text: "Big box",
      amount: 10_000,
      eachSatang: 1_000,
      costE4: 20_000,
    },
  ]);
  // The discount of a line, as the Price setter gives it.
  await w.world.t.run(async (ctx) => {
    for (const line of await ctx.db.query("salesQuotationLines").collect())
      if (line.productId === product)
        await ctx.db.patch(line._id, { discount });
  });
  const accepted = saved(
    await w.office.as.mutation(sales.sending.answer, {
      ...w.at(quotation),
      versionNo: 1,
      kind: "YES",
      name: "Khun Malee",
    }),
  );
  const first = await w.fromQuotation(accepted);
  expect((await w.read(first.orderId)).questions).toEqual([]);
  ordered(await confirmed(w, first));
  const again = async (amount: number, more: object = {}) =>
    ordered(
      await w.nok.as.mutation(sales.orders.create, {
        requestId: w.requestId(),
        customerId: w.customerId,
        lines: [
          {
            kind: "PRODUCT",
            productId: product,
            text: "Big box",
            unit: "ใบ",
            quantity: pieces(amount),
            deliveries: [],
            ...more,
          },
        ],
      }),
    );
  /** What its first item costs them, and what is asked about it. */
  const price = async (order: { orderId: OrderId }) => {
    const { offer, questions } = await w.read(order.orderId);
    return {
      pays: offer!.lines[0]!.paysSatang,
      net: offer!.money.netSatang,
      asked: questions.map(({ kind }) => kind),
    };
  };
  return { product, first, again, price };
}

describe("1. A discount that was given for one number", () => {
  it("is asked again for another number, and stays for the same one", async () => {
    const w = await orderWorld();
    const { again, price } = await discounted(w);
    const few = await again(10);
    expect((await price(few)).asked).toEqual(["PRICE_NEEDED"]);
    const same = await again(10_000);
    expect(await price(same)).toEqual({
      pays: 500,
      net: 5_000_000,
      asked: [],
    });
    // Also when the last order was typed, and only repeated the price.
    ordered(await confirmed(w, same));
    expect((await price(await again(10))).asked).toEqual(["PRICE_NEEDED"]);
  });

  it("goes on for another number when it is a percentage", async () => {
    const w = await orderWorld();
    const { again, price } = await discounted(w, {
      kind: "PERCENT",
      value: 1_000,
    });
    expect(await price(await again(6_000))).toEqual({
      pays: 900,
      net: 5_400_000,
      asked: [],
    });
  });

  it("is not taken for the fewer pieces that are left when the rest is closed", async () => {
    const w = await orderStockWorld();
    const { first, again, price } = await discounted(w);
    const [job] = await w.jobs();
    await w.pack(job!._id, 1_000);
    await w.told();
    const { revision, answers } = await w.read(first.orderId);
    const closed = allowed(
      await w.nok.as.mutation(sales.ordersClose.closeRest, {
        ...w.atOrder({ orderId: first.orderId, revision, answers }),
        way: "LINE",
        lines: [{ line: 1, here: 1_000, made: "KEEP" }],
      }),
    );
    expect(closed).toMatchObject({ ok: true });
    // 1,000 × 10.00 is less than what goes off, so they would be for nothing.
    expect((await price(await again(1_000))).asked).toEqual(["PRICE_NEEDED"]);
  });
});

/** Bang Pu Toys with `here` trays packed of the 8,000 that wait. */
async function packedTrays(pallets: number) {
  const w = await orderStockWorld();
  const orderId = await w.bangPu();
  const job = (await w.jobs()).find(
    ({ orderId: of, productId }) => of === orderId && productId === w.tray,
  )!;
  for (let i = 0; i < pallets; i += 1) await w.pack(job._id, 1_000);
  await w.told();
  return { w, orderId, job };
}
const trays = async (w: OrderStockWorld, orderId: OrderId) =>
  (await w.follow(orderId)).lines[1]!;

describe("2. Some is sent while the Planner looks at another", () => {
  it("leaves the packed boxes of the other alone", async () => {
    const { w, orderId } = await packedTrays(3);
    // 5,000 with 3,000 packed: the Planner is asked, and those go with it.
    ordered(await w.send(orderId, 5_000));
    ordered(await w.send(orderId, 2_000, { on: day(16) }));
    const { deliveries } = await trays(w, orderId);
    expect(
      deliveries.map(({ state, pieces: count }) => [count, state]),
    ).toEqual([
      [2_000, "ASKED"],
      [5_000, "ASKED"],
    ]);
    expect(
      (await w.jobsOf(orderId)).filter(({ on }) => on === day(16)),
    ).toEqual([]);
  });

  it("goes at once when enough is packed for both", async () => {
    const { w, orderId } = await packedTrays(5);
    ordered(await w.send(orderId, 6_000));
    // All five are for the one that is asked. Three more make it eight.
    const job = (await w.jobs()).find(({ here }) => here === 5_000)!;
    for (let i = 0; i < 3; i += 1) await w.pack(job._id, 1_000);
    await w.told();
    ordered(await w.send(orderId, 2_000, { on: day(16) }));
    expect(
      (await trays(w, orderId)).deliveries.map(({ state }) => state),
    ).toEqual(["HERE", "ASKED"]);
  });
});

/** A second building, with a place of its own. */
async function otherBuilding(w: OrderStockWorld) {
  const SIZE = { widthMm: 1_100, depthMm: 1_000, heightMm: 1_000 };
  const { buildingId, locationId } = await w.world.t.run(async (ctx) => {
    const { building, zone } = dashboardRows(ctx, w.world);
    const hall = await building("FG2", {
      widthMm: 200_000,
      depthMm: 20_000,
      defaultFloorHeightMm: 6_000,
    });
    return zone(hall, "B01", {
      mode: "SIMPLE",
      widthMm: 100 * SIZE.widthMm,
      load: { ...SIZE, high: 1, columns: 100, rows: 1 },
    });
  });
  return async (
    productId: Id<"finishedGoodsProducts">,
    count: number,
    each: number,
  ) => {
    const before = new Set(
      (await w.rows("finishedGoodsPallets")).map((one) => one._id),
    );
    await w.floor(handling.addPallets, {
      buildingId,
      productId,
      pieces: count,
      piecesPerPallet: each,
      size: SIZE,
    });
    const palletIds = (await w.rows("finishedGoodsPallets")).flatMap(
      ({ _id }) => (before.has(_id) ? [] : [_id]),
    );
    await w.floor(handling.putAway, {
      buildingId,
      locationId,
      palletIds,
      how: "PLACE",
    });
    return palletIds;
  };
}

describe("4. Keeping boxes from stock", () => {
  const keeping = (w: OrderStockWorld, amount: number) =>
    w.typed([
      w.line(w.tray, amount, [
        { quantity: pieces(amount), fromStock: pieces(amount) },
      ]),
    ]);

  it("goes to the building that has enough whole pallets", async () => {
    const w = await orderStockWorld();
    const inOther = await otherBuilding(w);
    // The first has the most, but on pallets larger than what is wanted.
    await w.inStock(w.tray, 9_000, 3_000);
    const fits = await inOther(w.tray, 2_000, 1_000);
    const orderId = await keeping(w, 2_000);
    ordered(await w.confirm(orderId));
    const [job] = (await w.jobs()).filter((one) => one.orderId === orderId);
    expect(job).toMatchObject({ here: 2_000 });
    expect(
      (await w.rows("stockPalletLines"))
        .filter(({ jobId }) => jobId === job!._id)
        .map(({ palletId }) => palletId)
        .sort(),
    ).toEqual([...fits].sort());
  });

  it("takes from both when none has enough", async () => {
    const w = await orderStockWorld();
    const inOther = await otherBuilding(w);
    await w.inStock(w.tray, 1_000, 1_000);
    await w.inStock(w.tray, 9_000, 3_000);
    await inOther(w.tray, 1_000, 1_000);
    const orderId = await keeping(w, 2_000);
    ordered(await w.confirm(orderId));
    expect(
      (await w.jobs()).filter((one) => one.orderId === orderId),
    ).toMatchObject([{ here: 2_000, palletsHere: 2 }]);
  });
});

/** Old paper sheets whose numbers nobody can look up yet. */
const oldSheets = (w: OrderStockWorld, count: number, from = 0) =>
  w.world.t.run(async (ctx) => {
    for (let i = from; i < from + count; i += 1)
      await ctx.db.insert("finishedGoodsJobScans", {
        orgId: w.world.orgA,
        ...jobScan(w.world, `OLD-${i}`, 1),
      } as never);
  });

describe("5 and 6. The numbers of its jobs", () => {
  const two = (w: OrderStockWorld) =>
    w.typed([
      w.line(w.box, 2_000, [{ quantity: pieces(2_000), wantedOn: day(14) }]),
      w.line(w.tray, 3_000),
    ]);
  const numberOf = async (w: OrderStockWorld, orderId: OrderId) =>
    (await w.read(orderId)).number;
  const numbers = async (w: OrderStockWorld, orderId: OrderId) =>
    (await w.jobs())
      .filter((job) => job.orderId === orderId)
      .map(({ number }) => number);

  it("go past a job somebody made with the number of the order", async () => {
    const w = await orderStockWorld();
    const orderId = await two(w);
    const number = await numberOf(w, orderId);
    await insertPackJob(w.world, `${number}-1`, { customerId: w.customerId });
    await insertPackJob(w.world, `${number}-3`, { customerId: w.customerId });
    ordered(await w.confirm(orderId));
    expect(await numbers(w, orderId)).toEqual([`${number}-2`, `${number}-4`]);
    // And the next one is after the last, not one that was passed.
    ordered(await w.send(orderId, 1_000));
    ordered(
      await w.answer({ orderId }, w.krit.as, "send:1", { choice: "TAKE" }),
    );
    expect((await numbers(w, orderId)).at(-1)).toBe(`${number}-5`);
  });

  it("go past paper sheets with that number", async () => {
    const w = await orderStockWorld();
    const orderId = await two(w);
    const number = await numberOf(w, orderId);
    await oldSheets(w, 1);
    await w.world.t.run(async (ctx) => {
      const [sheet] = await ctx.db.query("finishedGoodsJobScans").collect();
      await ctx.db.patch(sheet!._id, {
        factoryOrder: `${number}-1`,
        numberKey: numberKey(`${number}-1`),
      });
    });
    ordered(await w.confirm(orderId));
    expect(await numbers(w, orderId)).toEqual([`${number}-2`, `${number}-3`]);
  });

  it("read the old sheets once, however many numbers are passed", async () => {
    const w = await orderStockWorld();
    const orderId = await two(w);
    const number = await numberOf(w, orderId);
    await oldSheets(w, 40);
    await w.world.t.run(async (ctx) => {
      for (const no of [1, 2, 4])
        await ctx.db.insert("finishedGoodsJobScans", {
          orgId: w.world.orgA,
          ...jobScan(w.world, `${number}-${no}`, 1),
          numberKey: numberKey(`${number}-${no}`),
        } as never);
      // The one whose reads are counted confirms it.
      const has = (await ctx.db.query("membershipRoles").collect()).filter(
        ({ membershipId }) => membershipId === w.nok.membershipId,
      );
      const own = (await ctx.db.query("memberships").collect()).find(
        ({ userId, orgId }) =>
          userId === w.world.userA && orgId === w.world.orgA,
      )!;
      for (const { _id, _creationTime, ...role } of has)
        await ctx.db.insert("membershipRoles", {
          ...role,
          membershipId: own._id,
        });
    });
    const { revision, answers } = await w.read(orderId);
    const { value, reads } = await countedReads(w.world, confirm, {
      ...w.atOrder({ orderId, revision, answers }),
      expectedAnswers: answers,
      way: "LINE",
    });
    expect(value).toMatchObject({ ok: true, value: { ok: true } });
    expect(await numbers(w, orderId)).toEqual([`${number}-3`, `${number}-5`]);
    // Once to plan, and once more for each of the two jobs when it is made.
    expect(reads.get("finishedGoodsJobScans")).toBe(3 * 40 + 3);
  });

  it("say at once that too many old sheets have no number yet", async () => {
    const w = await orderStockWorld();
    const orderId = await two(w);
    for (let part = 0; part < 5; part += 1)
      await oldSheets(w, part < 4 ? 500 : 1, part * 500);
    expect(allowed(await w.confirm(orderId))).toMatchObject({
      ok: false,
      code: "JOB_NOT_POSSIBLE",
      reason: "JOB_SHEETS_NOT_READY",
    });
  });
});

describe("7. Checks that were missing", () => {
  it("makes no order for a customer that is archived", async () => {
    const w = await orderWorld();
    const quotation = await w.accepted([
      { text: "Box", amount: 100, eachSatang: 500, costE4: 20_000 },
    ]);
    await w.world.t.run((ctx) =>
      ctx.db.patch(w.customerId, { status: "ARCHIVED" }),
    );
    expect(
      allowed(
        await w.nok.as.mutation(sales.orders.fromQuotation, w.at(quotation)),
      ),
    ).toMatchObject({ ok: false, code: "CUSTOMER_ARCHIVED" });
  });

  it("takes nothing back in a warehouse that is not theirs", async () => {
    const w = await orderStockWorld();
    const som = await w.member("Som", "SALES_CONTACT");
    const orderId = await w.bangPu();
    await w.inStock(w.tray, 2_000, 1_000);
    ordered(await w.send(orderId, 2_000, { fromStock: true }));
    await w.world.t.run((ctx) =>
      ctx.db.patch(som.membershipId, { scopeMode: "WAREHOUSE_SCOPED" }),
    );
    const back = async (as: typeof som.as) =>
      as.mutation(sales.ordersSends.takeBack, {
        ...(await w.now(orderId)),
        send: 1,
      });
    expect(allowed(await back(som.as))).toMatchObject({
      ok: false,
      code: "WAREHOUSE_NOT_YOURS",
      field: "send",
    });
    ordered(await back(w.nok.as));
  });
});

describe("The small ones", () => {
  it("9. lets the Price setter give an item for nothing", async () => {
    const w = await orderWorld();
    const written = await w.rayong();
    ordered(
      await w.answer(written, w.fah.as, "price:1", {
        choice: "OTHER",
        eachSatang: 0,
      }),
    );
    expect((await w.read(written.orderId)).offer!.lines[0]).toMatchObject({
      paysSatang: 0,
    });
    expect(
      allowed(
        await w.answer(written, w.fah.as, "price:1", {
          choice: "OTHER",
          eachSatang: -1,
        }),
      ),
    ).toMatchObject({ code: "FIELD_INVALID", field: "eachSatang" });
  });

  it("10. counts what left before 50 trucks that were undone", async () => {
    const w = await orderStockWorld();
    await w.inStock(w.box, 2_000, 1_000);
    const orderId = await w.running([
      w.line(w.box, 2_000, [
        {
          quantity: pieces(2_000),
          wantedOn: day(0),
          fromStock: pieces(2_000),
        },
      ]),
    ]);
    const [shipment] = await w.rows("stockShipments");
    await w.sendPlanned(shipment!._id);
    await w.world.t.run(async (ctx) => {
      const [sent] = await ctx.db.query("stockDispatches").collect();
      const { _id, _creationTime, ...row } = sent!;
      for (let i = 0; i < 50; i += 1)
        await ctx.db.insert("stockDispatches", {
          ...row,
          undoneAt: 1,
        });
    });
    expect((await w.follow(orderId)).lines[0]!.deliveries[0]).toMatchObject({
      state: "LEFT",
      short: 0,
    });
  });

  it("11. finds the last price behind 30 orders that do not run", async () => {
    const w = await orderWorld();
    const { again, price } = await discounted(w, {
      kind: "PERCENT",
      value: 1_000,
    });
    for (let i = 0; i < 30; i += 1) {
      const orderId = await w.owes(w.customerId, i);
      await w.world.t.run((ctx) =>
        ctx.db.patch(orderId, {
          status: "DROPPED",
          group: "DONE",
          updatedAt: Date.now() + 1_000,
        }),
      );
    }
    // The quotation it came from is further back as well.
    for (let i = 0; i < 20; i += 1)
      saved(
        await w.nok.as.mutation(sales.requests.create, {
          requestId: w.requestId(),
          customerId: w.customerId,
          request: REQUEST,
          askForCost: true,
        }),
      );
    expect(await price(await again(6_000))).toMatchObject({
      pays: 900,
      asked: [],
    });
  });

  it("11. finds a quotation behind 20 that are not for this person", async () => {
    const w = await salesWorld();
    const ask = async (askForCost: boolean) =>
      saved(
        await w.nok.as.mutation(sales.requests.create, {
          requestId: w.requestId(),
          customerId: w.customerId,
          request: REQUEST,
          askForCost,
        }),
      );
    for (let i = 0; i < 20; i += 1) await ask(false);
    const { quotationId } = await ask(true);
    const find = async (as: typeof w.nok.as, text: string) =>
      allowed(await as.query(sales.reads.find, { text }));
    expect(await find(w.beam.as, "QT-")).toMatchObject([{ quotationId }]);
    expect(await find(w.beam.as, "rayong")).toMatchObject([{ quotationId }]);
    expect(await find(w.nok.as, "QT-")).toHaveLength(20);
  });

  it("12. names nobody when the product changed outside of the order", async () => {
    const w = await orderWorld();
    const product = await w.product("BPT-LOOSE", "Loose", {
      storageFormat: "BOX",
      defaultQuantity: undefined,
    } as never);
    const order = ordered(
      await w.nok.as.mutation(sales.orders.create, {
        requestId: w.requestId(),
        customerId: w.customerId,
        lines: [
          {
            kind: "PRODUCT",
            productId: product,
            text: "Loose",
            unit: "ใบ",
            quantity: pieces(10),
            deliveries: [],
          },
        ],
      }),
    );
    const make = (await w.read(order.orderId)).questions.find(
      ({ kind }) => kind === "MAKE",
    )!;
    await w.world.t.run((ctx) => ctx.db.patch(product, { status: "ARCHIVED" }));
    expect(
      allowed(await w.answer(order, w.krit.as, make.key, { choice: "NO_JOB" })),
    ).toEqual({ ok: false, code: "VERSION_CONFLICT" });
  });

  it("13. takes the product off a line that is only words now", async () => {
    const w = await orderWorld();
    const product = await w.product("BPT-X", "Box X");
    const first = saved(
      await w.office.as.mutation(sales.requests.create, {
        requestId: w.requestId(),
        customerId: w.customerId,
        request: REQUEST,
        askForCost: true,
      }),
    );
    const save = async (from: typeof first, more: object) =>
      saved(
        await w.office.as.mutation(sales.costs.save, {
          ...w.at(from),
          lines: [{ ...BOX, ...BOX_COST, productId: product, ...more }],
          finish: false,
        }),
      );
    const withIt = await save(first, {});
    const line = async () =>
      (await w.world.t.run((ctx) =>
        ctx.db.query("salesQuotationLines").first(),
      ))!;
    const { _id: lineId } = await line();
    expect(await line()).toMatchObject({ productId: product });
    await save(withIt, { lineId, kind: "TEXT" });
    expect(await line()).not.toHaveProperty("productId");

    // The same in an order.
    const typed = {
      kind: "PRODUCT" as const,
      productId: product,
      text: "Box X",
      unit: "ใบ",
      quantity: pieces(10),
      theirSatang: 100,
      deliveries: [],
    };
    const order = ordered(
      await w.nok.as.mutation(sales.orders.create, {
        requestId: w.requestId(),
        customerId: w.customerId,
        lines: [typed],
      }),
    );
    ordered(
      await w.nok.as.mutation(sales.orders.save, {
        ...w.atOrder(order),
        lines: [{ ...typed, no: 1, kind: "TEXT" }],
      }),
    );
    expect(
      await w.world.t.run((ctx) => ctx.db.query("salesOrderLines").collect()),
    ).toMatchObject([{ kind: "TEXT" }]);
    expect(
      (await w.world.t.run((ctx) => ctx.db.query("salesOrderLines").first()))!,
    ).not.toHaveProperty("productId");
  });

  it.each([
    [AMOUNT_OFF, undefined],
    [{ kind: "EACH", value: 300 } as const, undefined],
    [{ kind: "PERCENT", value: 500 } as const, { kind: "PERCENT", value: 500 }],
  ])(
    "14. keeps a discount of %o only with the number it was for",
    async (discount, stays) => {
      const w = await salesWorld();
      const costed = await w.costed();
      const args = await w.priceArgs(costed);
      const priced = saved(
        await w.fah.as.mutation(sales.prices.save, {
          ...args,
          lines: args.lines.map((line) => ({ ...line, discount })),
          ready: false,
        }),
      );
      const back = saved(
        await w.beam.as.mutation(sales.costs.takeBack, w.at(priced)),
      );
      const line = async () =>
        (await w.world.t.run((ctx) =>
          ctx.db.query("salesQuotationLines").first(),
        ))!;
      const { _id: lineId } = await line();
      const cost = async (from: typeof back, units: readonly number[]) =>
        saved(
          await w.beam.as.mutation(sales.costs.save, {
            ...w.at(from),
            lines: [
              {
                ...BOX,
                lineId,
                quantities: units.map((one) => ({ units: one, scale: 0 })),
                eachE4: units.map(() => 30_000),
                extras: [],
              },
            ],
            finish: false,
          }),
        );
      // 12,000 was chosen. It only moves, so what goes off stays.
      const moved = await cost(back, [12_000, 8_000]);
      expect(await line()).toMatchObject({ chosen: 0, discount });
      await cost(moved, [8_000, 20_000]);
      const { chosen, discount: now } = await line();
      expect([chosen, now]).toEqual([0, stays]);
    },
  );
});
