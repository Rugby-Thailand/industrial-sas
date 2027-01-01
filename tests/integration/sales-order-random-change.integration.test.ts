/**
 * A running order that is changed and closed by one person while others pack,
 * load, send some of it and cancel. After every step each piece has one job,
 * one booked box or one truck, and at the end nothing is left open.
 */
import { expect, it } from "vitest";

import { runningWorld, type RunningWorld } from "../fixtures/order-running";
import { day, pieces } from "../fixtures/order-world";
import { allowed, sales } from "../fixtures/sales-world";

type OrderId = Awaited<ReturnType<RunningWorld["running"]>>;

/** The same numbers every time, so a failure can be looked at. */
function numbers(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
}
const sum = (all: readonly number[]) => all.reduce((a, b) => a + b, 0);

async function addsUp(w: RunningWorld, orderId: OrderId) {
  const own = new Set(
    (await w.rows("salesOrderShipments")).map(({ shipmentId }) => shipmentId),
  );
  const jobs = (await w.rows("stockPackJobs")).filter(
    (one) => one.orderId === orderId,
  );
  const [lines, pallets] = [
    await w.rows("stockPalletLines"),
    await w.rows("finishedGoodsPallets"),
  ];
  // What the jobs say is what stands on the pallets and what left.
  for (const job of jobs) {
    const on = lines.filter(({ jobId }) => jobId === job._id);
    expect(sum(on.map((one) => one.pieces))).toBe(job.here);
    expect(sum(on.map((one) => one.left))).toBe(job.left);
    expect(job.here + job.left).toBeLessThanOrEqual(job.ordered);
    if (job.closedBecause === "CANCELLED")
      expect([job.number, job.here + job.left]).toEqual([job.number, 0]);
  }
  for (const pallet of pallets) {
    const on = lines.filter(({ palletId }) => palletId === pallet._id);
    // One that was freed for others is nobody's, and only says whose it was.
    if (on.length > 0 && !pallet.retiredAt && !pallet.noJob)
      expect(sum(on.map((one) => one.pieces))).toBe(pallet.quantity);
  }
  const booked = (await w.rows("stockShipmentPallets")).filter(
    ({ active }) => active,
  );
  expect(new Set(booked.map(({ palletId }) => palletId)).size).toBe(
    booked.length,
  );
  // A planned shipment that the order does not know would go to nobody.
  for (const one of await w.rows("stockShipments"))
    if (one.status === "PLANNED") {
      expect(own.has(one._id)).toBe(true);
      expect(
        sum(
          booked
            .filter(({ shipmentId }) => shipmentId === one._id)
            .map(
              (row) =>
                row.pieces ??
                pallets.find(({ _id }) => _id === row.palletId)!.quantity,
            ),
        ),
      ).toBe(sum(one.lines.map(({ quantity }) => quantity)));
    }

  const { status } = await w.read(orderId);
  const live = jobs.filter(
    ({ closedBecause }) => closedBecause !== "CANCELLED",
  );
  if (status === "CLOSED") {
    // Nobody works for an order that is over.
    expect(live.filter((job) => job.ordered > job.here + job.left)).toEqual([]);
    expect(await w.rows("salesOrderKept")).toEqual([]);
    return status;
  }
  const [line] = (await w.follow(orderId)).lines;
  const { deliveries, waits, quantity } = line!;
  // Boxes that left for a day the order has no longer are only in `left`.
  const gone = line!.left - sum(deliveries.map((one) => one.left));
  expect(
    sum(deliveries.map((one) => one.pieces)) + (waits?.pieces ?? 0) + gone,
  ).toBe(quantity.units);
  expect(deliveries.map(({ short }) => short)).toEqual(deliveries.map(() => 0));
  const fromStock = sum(
    deliveries.flatMap(({ shipments }) =>
      shipments.map((one) => one.here + one.left),
    ),
  );
  // Every piece has one job or one booked box, unless it waits to be wanted.
  const has = sum(live.map(({ ordered }) => ordered)) + fromStock;
  if (line!.whenNeeded) expect(has).toBeLessThanOrEqual(quantity.units);
  else expect(has).toBe(quantity.units);
  return status;
}

