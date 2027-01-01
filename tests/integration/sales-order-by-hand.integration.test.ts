/**
 * A change of an order whose jobs and shipments somebody changed by hand. Only
 * what the change does something to has to be looked at, all of that is shown,
 * and once it was seen the change goes through.
 */
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as jobFunctions from "../../convex/stock/jobs";
import * as shipments from "../../convex/stock/shipments";
import { call, expectRefused } from "../fixtures/domain-results";
import { chance } from "../fixtures/chance";
import { runningWorld, type RunningWorld } from "../fixtures/order-running";
import { day, pieces } from "../fixtures/order-world";
import { allowed, sales } from "../fixtures/sales-world";

type OrderId = Awaited<ReturnType<RunningWorld["running"]>>;
type Line = Awaited<ReturnType<RunningWorld["asAgreed"]>>[number];
type Confirmed = Awaited<ReturnType<RunningWorld["confirm"]>>;
const [D10, D15, D20] = [day(10), day(15), day(20)];

const planned = async (w: RunningWorld) =>
  (await w.rows("stockShipments")).filter(({ status }) => status === "PLANNED");
/** What is booked for each planned shipment. */
const booked = async (w: RunningWorld) =>
  Object.fromEntries(
    (await planned(w)).map(({ number, leavesOn, lines }) => [
      number,
      [lines.reduce((sum, { quantity }) => sum + quantity, 0), leavesOn],
    ]),
  );
/** Somebody of the office cancels a job, or closes what is left of it. */
const finish = async (w: RunningWorld, number: string) => {
  const { _id: jobId, updatedAt: rev } = await w.job(number);
  await w.floor(jobFunctions.finish, { jobId, rev });
};
/** Somebody of the warehouse books another number, or for another day. */
async function bookByHand(
  w: RunningWorld,
  shipmentId: Awaited<ReturnType<typeof planned>>[number]["_id"],
  quantity: number,
  leavesOn: string,
) {
  const was = (await planned(w)).find(({ _id }) => _id === shipmentId)!;
  await w.floor(shipments.save, {
    ...{ shipmentId, buildingId: was.buildingId, leavesOn, byHand: [] },
    to: was.to,
    lines: was.lines.map((line) => ({ ...line, quantity })),
    acceptShort: true,
  });
}

/**
 * The rule. Without a look it goes through, or `work` shows each job and each
 * shipment it waits for; with those as seen it goes through. Afterwards every
 * job and shipment is what `work` said, and the others are as they were.
 */
async function confirmSeen(
  w: RunningWorld,
  orderId: OrderId,
): Promise<{ done: Confirmed; seen: number }> {
  const before = await w.jobsOf(orderId);
  const bookedBefore = await booked(w);
  const work = (await w.work(orderId, w.nok.as, { makeMissing: true }))!;
  const jobsSeen = work.jobs.flatMap(({ jobId, byHand }) =>
    jobId && byHand ? [{ jobId, rev: byHand.rev }] : [],
  );
  const shipmentsSeen = work.stock.flatMap(({ shipmentId, byHand }) =>
    shipmentId && byHand ? [{ shipmentId, rev: byHand.rev }] : [],
  );
  const seen = jobsSeen.length + shipmentsSeen.length;
  let done = await w.confirm(orderId, undefined, { makeMissing: true });
  if (seen > 0) {
    expect(done).toMatchObject({ code: "JOB_CHANGED_BY_HAND" });
    done = await w.confirm(orderId, jobsSeen, {
      makeMissing: true,
      shipmentsSeen,
    });
  }
  if (work.refused) {
    expect(done).toMatchObject({ ok: false, code: work.refused.code });
    return { done, seen };
  }
  expect(done).toMatchObject({ ok: true });

  const jobs = { ...before };
  for (const { number, kind, will } of work.jobs)
    if (will) jobs[number] = [will.pieces, will.deliveryOn];
    else if (kind === "CLOSE") delete jobs[number];
  const closed = new Set(
    work.jobs.flatMap(({ kind, number }) => (kind === "CLOSE" ? [number] : [])),
  );
  const shown = (all: typeof jobs) =>
    Object.fromEntries(
      Object.entries(all)
        .filter(([number]) => !closed.has(number))
        // With as many as are packed a job closes by itself.
        .map(([number, [count, on, why]]) => [
          number,
          [count, on, ...(why === "CANCELLED" ? [why] : [])],
        ]),
    );
  expect(shown(await w.jobsOf(orderId))).toEqual(shown(jobs));

  const sent = new Set(
    (await w.rows("stockShipments")).flatMap(({ status, number }) =>
      status === "PLANNED" ? [] : [number],
    ),
  );
  const stock = { ...bookedBefore };
  for (const { number, will } of work.stock)
    if (number && will) stock[number] = [will.pieces, will.on!];
    else if (number) delete stock[number];
  for (const number of sent) delete stock[number];
  expect(await booked(w)).toMatchObject(stock);
  return { done, seen };
}

