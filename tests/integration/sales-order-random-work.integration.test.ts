/**
 * An order in the hands of many people: some of it is packed, sent, asked,
 * taken back, taken from stock and driven away, in any order. No piece is
 * ever lost, promised twice, or made without anybody wanting it.
 */
import { expect, it } from "vitest";

import { orderStockWorld, type OrderStockWorld } from "../fixtures/order-stock";
import { day, pieces } from "../fixtures/order-world";
import { allowed, sales } from "../fixtures/sales-world";

/** The same numbers every time, so a failure can be looked at. */
function numbers(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
}
const WHOLE = 8_000;

async function addsUp(
  w: OrderStockWorld,
  orderId: Parameters<typeof w.follow>[0],
) {
  const line = (await w.follow(orderId)).lines[1]!;
  const { deliveries, waits } = line;
  const promised = deliveries.reduce((sum, one) => sum + one.pieces, 0);
  // A pallet that two jobs share leaves as a whole. What went along with it
  // has no day: it left, and waits no more.
  const along = line.left - deliveries.reduce((sum, one) => sum + one.left, 0);
  expect(along).toBeGreaterThanOrEqual(0);
  expect(promised + (waits?.pieces ?? 0) + along).toBe(WHOLE);
  // Every piece has one job or one booked box, and nobody makes more.
  expect(deliveries.map(({ short }) => short)).toEqual(deliveries.map(() => 0));
  expect((waits?.here ?? 0) + (waits?.toMake ?? 0)).toBe(waits?.pieces ?? 0);
  const jobs = [
    ...new Map(
      [...deliveries.flatMap((one) => one.jobs), ...(waits?.jobs ?? [])].map(
        (job) => [job.jobId, job],
      ),
    ).values(),
  ].filter(({ cancelled }) => !cancelled);
  const fromStock = deliveries
    .flatMap(({ shipments }) => shipments)
    .reduce((sum, one) => sum + one.here + one.left, 0);
  // With nothing waiting, the jobs of an asked delivery are not in the answer.
  if (waits)
    expect(jobs.reduce((sum, job) => sum + job.ordered, 0) + fromStock).toBe(
      WHOLE,
    );
  // What the jobs say is what stands on the pallets and what left.
  const lines = await w.rows("stockPalletLines");
  for (const job of await w.jobs()) {
    const own = lines.filter(({ jobId }) => jobId === job._id);
    expect(own.reduce((sum, one) => sum + one.pieces, 0)).toBe(job.here);
    expect(own.reduce((sum, one) => sum + one.left, 0)).toBe(job.left);
    expect(job.here + job.left).toBeLessThanOrEqual(job.ordered);
  }
  for (const pallet of await w.rows("finishedGoodsPallets")) {
    const own = lines.filter(({ palletId }) => palletId === pallet._id);
    if (own.length > 0 && pallet.retiredAt === undefined)
      expect(own.reduce((sum, one) => sum + one.pieces, 0)).toBe(
        pallet.quantity,
      );
  }
  const booked = (await w.rows("stockShipmentPallets"))
    .filter(({ active }) => active)
    .map(({ palletId }) => palletId);
  expect(new Set(booked).size).toBe(booked.length);
}

it.each([3, 7, 11, 12, 22, 27, 58, 2041, 2044, 2049, 2051, 2053])(
  "keeps every piece, whatever happens (%i)",
  async (seed) => {
    const w = await orderStockWorld();
    const pick = numbers(seed);
    const orderId = await w.bangPu();
    await w.inStock(w.tray, 3_000, 500);
    const seen = new Set<string>();
    for (let step = 0; step < 30; step += 1) {
      const line = (await w.follow(orderId)).lines[1]!;
      const open = (await w.jobs()).filter(
        (job) =>
          job.productId === w.tray &&
          job.status === "OPEN" &&
          job.ordered > job.here + job.left,
      );
      const what = pick(6);
      if (what <= 1 && open.length > 0) {
        const job = open[pick(open.length)]!;
        const rest = job.ordered - job.here - job.left;
        await w.pack(job._id, Math.min(rest, 100 * (1 + pick(10))));
        seen.add("packed");
      } else if (what <= 3 && line.waits) {
        const { ok } = allowed(
          await w.send(orderId, 100 * (1 + pick(20)), {
            on: day(10 + pick(5)),
            fromStock: pick(3) === 0,
          }),
        );
        if (ok) seen.add("sent");
      } else if (what === 4) {
        const asked = line.deliveries.find(({ state }) => state === "ASKED");
        if (asked) {
          allowed(
            await w.answer({ orderId }, w.krit.as, `send:${asked.no}`, {
              choice: "TAKE",
            }),
          );
          seen.add("answered");
        }
      } else {
        const back = line.deliveries.filter(({ mayTakeBack }) => mayTakeBack);
        const one = back[pick(back.length || 1)];
        if (one && pick(2)) {
          const { ok } = allowed(
            await w.nok.as.mutation(sales.ordersSends.takeBack, {
              ...(await w.now(orderId)),
              send: one.no,
            }),
          );
          if (ok) seen.add("back");
        } else {
          const job = line.deliveries
            .flatMap(({ jobs }) => jobs)
            .find(({ here }) => here > 0);
          const on = (await w.rows("stockPalletLines")).find(
            ({ jobId, here }) => here && jobId === job?.jobId,
          );
          if (on) {
            await w.leave(await w.load([on.palletId]));
            // The order looks at it, and asks for less when less waits.
            await w.told();
            seen.add("left");
          }
        }
      }
      await addsUp(w, orderId);
    }
    expect(seen.size).toBeGreaterThan(3);
    expect(pieces(WHOLE).units).toBe(WHOLE);
  },
  60_000,
);
