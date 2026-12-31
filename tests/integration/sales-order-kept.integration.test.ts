/** Kept boxes: the reminder, the list of what only waits, and when they pay. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { orderStockWorld, type OrderStockWorld } from "../fixtures/order-stock";
import { day, ordered, pieces } from "../fixtures/order-world";
import { allowed, sales } from "../fixtures/sales-world";

type OrderId = Id<"salesOrders">;
const DAY = 86_400_000;
const START = Date.now();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});
afterEach(() => void vi.useRealTimers());
const later = (days: number) => vi.setSystemTime(START + days * DAY + 1_000);

const kept = async (w: OrderStockWorld) => (await w.rows("salesOrderKept"))[0]!;
/** What the server's own clock does at `remindAt`. */
const ring = async (w: OrderStockWorld) => {
  const { _id: keptId, remindAt: at } = await kept(w);
  await w.world.t.mutation(internal.sales.ordersKept.remind, {
    orgId: w.world.orgA,
    keptId,
    at,
  });
};
const nokWaits = async (w: OrderStockWorld) =>
  allowed(await w.nok.as.query(sales.ordersReads.waiting, {})).orders;
const running = async (w: OrderStockWorld, onlyWaits?: boolean) =>
  allowed(
    await w.nok.as.query(sales.ordersReads.list, {
      group: "RUNNING",
      pageSize: 20,
      ...(onlyWaits === undefined ? {} : { onlyWaits }),
    }),
  ).orders.map(({ orderId }) => orderId);

/** The boxes left and the trays are packed: 8,000 wait since today. */
async function bangPuKept() {
  const w = await orderStockWorld();
  const orderId = await w.bangPu();
  const [boxes, trays] = await w.jobs();
  const pallets = [
    await w.pack(boxes!._id, 1_000),
    await w.pack(boxes!._id, 1_000),
  ];
  await w.leave(await w.load(pallets));
  for (let index = 0; index < 7; index += 1) await w.pack(trays!._id, 1_000);
  await w.told();
  // Not all of it is made yet: the time has not started.
  expect(await w.rows("salesOrderKept")).toEqual([]);
  expect(await running(w, true)).toEqual([]);
  await w.pack(trays!._id, 1_000);
  await w.told();
  return { w, orderId };
}
const keep = async (w: OrderStockWorld, orderId: OrderId, until?: string) =>
  w.nok.as.mutation(sales.ordersKept.keep, {
    ...(await w.now(orderId)),
    line: 2,
    ...(until ? { until } : {}),
  });

describe("The reminder", () => {
  it("starts when the boxes are ready, and comes after 30 days", async () => {
    const { w, orderId } = await bangPuKept();
    expect(await kept(w)).toMatchObject({
      since: START,
      remindAt: START + 30 * DAY,
      due: false,
    });
    expect(await nokWaits(w)).toEqual([]);
    // Too early, as when somebody moved the time in the meantime.
    await ring(w);
    expect(await nokWaits(w)).toEqual([]);
    later(30);
    await ring(w);
    expect(await nokWaits(w)).toMatchObject([
      { orderId, open: [{ step: "CONTACT", count: 1 }], onlyWaits: true },
    ]);
    expect(
      allowed(await w.nok.as.query(sales.ordersReads.waitingCount, {})).count,
    ).toBe(1);
    expect((await w.follow(orderId)).lines[1]!.waits).toMatchObject({
      ready: { due: true, since: START },
    });
  });

  it("does not put a waiting order in the way of an open page", async () => {
    const { w, orderId } = await bangPuKept();
    const page = await w.now(orderId);
    later(30);
    await ring(w);
    ordered(
      await w.nok.as.mutation(sales.ordersKept.keep, { ...page, line: 2 }),
    );
  });

  it("is quiet for 30 days again when they asked the customer", async () => {
    const { w, orderId } = await bangPuKept();
    later(30);
    await ring(w);
    ordered(await keep(w, orderId));
    expect(await nokWaits(w)).toEqual([]);
    expect(await kept(w)).toMatchObject({
      since: START,
      remindAt: START + 60 * DAY + 1_000,
      due: false,
    });
    // The old ring counts for nothing.
    await w.world.t.mutation(internal.sales.ordersKept.remind, {
      orgId: w.world.orgA,
      keptId: (await kept(w))._id,
      at: START + 30 * DAY,
    });
    expect(await nokWaits(w)).toEqual([]);
    later(61);
    await ring(w);
    expect(await nokWaits(w)).toHaveLength(1);
  });

  it("is quiet until the day somebody says", async () => {
    const { w, orderId } = await bangPuKept();
    ordered(await keep(w, orderId, day(90)));
    const row = await kept(w);
    expect(row).toMatchObject({ until: day(90) });
    expect(new Date(row.remindAt + 7 * 3_600_000).toISOString()).toBe(
      `${day(90)}T00:00:00.000Z`,
    );
    for (const until of [day(0), day(-3), "soon"])
      expect(allowed(await keep(w, orderId, until))).toMatchObject({
        code: "FIELD_INVALID",
        field: "until",
      });
  });

  it("is answered by sending some, and ends when nothing waits", async () => {
    const { w, orderId } = await bangPuKept();
    // Not due yet: a delivery does not move the time.
    ordered(await w.send(orderId, 3_000));
    expect(await kept(w)).toMatchObject({ remindAt: START + 30 * DAY });
    later(30);
    await ring(w);
    ordered(await w.send(orderId, 2_000, { on: day(40) }));
    expect(await nokWaits(w)).toEqual([]);
    expect(await kept(w)).toMatchObject({
      remindAt: START + 60 * DAY + 1_000,
    });
    ordered(await w.send(orderId, 3_000, { on: day(41) }));
    expect(await w.rows("salesOrderKept")).toEqual([]);
    expect(allowed(await keep(w, orderId))).toMatchObject({
      code: "NOTHING_KEPT",
    });
  });

  it("comes after the days the organization sets", async () => {
    const w = await orderStockWorld();
    expect(
      allowed(await w.krit.as.query(api.sales.settings.reminder, {})),
    ).toEqual({ remindDays: 30, version: 0 });
    const save = async (remindDays: number, expectedVersion: number) =>
      allowed(
        await w.nok.as.mutation(api.sales.settings.saveReminder, {
          requestId: w.requestId(),
          remindDays,
          expectedVersion,
        }),
      );
    expect(await save(0, 0)).toMatchObject({ error: { field: "remindDays" } });
    expect(await save(14, 0)).toMatchObject({ written: true });
    // The limit for a low price is as it was.
    expect(
      allowed(await w.fah.as.query(api.sales.settings.get, {})),
    ).toMatchObject({ version: 1 });
    expect(await save(20, 0)).toMatchObject({
      error: { code: "VERSION_CONFLICT" },
    });
    await w.running([w.line(w.tray, 1_000)]);
    await w.pack((await w.jobs())[0]!._id, 1_000);
    await w.told();
    expect(await kept(w)).toMatchObject({ remindAt: START + 14 * DAY });
  });

  it("is only Customer contact's to answer", async () => {
    const { w, orderId } = await bangPuKept();
    for (const who of [w.krit, w.fah, w.korn])
      expect(
        await who.as.mutation(sales.ordersKept.keep, {
          ...(await w.now(orderId)),
          line: 2,
        }),
      ).toMatchObject({ ok: false });
  });
});