/** The first item with other deliveries, each with its number. */
async function first(
  w: RunningWorld,
  orderId: OrderId,
  quantity: number,
  deliveries: readonly (readonly [
    no: number | null,
    count: number,
    on: string,
    stock?: number,
  ])[],
): Promise<Line[]> {
  const [line, ...others] = await w.asAgreed(orderId);
  return [
    {
      ...line!,
      quantity: pieces(quantity),
      deliveries: deliveries.map(([no, count, on, stock]) => ({
        ...(no === null ? {} : { no }),
        quantity: pieces(count),
        wantedOn: on,
        ...(stock ? { fromStock: pieces(stock) } : {}),
      })),
    },
    ...others,
  ];
}

describe("a job that somebody changed by hand", () => {
  it("does not stop a change of another day of its item", async () => {
    const w = await runningWorld();
    const orderId = await w.running([
      w.line(w.box, 5_000, { [D10]: 2_000, [D15]: 3_000 }),
    ]);
    await w.byHand("SO-0001-1", { ordered: 2_200 });
    await w.startAnswered(
      orderId,
      await first(w, orderId, 5_500, [
        [1, 2_000, D10],
        [2, 3_500, D15],
      ]),
    );
    expect(await confirmSeen(w, orderId)).toMatchObject({ seen: 0 });
    // What somebody did on the other day stays.
    expect(await w.jobsOf(orderId)).toEqual({
      "SO-0001-1": [2_200, D10],
      "SO-0001-2": [3_500, D15],
    });
  });

  it("does not stop the change that somebody was quicker with", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 3_000, { [D15]: 3_000 })]);
    await w.byHand("SO-0001-1", { ordered: 3_500 });
    await w.startAnswered(
      orderId,
      await first(w, orderId, 3_500, [[1, 3_500, D15]]),
    );
    expect(await confirmSeen(w, orderId)).toMatchObject({ seen: 0 });
    expect(await w.jobsOf(orderId)).toEqual({ "SO-0001-1": [3_500, D15] });
  });

  it("does not stop a change that leaves a cancelled one alone", async () => {
    const w = await runningWorld();
    const orderId = await w.running([
      w.line(w.box, 5_000, { [D10]: 2_000, [D15]: 3_000 }),
    ]);
    await finish(w, "SO-0001-1");
    await w.startAnswered(
      orderId,
      await first(w, orderId, 5_500, [
        [1, 2_000, D10],
        [2, 3_500, D15],
      ]),
    );
    const { done } = await confirmSeen(w, orderId);
    expect(done).toMatchObject({ ok: true });
  });
});

describe("a job of which most boxes get a day", () => {
  it("is said to go with them, and the new job has the rest", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 5_000)]);
    for (let index = 0; index < 3; index += 1) await w.pack("SO-0001-1", 1_000);
    await w.startAnswered(
      orderId,
      await first(w, orderId, 5_000, [[null, 3_000, D15]]),
    );
    expect((await w.work(orderId))!.jobs).toEqual([
      {
        kind: "ADD",
        line: 1,
        number: "SO-0001-2",
        will: { pieces: 2_000, deliveryOn: null },
      },
      {
        kind: "CHANGE",
        line: 1,
        jobId: (await w.job("SO-0001-1"))._id,
        number: "SO-0001-1",
        now: { pieces: 5_000, deliveryOn: null },
        will: { pieces: 3_000, deliveryOn: D15 },
      },
    ]);
    expect(await confirmSeen(w, orderId)).toMatchObject({ seen: 0 });
    expect(await w.jobsOf(orderId)).toEqual({
      "SO-0001-1": [3_000, D15],
      "SO-0001-2": [2_000, null],
    });
  });
});