it.each([7, 110, 306, 324, 1013, 1023])(
  "keeps every piece through changes and closing (%i)",
  async (seed) => {
    const w = await runningWorld();
    const pick = numbers(seed);
    await w.inStock(w.box, 6_000, 500);
    let orderId = await w.running([w.line(w.box, 8_000, { [day(12)]: 3_000 })]);
    const seen = new Map<string, number>();
    const did = (what: string) => seen.set(what, (seen.get(what) ?? 0) + 1);
    for (let step = 0; step < 24; step += 1) {
      const what = pick(8);
      const jobs = (await w.rows("stockPackJobs")).filter(
        (one) => one.orderId === orderId,
      );
      const open = jobs.filter(
        (job) => job.status === "OPEN" && job.ordered > job.here + job.left,
      );
      if (what <= 1 && open.length > 0) {
        const job = open[pick(open.length)]!;
        await w.pack(
          job.number,
          Math.min(job.ordered - job.here - job.left, 100 * (1 + pick(12))),
        );
        did("packed");
      } else if (what === 2) {
        const waits = (await w.follow(orderId)).lines[0]!.waits?.pieces ?? 0;
        if (waits >= 100) {
          const on = day(9 + pick(6));
          const { ok } = allowed(
            await w.nok.as.mutation(sales.ordersSends.send, {
              ...(await w.at(orderId)),
              line: 1,
              quantity: pieces(100 * (1 + pick(Math.floor(waits / 100)))),
              on,
              fromStock: pick(3) === 0,
            }),
          );
          did(ok ? "sent" : "not sent");
          const asked = (await w.read(orderId, w.krit.as)).questions.find(
            ({ kind }) => kind === "SEND",
          );
          if (asked && pick(2)) {
            const answer = await w.answer({ orderId }, w.krit.as, asked.key, {
              choice: "TAKE",
            });
            expect(answer).toMatchObject({ ok: true });
          }
        }
      } else if (what === 3) {
        const on = (await w.rows("stockPalletLines")).find(
          (one) =>
            one.here &&
            jobs.some(({ _id, deliveryOn }) => deliveryOn && _id === one.jobId),
        );
        const plan = (await w.rows("stockShipments")).find(
          (one) => one.status === "PLANNED",
        );
        if (plan && pick(2)) await w.sendPlanned(plan._id);
        else if (on) await w.send(on.palletId);
        if (plan || on) did("left");
      } else if (what === 4 && pick(3) === 0) {
        const rest = (await w.rest(orderId))!;
        const made = pick(2) ? ("KEEP" as const) : ("FREE" as const);
        const { ok } = await w.close(
          orderId,
          rest.map(({ line, here }) => ({ line, here, made })),
        );
        did(ok ? `closed ${made}` : "not closed");
      } else {
        // Other numbers, days and boxes from stock, all in one change.
        const [line] = await w.asAgreed(orderId);
        const no = line!.deliveries.map((one) => one.no);
        const days = Array.from({ length: pick(3) }, (_, index) => {
          const count = 100 * (1 + pick(40));
          return {
            ...(no[index] === undefined ? {} : { no: no[index] }),
            quantity: pieces(count),
            wantedOn: day(10 + pick(6)),
            ...(pick(2)
              ? { fromStock: pieces(100 * (1 + pick(count / 100))) }
              : {}),
          };
        });
        const later = 100 * pick(60);
        const count = sum(days.map(({ quantity }) => quantity.units)) + later;
        const { whenNeeded: _, ...same } = line!;
        if (count > 0) {
          const makeMissing = pick(2) === 0;
          const answer = await w.change(
            orderId,
            [
              {
                ...same,
                quantity: pieces(count),
                deliveries: days,
                ...(pick(5) === 0 ? { whenNeeded: true } : {}),
              },
            ],
            { makeMissing },
          );
          did(answer.ok ? "changed" : `not changed: ${answer.code}`);
          if (!answer.ok && (await w.read(orderId)).change)
            expect(
              allowed(
                await w.nok.as.mutation(
                  sales.ordersChange.giveUp,
                  await w.at(orderId),
                ),
              ),
            ).toMatchObject({ ok: true });
        }
      }
      await w.told();
      if ((await addsUp(w, orderId)) === "CLOSED") {
        did("over");
        orderId = await w.running([w.line(w.box, 6_000, { [day(11)]: 2_000 })]);
      }
    }
    expect(seen.get("changed") ?? 0).toBeGreaterThan(0);
  },
  60_000,
);
