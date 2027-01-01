/** The most one change or one look at an order does, with the real limits. */
import { expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import { DELIVERY_LIMITS } from "../../convex/model/sales/deliveries";
import { ORDER_LIMITS } from "../../convex/model/sales/orders";
import type * as tenantWorld from "../fixtures/convex-tenant-world";
import { orderStockWorld, type OrderStockWorld } from "../fixtures/order-stock";
import { day, ordered, pieces } from "../fixtures/order-world";
import { usualPallet } from "../fixtures/pack-jobs";
import { allowed, sales } from "../fixtures/sales-world";

vi.mock("../fixtures/convex-tenant-world", async (original) => {
  const fixture = await original<typeof tenantWorld>();
  return {
    ...fixture,
    createConvexTenantWorld: (
      modules: Parameters<typeof fixture.createConvexTenantWorld>[0],
    ) => fixture.createConvexTenantWorld(modules, { transactionLimits: true }),
  };
});

/** Pallets of a job as if they had been packed, more than a test can pack. */
const packMany = (
  w: OrderStockWorld,
  jobId: Id<"stockPackJobs">,
  count: number,
  each: number,
) =>
  w.world.t.run(async (ctx) => {
    const job = (await ctx.db.get(jobId))!;
    const zone = (await ctx.db.query("storageZones").first())!;
    const stamps = {
      createdAt: 1,
      createdByUserId: w.world.userA,
      updatedAt: 1,
      updatedByUserId: w.world.userA,
    };
    for (let no = 1; no <= count; no += 1) {
      const palletId = await ctx.db.insert("finishedGoodsPallets", {
        orgId: job.orgId,
        warehouseId: job.warehouseId,
        productId: job.productId!,
        code: `M-${no}`,
        quantity: each,
        widthMm: 1_100,
        lengthMm: 1_000,
        heightMm: 1_000,
        arrivedAt: 1,
        storedAt: 1,
        status: "STORED",
        ofJob: true,
        ...stamps,
      });
      const placementId = await ctx.db.insert("finishedGoodsPlacements", {
        orgId: job.orgId,
        warehouseId: job.warehouseId,
        palletId,
        buildingId: w.buildingId,
        floorId: zone.floorId,
        zoneId: zone._id,
        locationId: zone.locationId!,
        positionCode: `A01-${no}`,
        qrValue: `ISAS:FG-POSITION:1:${no}`,
        mode: "GEOMETRIC",
        slot: { c: no, l: 0 },
        xMm: no * 1_100,
        yMm: 0,
        zMm: 0,
        widthMm: 1_100,
        depthMm: 1_000,
        heightMm: 1_000,
        rotation: 0,
        status: "STORED",
        ...stamps,
      });
      await ctx.db.patch(palletId, { placementId });
      await ctx.db.insert("stockPalletLines", {
        orgId: job.orgId,
        warehouseId: job.warehouseId,
        palletId,
        jobId,
        no,
        pieces: each,
        left: 0,
        packedAt: 1,
        here: true,
      });
    }
    await ctx.db.patch(jobId, {
      here: count * each,
      lastNo: count,
      palletsHere: count,
    });
  });

it("splits the largest job there is, and says when too many pallets move", async () => {
  const w = await orderStockWorld();
  const orderId = await w.bangPu();
  const job = (await w.jobs())[1]!;
  await packMany(w, job._id, 500, 16);
  expect(allowed(await w.send(orderId, 101 * 16))).toMatchObject({
    code: "JOB_NOT_POSSIBLE",
    reason: "TOO_MANY_PALLETS",
  });
  ordered(await w.send(orderId, 1_600));
  expect(await w.jobsOf(orderId)).toMatchObject([
    { no: 1 },
    { ordered: 6_400, here: 6_400 },
    { ordered: 1_600, here: 1_600, on: day(17) },
  ]);
  expect((await w.follow(orderId)).lines[1]).toMatchObject({
    deliveries: [{ state: "HERE", here: 1_600 }],
    waits: { pieces: 6_400, here: 6_400 },
  });
  await w.told();
  expect((await w.rows("salesOrderKept"))[0]).toMatchObject({ due: false });
  // All of the rest is one job, whatever its size.
  ordered(await w.send(orderId, 6_400));
}, 120_000);

it("keeps the most pallets from stock that one change may", async () => {
  const w = await orderStockWorld();
  for (const productId of [w.box, w.tray]) await w.inStock(productId, 50, 1);
  const orderId = await w.running(
    [w.box, w.tray].map((productId) =>
      w.line(productId, 50, [{ quantity: pieces(50), fromStock: pieces(50) }]),
    ),
  );
  expect(await w.jobsOf(orderId)).toMatchObject([{ here: 50 }, { here: 50 }]);
}, 120_000);

it("starts an order with every delivery from stock, and reads it", async () => {
  const w = await orderStockWorld();
  const { deliveries, lines } = ORDER_LIMITS;
  const each = deliveries / lines;
  const items = [];
  for (let index = 0; index < lines; index += 1) {
    const productId = await w.product(`P-${index}`, `Item ${index}`);
    await usualPallet(w.world, productId);
    await w.inStock(productId, each * 100, 100);
    items.push(
      w.line(
        productId,
        // Of each delivery 100 are here and 50 are made, and 50 wait besides.
        each * 150 + 50,
        Array.from({ length: each }, (_, at) => ({
          quantity: pieces(150),
          wantedOn: day(5 + at),
          fromStock: pieces(100),
        })),
      ),
    );
  }
  const orderId = await w.running(items);
  expect(await w.rows("stockShipments")).toHaveLength(deliveries);
  expect(await w.jobsOf(orderId)).toHaveLength(deliveries + lines);
  const followed = await w.follow(orderId);
  expect(followed.lines).toHaveLength(lines);
  for (const { deliveries: own, waits } of followed.lines) {
    expect(own.every(({ here, short }) => here === 100 && short === 0)).toBe(
      true,
    );
    expect(waits).toMatchObject({ pieces: 50 });
  }
}, 120_000);

it("refuses more pallets from stock than one change can book", async () => {
  const w = await orderStockWorld();
  await w.inStock(w.tray, 50, 1);
  await w.inStock(w.tray, 10, 1);
  const orderId = await w.typed([
    w.line(w.tray, 60, [
      { quantity: pieces(60), wantedOn: day(5), fromStock: pieces(60) },
    ]),
  ]);
  expect(allowed(await w.confirm(orderId))).toMatchObject({
    code: "TOO_MANY_PALLETS",
  });
  expect(await w.rows("stockShipments")).toEqual([]);
}, 60_000);

it("follows an order with the most deliveries that came later", async () => {
  const w = await orderStockWorld();
  const orderId = await w.bangPu({ whenNeeded: true });
  // All but the last one, each with a job of its own, as they were written.
  const { sends } = DELIVERY_LIMITS;
  const [model] = await w.jobs();
  await w.world.t.run(async (ctx) => {
    for (let no = 1; no < sends; no += 1) {
      const {
        _id: _model,
        _creationTime: _at,
        ...job
      } = (await ctx.db.get(model!._id))!;
      const number = `LATER-${no}`;
      const jobId = await ctx.db.insert("stockPackJobs", {
        ...job,
        productId: w.tray,
        number,
        numberKey: number,
        ordered: 10,
        deliveryOn: day(20),
      });
      await ctx.db.insert("salesOrderJobs", {
        orgId: job.orgId,
        orderId,
        line: 2,
        send: no,
        jobId,
        warehouseId: job.warehouseId,
        at: 1,
      });
      await ctx.db.insert("salesOrderSends", {
        orgId: job.orgId,
        orderId,
        no,
        line: 2,
        quantity: pieces(10),
        wantedOn: day(20),
        on: day(20),
        state: "GOES",
        byUserId: w.world.userA,
        at: 1,
      });
    }
    await ctx.db.patch(orderId, { lastSend: sends - 1 });
  });
  const both = await w.member("Both", "SALES_CONTACT", "SALES_PLANNER");
  ordered(await w.send(orderId, 10, {}, both.as));
  expect((await w.follow(orderId)).lines[1]).toMatchObject({
    waits: { pieces: 8_000 - sends * 10 },
  });
  expect(
    allowed(await w.nok.as.query(sales.ordersReads.get, { orderId }))!.jobs,
  ).toHaveLength(sends + 1);
  expect(allowed(await w.send(orderId, 10, {}, both.as))).toMatchObject({
    code: "TOO_MANY_DELIVERIES",
  });
}, 120_000);