describe("a shipment that somebody changed by hand", () => {
  /** 2,000 and 3,000 boxes, all from stock. */
  async function twoDays() {
    const w = await runningWorld("must");
    await w.inStock(w.box, 9_000, 500);
    const orderId = await w.running([
      w.line(
        w.box,
        8_000,
        {},
        {
          deliveries: [
            {
              quantity: pieces(4_000),
              wantedOn: D10,
              fromStock: pieces(2_000),
            },
            {
              quantity: pieces(4_000),
              wantedOn: D15,
              fromStock: pieces(3_000),
            },
          ],
        },
      ),
    ]);
    const one = (await planned(w)).find(({ leavesOn }) => leavesOn === D10)!;
    return { w, orderId, one };
  }

  it("does not stop a change that leaves it as it is", async () => {
    const { w, orderId, one } = await twoDays();
    await bookByHand(w, one._id, 2_000, D20);
    await w.told();
    await w.startAnswered(
      orderId,
      await first(w, orderId, 8_500, [
        [1, 4_000, D10, 2_000],
        [2, 4_500, D15, 3_500],
      ]),
    );
    const { done } = await confirmSeen(w, orderId);
    expect(done).toMatchObject({ ok: true });
    // The other one is where somebody put it, and 500 more go with this one.
    expect((await booked(w))[one.number]).toEqual([2_000, D20]);
    const own = Object.values(await booked(w)).filter(([, on]) => on === D15);
    expect(own.reduce((sum, [count]) => sum + Number(count), 0)).toBe(3_500);
  });

  it("is shown when it left with fewer than were booked", async () => {
    const { w, orderId, one } = await twoDays();
    await bookByHand(w, one._id, 1_500, D10);
    await w.sendPlanned(one._id);
    await w.startAnswered(
      orderId,
      await first(w, orderId, 8_500, [
        [1, 4_500, D10, 2_500],
        [2, 4_000, D15, 3_000],
      ]),
    );
    const { done, seen } = await confirmSeen(w, orderId);
    expect(done).toMatchObject({ ok: true });
    expect(seen).toBe(1);
    const [line] = (await w.follow(orderId)).lines;
    expect(line!.left).toBe(1_500);
    // Each box has a job or a booked box again.
    expect(line!.deliveries.map(({ short }) => short)).toEqual([0, 0]);
  });

  it("is shown when it stands on a truck with fewer than were booked", async () => {
    const { w, orderId, one } = await twoDays();
    await bookByHand(w, one._id, 1_500, D10);
    await w.tick(one._id);
    await w.startAnswered(
      orderId,
      await first(w, orderId, 8_500, [
        [1, 4_500, D10, 2_500],
        [2, 4_000, D15, 3_000],
      ]),
    );
    const { done, seen } = await confirmSeen(w, orderId);
    expect(done).toMatchObject({ ok: true });
    expect(seen).toBe(1);
    // The truck was not touched.
    expect(await booked(w)).toMatchObject({ [one.number]: [1_500, D10] });
    const [line] = (await w.follow(orderId)).lines;
    expect(line!.deliveries.map(({ short }) => short)).toEqual([0, 0]);
  });
});

it.each([113, 203, 211, 215, 302, 311])(
  "goes through once what it waits for was seen (%i)",
  async (seed) => {
    const w = await runningWorld();
    const { below: pick } = chance(seed);
    await w.inStock(w.box, 9_000, 500);
    const orderId = await w.running([
      w.line(
        w.box,
        9_000,
        {},
        {
          deliveries: [
            {
              quantity: pieces(3_000),
              wantedOn: day(11),
              fromStock: pieces(1_000),
            },
            {
              quantity: pieces(3_000),
              wantedOn: day(13),
              fromStock: pieces(2_000),
            },
          ],
        },
      ),
      w.line(w.tray, 2_000, { [day(12)]: 1_000 }),
    ]);
    const counts = { through: 0, looked: 0 };
    for (let step = 0; step < 22; step += 1) {
      const jobs = (await w.rows("stockPackJobs")).filter(
        (one) => one.orderId === orderId && one.status === "OPEN",
      );
      const job = jobs[pick(Math.max(1, jobs.length))];
      const plans = await planned(w);
      const plan = plans[pick(Math.max(1, plans.length))];
      const what = pick(10);
      if (what === 0 && job)
        await w.byHand(job.number, {
          ordered: Math.max(job.here + job.left, 100 * (1 + pick(40))) || 100,
        });
      else if (what === 1 && job)
        await w.byHand(job.number, {
          deliveryOn: pick(4) === 0 ? null : day(10 + pick(6)),
        });
      else if (what === 2 && job && pick(2)) await finish(w, job.number);
      else if (what === 3 && plan && pick(2))
        await w.floor(shipments.cancel, { shipmentId: plan._id });
      else if (what === 4 && plan)
        await bookByHand(w, plan._id, 500 * (1 + pick(4)), day(10 + pick(6)));
      else if (what === 5 && plan)
        await (pick(2) ? w.tick(plan._id) : w.sendPlanned(plan._id));
      else if (what === 6 && job && job.ordered > job.here + job.left)
        await w.pack(
          job.number,
          Math.min(job.ordered - job.here - job.left, 100 * (1 + pick(10))),
        );
      else {
        const [line, tray] = await w.asAgreed(orderId);
        const no = line!.deliveries.map((one) => one.no);
        const days = Array.from({ length: 1 + pick(3) }, (_, index) => {
          const count = 500 * (1 + pick(8));
          return [
            no[index] ?? null,
            count,
            day(10 + pick(6)),
            pick(2) ? 500 * (1 + pick(count / 500)) : 0,
          ] as const;
        });
        const count = days.reduce((sum, one) => sum + one[1], 500 * pick(12));
        const [changed] = await first(w, orderId, count, days);
        const started = await w.startAnswered(orderId, [
          // Sometimes the item stays as it was agreed.
          pick(4) === 0 ? line! : changed!,
          pick(3) === 0 ? { ...tray!, quantity: pieces(2_500) } : tray!,
        ]);
        if (!started.ok) continue;
        const { done, seen } = await confirmSeen(w, orderId);
        if (done.ok) counts.through += 1;
        else
          allowed(
            await w.nok.as.mutation(
              sales.ordersChange.giveUp,
              await w.at(orderId),
            ),
          );
        if (seen > 0) counts.looked += 1;
      }
      await w.told();
      if ((await w.read(orderId)).status === "CLOSED") break;
    }
    expect(counts.through).toBeGreaterThan(0);
    expect(counts.looked).toBeGreaterThan(0);
  },
  60_000,
);