describe("Orders of which the rest only waits", () => {
  it("have their own part of the list, until some of it goes", async () => {
    const { w, orderId } = await bangPuKept();
    const other = await w.running([
      w.line(w.box, 1_000, [{ quantity: pieces(1_000), wantedOn: day(5) }]),
    ]);
    expect(await running(w, true)).toEqual([orderId]);
    expect(await running(w, false)).toEqual([other]);
    expect((await running(w)).sort()).toEqual([orderId, other].sort());
    ordered(await w.send(orderId, 3_000));
    expect(await running(w, true)).toEqual([]);
  });

  it("are there at once when nothing is made before they need it", async () => {
    const w = await orderStockWorld();
    const orderId = await w.running([
      w.line(w.tray, 8_000, [], { whenNeeded: true }),
    ]);
    expect(await running(w, true)).toEqual([orderId]);
    // Nothing is here, so nobody is reminded.
    expect(await w.rows("salesOrderKept")).toEqual([]);
  });
});

describe("When they pay", () => {
  const twoDays = (w: OrderStockWorld) => [
    w.line(w.box, 2_000, [{ quantity: pieces(1_000), wantedOn: day(14) }]),
  ];
  it("is chosen with more than one part, and suggested the next time", async () => {
    const w = await orderStockWorld();
    const first = await w.typed(twoDays(w));
    expect((await w.read(first)).offer).toMatchObject({
      paysSuggested: "EACH",
    });
    ordered(await w.confirm(first, { pays: "ORDER" }));
    const { offer } = await w.read(first);
    expect(offer).toMatchObject({ pays: "ORDER" });
    expect(offer).not.toHaveProperty("paysSuggested");
    const next = await w.typed(twoDays(w));
    expect((await w.read(next)).offer).toMatchObject({
      paysSuggested: "ORDER",
    });
    ordered(await w.confirm(next));
    expect((await w.read(next)).offer).toMatchObject({ pays: "ORDER" });
  });

  it("is no question for an order in one part", async () => {
    const w = await orderStockWorld();
    const orderId = await w.typed([
      w.line(w.box, 2_000, [{ quantity: pieces(2_000), wantedOn: day(14) }]),
    ]);
    expect((await w.read(orderId)).offer).not.toHaveProperty("paysSuggested");
    ordered(await w.confirm(orderId, { pays: "ORDER" }));
    expect((await w.read(orderId)).offer).not.toHaveProperty("pays");
  });
});

it("goes on with an order that was made before all this", async () => {
  const w = await orderStockWorld();
  const orderId = await w.bangPu();
  // As the first version of the orders wrote it.
  await w.world.t.run(async (ctx) => {
    const order = (await ctx.db.get(orderId))!;
    await ctx.db.patch(orderId, { pays: undefined, onlyWaits: undefined });
    await ctx.db.patch(order.versionId!, { pays: undefined });
  });
  const trays = (await w.jobs())[1]!;
  for (let index = 0; index < 8; index += 1) await w.pack(trays._id, 1_000);
  await w.told();
  expect(await kept(w)).toMatchObject({ line: 2, due: false });
  ordered(await w.send(orderId, 3_000));
  expect((await w.follow(orderId)).lines[1]).toMatchObject({
    deliveries: [{ state: "HERE" }],
    waits: { pieces: 5_000, here: 5_000 },
  });
});