describe("the customer of the order on the floor", () => {
  it("cannot be changed on its job", async () => {
    const w = await runningWorld();
    await w.running([w.line(w.box, 500, { [D10]: 500 })]);
    const job = await w.job("SO-0001-1");
    const customerId = await w.customer("XYZ", "Somebody else");
    expectRefused(
      await call(w.world, jobFunctions.change, {
        warehouseId: w.warehouseId,
        requestId: w.requestId(),
        jobId: job._id,
        rev: job.updatedAt,
        customerId,
      }),
      "ORDER_JOB_CUSTOMER",
    );
    expect((await w.job(job.number)).customerId).toBe(w.customerId);
  });
  it("allows another dock of the same customer only", async () => {
    const w = await runningWorld();
    await w.inStock(w.box, 500, 500);
    await w.running([
      w.line(
        w.box,
        500,
        {},
        {
          deliveries: [
            { quantity: pieces(500), fromStock: pieces(500), wantedOn: D10 },
          ],
        },
      ),
    ]);
    const [was] = await planned(w);
    const customerId = await w.customer("XYZ", "Other");
    const args = {
      warehouseId: w.warehouseId,
      shipmentId: was!._id,
      buildingId: w.buildingId,
      lines: was!.lines,
      byHand: [],
      leavesOn: D10,
    };
    for (const to of [
      { kind: "CUSTOMER", name: "", customerId },
      { kind: "CUSTOMER", name: "Other" },
      { kind: "BUILDING", buildingId: w.buildingId, name: "" },
      undefined,
    ]) {
      expectRefused(
        await call(w.world, shipments.save, {
          ...args,
          requestId: w.requestId(),
          ...(to ? { to } : {}),
        }),
        "ORDER_SHIPMENT_CUSTOMER",
      );
    }
    const siteId = await w.world.t.run((ctx) =>
      ctx.db.insert("customerSites", {
        orgId: w.world.orgA,
        customerId: w.customerId,
        label: "Dock 5",
        line: "99 Moo 4",
        subdistrict: "Pluak Daeng",
        district: "Pluak Daeng",
        province: "Rayong",
        postcode: "21140",
        isDefault: true,
        status: "ACTIVE",
        version: 1,
        createdAt: 1,
        createdByUserId: w.world.userA,
        updatedAt: 1,
        updatedByUserId: w.world.userA,
      }),
    );
    await w.floor(shipments.save, {
      ...args,
      to: { kind: "CUSTOMER", name: "", customerId: w.customerId, siteId },
    });
    expect((await planned(w))[0]?.to).toMatchObject({
      customerId: w.customerId,
      siteId,
    });
  });
  it("cannot go to somebody else with a pallet of the job on an unrelated shipment", async () => {
    const w = await runningWorld();
    const id = await w.running([w.line(w.box, 500, { [D10]: 500 })]);
    const palletId = await w.pack("SO-0001-1", 500);
    const customerId = await w.customer("XYZ", "Other");
    const ask = (fn: unknown, args: object) =>
      call(w.world, fn, {
        ...{ warehouseId: w.warehouseId, requestId: w.requestId(), ...args },
      });
    const wanted = (to: object) => ({
      buildingId: w.buildingId,
      lines: [],
      byHand: [palletId],
      leavesOn: D10,
      to: { kind: "CUSTOMER", name: "", ...to },
    });
    const other = wanted({ customerId });
    expectRefused(await ask(shipments.save, other), "ORDER_SHIPMENT_CUSTOMER");
    // To the customer of the order it may go, and then to nobody else either.
    const { documentId: shipmentId } = await w.floor(
      shipments.save,
      wanted({ customerId: w.customerId }),
    );
    expectRefused(
      await ask(shipments.save, { ...other, shipmentId }),
      "ORDER_SHIPMENT_CUSTOMER",
    );
    // However it got there, it does not leave.
    await w.world.t.run((ctx) =>
      ctx.db.patch("stockShipments", shipmentId as Id<"stockShipments">, {
        to: { kind: "CUSTOMER", customerId, name: "Other" },
      }),
    );
    expectRefused(
      await ask(shipments.send, {
        ...{ shipmentId, palletIds: [palletId], rest: "KEEP" },
      }),
      "ORDER_SHIPMENT_CUSTOMER",
    );
    expect((await w.follow(id)).lines[0]?.left).toBe(0);
  });
  it("leaves the boxes of an order when a shipment to somebody else looks for some", async () => {
    const w = await runningWorld();
    await w.running([w.line(w.box, 500, { [D10]: 500 })]);
    const ofOrder = await w.pack("SO-0001-1", 500);
    const [free] = await w.inStock(w.box, 500, 500);
    const customerId = await w.customer("XYZ", "Other");
    const wanted = (to?: object, quantity = 1) => ({
      buildingId: w.buildingId,
      lines: [{ productId: w.box, unit: "PALLETS", quantity }],
      byHand: [],
      leavesOn: D10,
      ...(to ? { to: { kind: "CUSTOMER", name: "", ...to } } : {}),
    });
    const on = async (shipmentId: unknown) =>
      (await w.rows("stockShipmentPallets")).flatMap((one) =>
        one.active && one.shipmentId === shipmentId ? [one.palletId] : [],
      );
    const first = await w.floor(shipments.save, {
      ...wanted({ customerId }, 2),
      acceptShort: true,
    });
    expect(await on(first.documentId)).toEqual([free]);
    // Nor does it get them later, or a shipment that goes to nobody yet.
    const ask = (fn: unknown, args: object) =>
      call(w.world, fn, {
        ...{ warehouseId: w.warehouseId, requestId: w.requestId(), ...args },
      });
    expectRefused(
      await ask(shipments.fill, { shipmentId: first.documentId }),
      "NOTHING_TO_ADD",
    );
    expectRefused(await ask(shipments.save, wanted()), "SHORT");
    // The customer of the order does.
    const own = await w.floor(
      shipments.save,
      wanted({ customerId: w.customerId }),
    );
    expect(await on(own.documentId)).toEqual([ofOrder]);
    // It is for somebody else now, so it looks again.
    const { updatedAt: rev } = (await w.rows("stockShipments")).find(
      ({ _id }) => _id === own.documentId,
    )!;
    expectRefused(
      await ask(shipments.save, {
        ...{ ...wanted({ customerId }), shipmentId: own.documentId, rev },
      }),
      "SHORT",
    );
  });
  it("lets boxes too many go to anybody once the order let them go", async () => {
    const w = await runningWorld();
    const id = await w.running([w.line(w.box, 500, { [D10]: 500 })]);
    await w.byHand("SO-0001-1", { ordered: 700 });
    const own = await w.pack("SO-0001-1", 500);
    const extra = await w.pack("SO-0001-1", 200);
    await w.send(own);
    expect(
      await w.close(id, [{ line: 1, here: 200, made: "FREE" }]),
    ).toMatchObject({ status: "CLOSED" });
    const customerId = await w.customer("XYZ", "Other");
    const { documentId } = await w.floor(shipments.save, {
      buildingId: w.buildingId,
      lines: [],
      byHand: [extra],
      leavesOn: D10,
      to: { kind: "CUSTOMER", customerId, name: "" },
    });
    await w.floor(shipments.send, {
      shipmentId: documentId,
      palletIds: [extra],
      rest: "KEEP",
    });
    await w.told();
    expect((await w.read(id)).status).toBe("CLOSED");
  });
});
