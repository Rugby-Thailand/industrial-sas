/** The office plans a truck: jobs on it, in the order of its stops. */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as arrivals from "../../convex/stock/arrivals";
import * as dayChecks from "../../convex/stock/dayChecks";
import * as history from "../../convex/stock/history";
import * as jobs from "../../convex/stock/jobs";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
import * as plans from "../../convex/stock/plans";
import * as settings from "../../convex/stock/settings";
import * as shipments from "../../convex/stock/shipments";
import { expectDenied, expectRefused } from "../fixtures/domain-results";
import { planWorld } from "../fixtures/plan-world";
import {
  call,
  createStockWorld,
  expectAllowed,
  expectWritten,
} from "../fixtures/stock-world";
import { day, type Values } from "../fixtures/truck-world";

afterEach(() => void vi.useRealTimers());
const errorOf = (answer: unknown) =>
  (expectAllowed(answer) as { error?: { code: string; values: Values } }).error;

describe("Planning a truck", () => {
  it("counts what is here and what is still to be packed", async () => {
    const { world, siam, mali, plan, truckOf, told, view } = await planWorld();
    const truck = await plan([[siam], [mali]]);
    expect(await world.get(truck)).toMatchObject({
      ...{ status: "PLANNED", hasStops: true, no: 1, lines: [] },
      ...{ leavesOn: day(), number: "S-000001" },
    });
    expect(await world.get(truck)).not.toHaveProperty("unplanned");
    expect(await told(truck)).toBe("Siam 3, Mali 3");
    const { stops, pallets, on, over } = await truckOf(truck);
    expect({ pallets, on, over }).toEqual({ pallets: 6, on: 0, over: 3 });
    expect(stops[1]!.jobs[0]).toMatchObject({ pallets: 3, most: 3, coming: 2 });
    // Nothing is booked by a plan: that only happens at the truck.
    expect(await world.rows("stockShipmentPallets")).toEqual([]);
    expect((await view()).trucks).toMatchObject([
      { id: truck, no: 1, customers: [{ name: "Siam" }, { name: "Mali" }] },
    ]);
  });

  it("puts one stop before another, and takes that back", async () => {
    const world = await planWorld();
    const { siam, hana, mali, plan, save, told, undo, undoLast } = world;
    const truck = await plan([[siam], [hana], [mali]]);
    const moved = await save({ stops: [[hana], [siam], [mali]] }, truck);
    expect(await told(truck)).toBe("Hana 2, Siam 3, Mali 3");
    expect(await world.lastEntry()).toMatchObject({
      kind: "PLANNED",
      text: { key: "flows.truckPlanChanged", values: { what: "ORDER", no: 1 } },
    });
    // The same again is no change.
    const entries = (await world.book()).length;
    await save({ stops: [[hana], [siam], [mali]] }, truck);
    expect(await world.book()).toHaveLength(entries);
    // The truck itself cannot go while it has another order since.
    expectRefused(await undoLast("flows.truckPlanned"), "CHANGED_SINCE");
    expectWritten(await undo(moved));
    expect(await told(truck)).toBe("Siam 3, Hana 2, Mali 3");
    expectWritten(await undoLast("flows.truckPlanned"));
    expect((await world.world.get(truck))!.status).toBe("CANCELLED");
    expect((await world.view()).trucks).toEqual([]);
  });

  it("says by how many it does not fit, and what helps", async () => {
    const { siam, hana, mali, plan, save, truckOf, told } = await planWorld();
    const truck = await plan([[siam], [hana], [mali]], { sizeId: "4" });
    const { over, fewer, bigger, size } = await truckOf(truck);
    expect({ over, bigger: bigger!.id, size: size.id }).toEqual({
      ...{ over: 5, bigger: "6", size: "4" },
    });
    // The last stops stay behind first.
    expect(fewer).toEqual({
      pallets: 5,
      stops: [{ customerId: expect.any(String), jobs: [{ jobId: siam }] }],
    });
    await save({ sizeId: bigger!.id }, truck);
    expect(await truckOf(truck)).toMatchObject({
      ...{ over: 0, fewer: null, bigger: null },
    });
    // Only some of a job.
    await save({ stops: [[siam], [hana], [[mali, 1]]] }, truck);
    expect(await told(truck)).toBe("Siam 3, Hana 2, Mali 1");
  });

  it("shows a weight only where the app knows one", async () => {
    const { world, s, siam, plan, save, truckOf } = await planWorld();
    const truck = await plan([[siam]], { sizeId: "4" });
    expect((await truckOf(truck)).weight).toBeNull();
    const weigh = (id: (typeof s)[number], weightKg: number) =>
      world.t.run((ctx) => ctx.db.patch(id, { weightKg }));
    await weigh(s[0]!, 900);
    expect((await truckOf(truck)).weight).toEqual({ kg: 900, atLeast: true });
    await weigh(s[1]!, 800);
    await weigh(s[2]!, 700);
    const { weight, over, heavy, bigger } = await truckOf(truck);
    expect({ weight, over, heavy, bigger: bigger!.id }).toEqual({
      weight: { kg: 2_400, atLeast: false },
      ...{ over: 0, heavy: 400, bigger: "6" },
    });
    await save({ sizeId: "6" }, truck);
    expect((await truckOf(truck)).heavy).toBe(0);
  });

  it("stands where most of its pallets are, unless somebody says where", async () => {
    const own = await planWorld();
    const { world, siam, mali, plan, truckOf } = own;
    const other = world.otherBuildingId;
    // Saved from the other building, but nothing of it is there.
    const { documentId: truck } = await own.done(plans.save, {
      buildingId: other,
      set: { stops: await own.stopsOf([[siam]]) },
    });
    expect(await world.get(truck as Id<"stockShipments">)).toMatchObject({
      buildingId: world.buildingId,
    });
    const there = await plan([[mali]], { buildingId: other });
    expect(await world.get(there)).toMatchObject({ buildingId: other });
    const { stops } = await truckOf(there);
    expect(stops[0]!.jobs[0]).toMatchObject({ pallets: 3, elsewhere: 1 });
  });

  it("numbers the trucks of a day", async () => {
    const { siam, hana, mali, plan, save, view, undo } = await planWorld();
    await plan([[siam]]);
    const second = await plan([[hana]]);
    const other = await plan([[mali]], { leavesOn: day(1) });
    const list = async () =>
      (await view()).trucks.map(({ no, day }) => `${day} ${no}`);
    expect(await list()).toEqual([`${day()} 1`, `${day()} 2`, `${day(1)} 1`]);
    const moved = await save({ leavesOn: day() }, other);
    expect(await list()).toEqual([`${day()} 1`, `${day()} 2`, `${day()} 3`]);
    await save({ leavesOn: day(1) }, second);
    // Its number of that day is taken by now.
    expectWritten(await undo(moved));
    expect(await list()).toEqual([`${day()} 1`, `${day(1)} 1`, `${day(1)} 2`]);
  });

  it("lets only one of two people change what both looked at", async () => {
    const { siam, hana, mali, plan, saving, truckOf, told } = await planWorld();
    const truck = await plan([[siam], [hana]]);
    const { rev } = await truckOf(truck);
    expectWritten(await saving({ stops: [[hana], [siam]] }, truck, rev));
    const late = await saving({ stops: [[siam], [hana], [mali]] }, truck, rev);
    expect(errorOf(late)).toMatchObject({
      code: "PLAN_CHANGED_MEANWHILE",
      values: { number: "S-000001" },
    });
    expect(await told(truck)).toBe("Hana 2, Siam 3");
  });

  it("shares one job between two trucks, but no pallet twice", async () => {
    const { siam, hana, plan, save, saving, told, read } = await planWorld();
    const first = await plan([[siam], [hana]]);
    expect(errorOf(await saving({ stops: [[siam]] }))).toMatchObject({
      code: "JOB_ON_OTHER_TRUCK",
      values: { job: "FO-1", no: 1, day: day() },
    });
    const free = async () =>
      (
        await read<{
          jobs: { number: string; pallets: number; truck: Values }[];
        }>(plans.jobs)
      ).jobs.find(({ number }) => number === "FO-1");
    expect(await free()).toMatchObject({ pallets: 0, truck: { no: 1 } });
    await save({ stops: [[[siam, 2]], [hana]] }, first);
    expect(await free()).toMatchObject({ pallets: 1 });
    const second = await plan([[siam]]);
    expect([await told(first), await told(second)]).toEqual([
      "Siam 2, Hana 2",
      "Siam 1",
    ]);
    // Three and "the rest" would be more than there are.
    expect(
      errorOf(await saving({ stops: [[[siam, 3]], [hana]] }, first))!.code,
    ).toBe("JOB_ON_OTHER_TRUCK");
  });

  it("refuses what cannot be planned", async () => {
    const own = await planWorld();
    const { siam, hana, mali, newJob, plan, saving, world, done } = own;
    const codeOf = async (...args: Parameters<typeof saving>) =>
      errorOf(await saving(...args))?.code;
    expect(await codeOf({})).toBe("NOTHING_CHOSEN");
    expect(await codeOf({ stops: [[siam]], leavesOn: day(-1) })).toBe(
      "DATE_IN_THE_PAST",
    );
    expect(await codeOf({ stops: [[siam]], leavesOn: "2569-01-01" })).toBe(
      "DATE_INVALID",
    );
    expect(await codeOf({ stops: [[siam]], sizeId: "18" })).toBe(
      "TRUCK_SIZE_GONE",
    );
    expect(await codeOf({ stops: [[siam, siam]] })).toBe(
      "PLAN_CHANGED_MEANWHILE",
    );
    // Of two customers in one stop.
    expect(await codeOf({ stops: [[siam, hana]] })).toBe("CHANGED_MEANWHILE");
    const large = await newJob("FO-9", "Large", {
      ...{ ordered: 5_100, perPallet: 100 },
    });
    expect(errorOf(await saving({ stops: [[large]] }))).toMatchObject({
      ...{ code: "PLAN_TOO_BIG", values: { pallets: 51, most: 50 } },
    });
    await plan([[[large, 50]]]);
    const closed = await newJob("FO-8", "Closed");
    await done(jobs.finish, {
      jobId: closed,
      rev: (await world.get(closed))!.updatedAt,
    });
    expect(await codeOf({ stops: [[closed]] })).toBe("JOB_CLOSED_FOR_PLAN");
    const many = [];
    for (let i = 0; i < 21; i++) many.push(await newJob(`M-${i}`, `M${i}`));
    expect(await codeOf({ stops: many.map((id) => [id]) })).toBe(
      "TOO_MANY_STOPS",
    );
    expect(await codeOf({ stops: [Array(61).fill(mali)] })).toBe(
      "TOO_MANY_PLAN_JOBS",
    );
  });

  it("is cancelled only while nothing is on it", async () => {
    const own = await planWorld();
    const { world, siam, s, plan, putting, ask, done, undoLast, told } = own;
    const truck = await plan([[siam]]);
    const cancel = async () =>
      ask(plans.cancel, {
        shipmentId: truck,
        rev: (await world.get(truck))!.updatedAt,
      });
    expectWritten(await putting([s[0]!], { shipmentId: truck }));
    expectRefused(await cancel(), "TRUCK_HAS_PALLETS");
    await done(loads.takeOff, { shipmentId: truck, palletIds: [s[0]] });
    // One with stops waits for its pallets again.
    expect((await world.get(truck))!.status).toBe("PLANNED");
    expectWritten(await cancel());
    expectRefused(
      await putting([s[0]!], { shipmentId: truck }),
      "SHIPMENT_CANCELLED",
    );
    expectWritten(await undoLast("flows.truckPlanCancelled"));
    expect(await told(truck)).toBe("Siam 3");
  });
});

describe("A job that changes", () => {
  it("leaves its truck when its day moves, and says so once", async () => {
    const own = await planWorld();
    const { siam, hana, mali, plan, changeJob, told, truckOf, view } = own;
    const truck = await plan([[siam], [hana], [mali]]);
    const { rev } = await truckOf(truck);
    await changeJob(hana, { deliveryOn: day(2) });
    expect(await told(truck)).toBe("Siam 3, Mali 3");
    expect((await truckOf(truck)).moved).toMatchObject([
      { number: "FO-2", why: "DAY", customer: "Hana", day: day(2) },
    ]);
    expect((await view()).trucks[0]!.moved).toBe(1);
    expect(await own.lastEntry()).toMatchObject({
      text: {
        key: "flows.planJobOff",
        values: { number: "S-000001", jobs: "FO-2", why: "DAY", count: 1 },
      },
    });
    // The app did that, so the change of the job is the one to undo.
    expect(errorOf(await own.undoLast("flows.planJobOff"))).toMatchObject({
      code: "FOLLOWED",
    });
    // Whoever had the plan open looks again before saving.
    expect(
      errorOf(await own.saving({ stops: [[siam], [hana]] }, truck, rev))!.code,
    ).toBe("PLAN_CHANGED_MEANWHILE");
    await own.done(plans.seen, { shipmentId: truck });
    expect((await truckOf(truck)).moved).toEqual([]);

    // The day goes back: it stands where it stood.
    await changeJob(hana, { deliveryOn: day() });
    expect(await told(truck)).toBe("Siam 3, Hana 2, Mali 3");
    expect((await own.lastEntry()).text.key).toBe("flows.planJobBack");
  });

  it("comes along when the truck moves to the same day", async () => {
    const own = await planWorld();
    const { siam, hana, plan, save, changeJob, told, undo } = own;
    const truck = await plan([[siam], [hana]]);
    await changeJob(siam, { deliveryOn: day(1) });
    expect(await told(truck)).toBe("Hana 2");
    const moved = await save({ leavesOn: day(1) }, truck);
    expect(await told(truck)).toBe("Siam 3, Hana 2");
    // Hana goes with it as planned, though it was due before.
    expectWritten(await undo(moved));
    expect(await told(truck)).toBe("Hana 2");
  });

  it("goes along with the day it has when the truck moves", async () => {
    const { siam, hana, plan, save, changeJob, told, truckOf } =
      await planWorld();
    const truck = await plan([[siam], [hana]], { leavesOn: day(1) });
    // To the day of the truck: it stays. Then the truck goes a day later.
    await changeJob(hana, { deliveryOn: day(1) });
    await save({ leavesOn: day(2) }, truck);
    expect(await told(truck)).toBe("Siam 3, Hana 2");
    // Something else about the job does not take it off.
    await changeJob(hana, { ordered: 700 });
    expect(await told(truck)).toBe("Siam 3, Hana 2");
    await changeJob(hana, { deliveryOn: day() });
    expect((await truckOf(truck)).moved).toMatchObject([{ why: "DAY" }]);
  });

  it("stays off when another truck has it by then", async () => {
    const { siam, hana, plan, changeJob, told } = await planWorld();
    const truck = await plan([[siam], [hana]]);
    await changeJob(hana, { deliveryOn: day(1) });
    const other = await plan([[hana]], { leavesOn: day(1) });
    await changeJob(hana, { deliveryOn: day() });
    // The other one was planned for the day before.
    expect(await told(other)).toBe("");
    expect(await told(truck)).toBe("Siam 3, Hana 2");
    await changeJob(hana, { deliveryOn: day(1) });
    expect([await told(truck), await told(other)]).toEqual([
      "Siam 3",
      "Hana 2",
    ]);
  });

  it("leaves when it is cancelled, done, or for another customer", async () => {
    const own = await planWorld();
    const { world, siam, hana, mali, newJob, plan, changeJob, done } = own;
    const empty = await newJob("FO-4", "Empty");
    const truck = await plan([[siam], [hana], [mali], [empty]]);
    const why = async () =>
      (await own.truckOf(truck)).moved.map(({ number, why }) => [number, why]);
    await done(jobs.finish, {
      jobId: empty,
      rev: (await world.get(empty))!.updatedAt,
    });
    expect(await why()).toEqual([["FO-4", "CANCELLED"]]);
    // All of Siam leaves with a truck nobody planned.
    const other = await own.put(own.s, { anyway: ["ON_A_PLAN"] });
    await own.goes(other);
    expect(await why()).toEqual([
      ["FO-1", "DONE"],
      ["FO-4", "CANCELLED"],
    ]);
    const { customerId } = (await world.get(siam))!;
    await changeJob(mali, { customerId });
    expect(await own.told(truck)).toBe("Hana 2");
    // That truck comes back, and Siam is on the plan again.
    expectWritten(await own.back(other));
    expect(await why()).toEqual([
      ["FO-3", "CUSTOMER"],
      ["FO-4", "CANCELLED"],
    ]);
    expect((await own.lastEntry()).text.key).toBe("flows.planJobBack");
  });

  it("keeps a truck from leaving while its pallets are still on it", async () => {
    const own = await planWorld();
    const { siam, hana, s, h, plan, putting, leave, changeJob, screen } = own;
    const truck = await plan([[siam], [hana]]);
    expectWritten(await putting([...h, ...s], { shipmentId: truck }));
    await changeJob(hana, { deliveryOn: day(3) });
    expect((await screen(truck)).stopped).toMatchObject(
      h.map((id) => ({ id, off: true, reason: "" })),
    );
    expect(errorOf(await leave(truck))).toMatchObject({
      code: "NOT_THIS_TRUCK",
      values: { customer: "Hana", no: 1 },
    });
    await own.done(loads.takeOff, { shipmentId: truck, palletIds: h });
    await own.goes(truck);
    expect(await own.sendings()).toMatchObject([{ to: "Siam" }]);
  });
});

describe("Loading a planned truck", () => {
  it("shows the last stop first, and leaves in the order of the stops", async () => {
    const own = await planWorld({ plan: "skip", order: "must" });
    const { siam, hana, mali, s, h, m, plan, put, screen, sums } = own;
    const truck = await plan([[siam], [hana], [[mali, 1]]]);
    const shown = async () =>
      (await screen(truck)).rows.map((row) => ({
        ...{ name: row.customer!.name, on: row.pallets.map((p) => p.state) },
        ...{ stop: (row as unknown as Values).stop },
      }));
    expect(await shown()).toEqual([
      { name: "Mali", stop: 3, on: ["free"] },
      { name: "Hana", stop: 2, on: ["free", "free"] },
      { name: "Siam", stop: 1, on: ["free", "free", "free"] },
    ]);
    for (const palletIds of [m, h, s])
      await put(palletIds, { shipmentId: truck });
    expect(await screen(truck)).toMatchObject({
      ...{ load: { status: "LOADING" }, planning: "skip", stopped: [] },
      plan: { no: 1, pallets: 6, on: 6, order: "must", size: { id: "4" } },
    });
    await own.goes(truck);
    expect((await own.sendings()).map(({ to }) => to)).toEqual([
      ...["Siam", "Hana", "Mali"],
    ]);
    expect((await own.lastEntry()).party).toBe("Siam, Hana, Mali");
    expect(await sums(siam)).toMatchObject({ here: 0, status: "CLOSED" });
  });

  it("stops a pallet of another truck", async () => {
    const own = await planWorld();
    const { siam, hana, mali, s, h, m, plan, scan, putting, pack } = own;
    const truck = await plan([[siam], [[mali, 1]]]);
    await plan([[hana]]);
    expect(errorOf(await scan(truck, h[0]!))).toMatchObject({
      code: "NOT_THIS_TRUCK",
      values: { no: 1, customer: "Hana" },
    });
    // Not even when somebody says yes to everything.
    const anyway = ["SAME_COLOUR", "OTHER_DAY", "TOO_EARLY", "ON_A_PLAN"];
    expectRefused(await scan(truck, h[0]!, { anyway }), "NOT_THIS_TRUCK");
    // More of a job than was planned is for another truck as well.
    expectWritten(await scan(truck, m[0]!));
    const extra = await pack(mali, 400);
    expect(errorOf(await scan(truck, extra))).toMatchObject({
      ...{ code: "JOB_IS_ON", values: { job: "FO-3", pallets: 1 } },
    });
    // It is on already: a second scan does no harm.
    expectWritten(await scan(truck, m[0]!));
    // Of several, those that may go on do.
    const some = await putting([h[0]!, ...s], { shipmentId: truck });
    expect(expectAllowed(some)).toMatchObject({ skipped: 1 });
  });

  it("says too early, and lets somebody go on only when that is allowed", async () => {
    const own = await planWorld({ plan: "skip", order: "skip" });
    const { siam, hana, s, h, plan, scan, steps, hold, putting } = own;
    const truck = await plan([[siam], [hana]]);
    const early = {
      code: "TOO_EARLY",
      values: { other: "Hana", customer: "Siam", stop: 1, pallets: 2, must: 0 },
    };
    expect(errorOf(await scan(truck, s[0]!))).toMatchObject(early);
    expectWritten(await scan(truck, s[0]!, { anyway: ["TOO_EARLY"] }));
    await steps({ order: "must" });
    expect(
      errorOf(await scan(truck, s[1]!, { anyway: ["TOO_EARLY"] })),
    ).toMatchObject({ ...early, values: { ...early.values, must: 1 } });
    // Nobody waits for a pallet that may not leave.
    await hold([h[0]!]);
    expect(errorOf(await scan(truck, s[1]!))).toMatchObject({
      values: { pallets: 1 },
    });
    // All that go on with one tap are looked at together.
    expectWritten(await putting([h[1]!, s[1]!], { shipmentId: truck }));
    expectWritten(await scan(truck, s[2]!));
    await steps({ order: "off" });
  });

  it("takes only planned trucks when that is a must", async () => {
    const own = await planWorld();
    const { siam, s, h, plan, scan, put, steps, leave } = own;
    const loose = await put([h[0]!]);
    await steps({ plan: "must" });
    expectRefused(await scan(undefined, s[0]!), "PLAN_FIRST");
    expectRefused(await scan(loose, s[0]!), "PLAN_FIRST");
    // What is on it already is no news, and it may still leave.
    expectWritten(await scan(loose, h[0]!));
    expectWritten(await leave(loose));
    const truck = await plan([[siam]]);
    expectWritten(await scan(truck, s[0]!));
  });

  it("stands beside trucks without a plan and planned shipments", async () => {
    const own = await planWorld();
    const { world, siam, s, h, m, plan, put, scan, open } = own;
    const { buildingId, warehouseId, read, ask } = own;
    const truck = await plan([[siam]]);
    // Goods without a job, planned on the storage map.
    const loose = await world.pallet({ at: ["A02", 0, 0] });
    const shipment = expectWritten(
      await ask(shipments.save, {
        buildingId,
        to: { kind: "CUSTOMER", name: "Old way" },
        leavesOn: day(),
        lines: [],
        byHand: [loose],
      }),
    );
    const list = await read<{ items: { id: string }[] }>(shipments.list, {
      ...{ buildingId, status: "PLANNED" },
    });
    expect(list.items.map(({ id }) => id)).toEqual([shipment]);
    expect((await own.view()).trucks.map(({ id }) => id)).toEqual([truck]);
    expect((await open()).planned).toMatchObject([
      { id: truck, no: 1, customers: [{ name: "Siam" }] },
    ]);
    expect((await world.get(loose))!.shipmentId).toBe(shipment);

    // A truck nobody planned asks before it takes what another one waits for.
    expect(errorOf(await scan(undefined, s[0]!))).toMatchObject({
      ...{ code: "ON_A_PLAN", values: { job: "FO-1", no: 1 } },
    });
    const other = await put(h);
    await put([s[0]!], { shipmentId: other, anyway: ["ON_A_PLAN"] });
    expect(await own.told(truck)).toBe("Siam 2");
    await put(m, { shipmentId: other });
    expectRefused(await scan(truck, s[0]!), "PALLET_ON_OTHER_TRUCK");
    await own.goes(other);
    expect((await open()).left).toMatchObject([{ id: other, pallets: 4 }]);
    // Each keeps its own page.
    expectRefused(
      await ask(shipments.cancel, { warehouseId, shipmentId: truck }),
      "SHIPMENT_HAS_STOPS",
    );
    expect(
      await call(world, plans.screen, {
        ...{ warehouseId, shipmentId: shipment, today: day() },
      }),
    ).toMatchObject({ value: { truck: null, gone: true, over: null } });
  });

  it("sends a part of a pallet, and undoes the truck with its plan", async () => {
    const own = await planWorld();
    const { world, siam, hana, s, h, plan, putting, back, told, sums } = own;
    const truck = await plan([[siam], [hana]]);
    expectWritten(await putting([s[0]!], { shipmentId: truck, pieces: 150 }));
    expectWritten(await putting(h, { shipmentId: truck }));
    await own.goes(truck);
    expect(await sums(siam)).toMatchObject({ here: 850, left: 150 });
    // Meanwhile the office plans what stayed here, and Hana goes on a new day.
    const next = await plan([[siam]]);
    expect(await told(next)).toBe("Siam 3");
    expectWritten(await back(truck));
    expect(await world.get(truck)).toMatchObject({ status: "LOADING", no: 1 });
    expect(await sums(siam)).toMatchObject({ here: 1_000, left: 0 });
    // It has what is on it, and the other truck the rest.
    expect([await told(truck), await told(next)]).toEqual([
      "Siam 1, Hana 2",
      "Siam 2",
    ]);
    await own.goes(truck);
    expect(await sums(hana)).toMatchObject({ status: "CLOSED" });
  });

  it("lets a pallet that jobs share go with the first of their trucks", async () => {
    const own = await planWorld();
    const { world, buildingId, newJob, plan, scan, told, done } = own;
    const one = await newJob("SH-1", "Shared", { ordered: 400 });
    const { customerId } = (await world.get(one))!;
    const two = await newJob("SH-2", "Shared", { ordered: 600, customerId });
    const answer = await done(packing.full, {
      ...{ jobId: one, buildingId, pieces: 200 },
      also: [{ jobId: two, pieces: 200 }],
    });
    const [both] = answer.palletIds as string[];
    const first = await plan([[one]]);
    const second = await plan([[two]]);
    // Each of them counts it, as either may come first.
    expect([await told(first), await told(second)]).toEqual([
      ...["Shared 2", "Shared 2"],
    ]);
    expectWritten(await scan(second, both!));
    expect([await told(first), await told(second)]).toEqual([
      ...["Shared 1", "Shared 2"],
    ]);
    expectRefused(await scan(first, both!), "PALLET_ON_OTHER_TRUCK");
    await own.goes(second);
    expect(await told(first)).toBe("Shared 1");
  });

  it("does not take a pallet on which its job has no pieces left", async () => {
    const own = await planWorld();
    const { world, done, newJob, plan, scan, buildingId } = own;
    const one = await newJob("SH-1", "Shared", { ordered: 400 });
    const { customerId } = (await world.get(one))!;
    const two = await newJob("SH-2", "Shared", { ordered: 600, customerId });
    const answer = await done(packing.full, {
      ...{ jobId: one, buildingId, pieces: 200 },
      also: [{ jobId: two, pieces: 200 }],
    });
    const [both] = answer.palletIds as Id<"finishedGoodsPallets">[];
    const first = await plan([[one]]);
    // A count found that all of it is of the second job.
    await done(packing.change, {
      palletId: both!,
      rev: (await world.get(both!))!.updatedAt,
      pieces: 200,
      jobs: [
        { jobId: one, pieces: 0 },
        { jobId: two, pieces: 200 },
      ],
    });
    expect((await world.get(both!))!.jobs).toMatchObject([
      { jobId: one, pieces: 0 },
      { jobId: two, pieces: 200 },
    ]);
    expectRefused(await scan(first, both!), "NOT_THIS_TRUCK");
    // Nor does a truck without a plan ask about the truck of that job.
    expectWritten(await scan(undefined, both!));
  });
});

describe("The evening question", () => {
  it("tells what has left already, so no rule of a plan refuses it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-28T18:00:00+07:00"));
    const own = await planWorld({ plan: "must", order: "must", scan: "must" });
    const { siam, hana, mali, s, h, m, plan, putting, read, ask } = own;
    const { buildingId } = own;
    const truck = await plan([[siam], [hana]]);
    const other = await plan([[mali]]);
    expectWritten(await putting(h, { shipmentId: truck }));
    const at = { buildingId, at: "2026-12-28 18" };
    const { trucks, customers } = await read<{
      trucks: Values[];
      customers: { palletIds: string[] }[];
    }>(dayChecks.question, at);
    expect(trucks).toMatchObject([{ id: truck, blocked: null, pallets: 2 }]);
    expect(customers.flatMap(({ palletIds }) => palletIds).sort()).toEqual(
      [...s, ...m].sort(),
    );
    // The truck left with one stop only, and Siam and Mali went with others.
    expectWritten(
      await ask(dayChecks.answer, {
        ...{ buildingId, day: "2026-12-28" },
        ...{ truckIds: [truck], palletIds: [...s, ...m] },
      }),
    );
    expect((await own.sendings()).map(({ to }) => to)).toEqual([
      ...["Hana", "Siam", "Mali"],
    ]);
    // What of Mali is still to be packed stays on its truck.
    expect(await own.told(other)).toBe("Mali 2");
    expectWritten(
      await ask(dayChecks.reopen, { buildingId, day: "2026-12-28" }),
    );
    expect(await own.told(truck)).toBe("Siam 3, Hana 2");
    expect(await own.told(other)).toBe("Mali 3");
  });

  it("also knows that it left with a job that is not on its plan any more", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-28T18:00:00+07:00"));
    const own = await planWorld();
    const { siam, hana, h, plan, putting, changeJob, buildingId } = own;
    const truck = await plan([[siam], [hana]]);
    expectWritten(await putting(h, { shipmentId: truck }));
    await changeJob(hana, { deliveryOn: day(4) });
    expectRefused(await own.leave(truck), "NOT_THIS_TRUCK");
    expect(
      await own.read(dayChecks.question, { buildingId, at: "x" }),
    ).toMatchObject({ trucks: [{ id: truck, blocked: null }] });
    expectWritten(
      await own.ask(dayChecks.answer, {
        ...{ buildingId, day: "2026-12-28", truckIds: [truck], palletIds: [] },
      }),
    );
    expect(await own.sendings()).toMatchObject([{ to: "Hana" }]);
  });
});

describe("Undo around a plan", () => {
  it("does not take off a job whose pallets are on the truck since", async () => {
    const own = await planWorld();
    const { siam, hana, h, plan, save, scan, undo, undoLast, told } = own;
    const truck = await plan([[siam]]);
    const added = await save({ stops: [[siam], [hana]] }, truck);
    expectWritten(await scan(truck, h[0]!));
    expectRefused(await undo(added), "CHANGED_SINCE");
    await own.done(loads.takeOff, { shipmentId: truck, palletIds: [h[0]] });
    expectWritten(await undo(added));
    expect(await told(truck)).toBe("Siam 3");
    expectWritten(await undoLast("flows.truckPlanned"));
  });

  it("does not give one job to two trucks", async () => {
    const { siam, hana, plan, save, undo, told } = await planWorld();
    const truck = await plan([[siam], [hana]]);
    const less = await save({ stops: [[siam]] }, truck);
    const other = await plan([[hana]]);
    expectRefused(await undo(less), "CHANGED_SINCE");
    expect(await told(other)).toBe("Hana 2");
  });

  it("puts a job back when the pallet that ended it is undone", async () => {
    const own = await planWorld();
    const { world, siam, hana, s, plan, told, put, goes, ask } = own;
    const truck = await plan([[siam], [hana]]);
    const other = await put(s, { anyway: ["ON_A_PLAN"] });
    await goes(other);
    expect(await told(truck)).toBe("Hana 2");
    const entry = (await world.rows("stockHistory")).find(
      ({ text }) => text.key === "flows.truckLeft",
    )!;
    expectWritten(await ask(history.undo, { historyId: entry._id }));
    // They are still on the other truck, so nothing of it is free.
    expect(await told(truck)).toBe("Siam 0, Hana 2");
    await own.done(loads.takeOff, { shipmentId: other, palletIds: s });
    expect(await told(truck)).toBe("Siam 3, Hana 2");
  });
});

describe("Who may plan", () => {
  it("needs the right to plan, and stays in its own warehouse", async () => {
    const own = await planWorld();
    const { world, siam, stopsOf, buildingId } = own;
    const viewer = await createStockWorld({ role: "SUPERVISOR" });
    const as = (fn: unknown, args: Values) =>
      call(viewer, fn, {
        warehouseId: viewer.warehouseId,
        requestId: `viewer-${Object.keys(args).join()}`,
        ...args,
      });
    expectDenied(
      await as(plans.save, {
        ...{ buildingId: viewer.buildingId, set: { stops: [] } },
      }),
    );
    // Another organisation does not get as far as a truck.
    await expect(
      call(world, plans.save, {
        ...{ warehouseId: world.warehouses.alphaB, buildingId },
        ...{ requestId: "other-org", set: { stops: await stopsOf([[siam]]) } },
      }),
    ).rejects.toThrow("WAREHOUSE_UNKNOWN");
  });

  it("knows only the trucks and jobs of its own warehouse", async () => {
    const own = await planWorld();
    const { world, siam, plan, stopsOf, ask } = own;
    const truck = await plan([[siam]]);
    const warehouseId = world.warehouses.bravoA;
    const buildingId = await world.t.run(async (ctx) => {
      const { _id, _creationTime, ...building } = (await ctx.db.get(
        own.buildingId,
      ))!;
      for (const { _id } of await ctx.db.query("memberships").collect())
        await ctx.db.patch(_id, { scopeMode: "ORG_WIDE" });
      return ctx.db.insert("storageBuildings", { ...building, warehouseId });
    });
    const second = { warehouseId, buildingId };
    expectWritten(
      await ask(settings.save, { ...second, set: { flow: { plan: "skip" } } }),
    );
    const { updatedAt: rev } = (await world.get(truck))!;
    const on = { warehouseId: second.warehouseId, shipmentId: truck };
    expectRefused(
      await ask(plans.save, {
        ...second,
        set: { stops: await stopsOf([[siam]]) },
      }),
      "JOB_NOT_FOUND",
    );
    expectRefused(
      await ask(plans.save, { ...second, ...on, rev, set: { stops: [] } }),
      "LOAD_NOT_FOUND",
    );
    expectRefused(await ask(plans.cancel, { ...on, rev }), "LOAD_NOT_FOUND");
    expectRefused(await ask(plans.seen, on), "LOAD_NOT_FOUND");
    expect(
      await call(world, plans.screen, { ...on, today: day() }),
    ).toMatchObject({ value: { trucks: [], truck: null, gone: true } });
    expect((await world.get(truck))!.updatedAt).toBe(rev);
  });
});

describe("A planned truck at its customers", () => {
  const arriving = async () => {
    const own = await planWorld({ plan: "skip", arrive: "must" });
    const { siam, hana, s, h, plan, scan } = own;
    const truck = await plan([[siam], [hana]]);
    for (const id of [...h, ...s]) expectWritten(await scan(truck, id));
    await own.goes(truck);
    const page = await own.read<{
      sendings: readonly { id: string; customer: { name: string } }[];
    }>(arrivals.truck, { shipmentId: truck, today: undefined });
    const say = (at: number, notAll: readonly object[] = []) =>
      own.ask(arrivals.confirm, {
        ...{ dispatchId: page.sendings[at]!.id, notAll },
      });
    return { ...own, truck, page, say };
  };

  it("asks for them in the order of its stops", async () => {
    const { page } = await arriving();
    expect(page.sendings.map(({ customer }) => customer.name)).toEqual([
      ...["Siam", "Hana"],
    ]);
  });

  it("makes a pallet that was not taken ready for the next plan", async () => {
    const own = await arriving();
    const { world, siam, s, say, plan, view, told, scan } = own;
    const planned = async () =>
      ((await own.read<{ jobs: { id: string }[] }>(plans.jobs)).jobs ?? []).map(
        ({ id }) => id,
      );
    expect((await world.get(siam))!.status).toBe("CLOSED");
    expect(await planned()).not.toContain(siam);
    expectWritten(
      await say(0, [{ palletId: s[0]!, arrived: 0, back: "DAMAGED" }]),
    );
    expect(await world.get(siam)).toMatchObject({
      ...{ status: "OPEN", here: 400, left: 600, palletsHere: 1 },
    });
    expect(await planned()).toContain(siam);
    const next = await plan([[siam]]);
    expect(await told(next)).toBe("Siam 1");
    // It waits until somebody looked at it.
    expectRefused(await scan(next, s[0]!), "PALLET_ON_HOLD");
    // Taken back, all of it left again, so the new plan has nothing to load.
    expectWritten(
      await own.ask(arrivals.takeBack, {
        dispatchId: own.page.sendings[0]!.id,
      }),
    );
    expect((await world.get(siam))!.status).toBe("CLOSED");
    expect((await view(next)).truck!.moved).toMatchObject([{ why: "DONE" }]);
  });

  it("makes sure that every pallet of one customer is scanned", async () => {
    const own = await planWorld({ plan: "skip" });
    const { world, siam, hana, s, h, plan, putting, leave, screen } = own;
    const { customerId } = (await world.get(siam))!;
    await own.done(settings.saveCustomer, { customerId, set: { scan: true } });
    const truck = await plan([[siam], [hana]]);
    expectWritten(await putting(h, { shipmentId: truck }));
    expectWritten(await putting(s, { shipmentId: truck }));
    expect((await screen(truck)).rows).toMatchObject([
      { customer: { name: "Hana" }, scans: false },
      { customer: { name: "Siam" }, scans: true },
    ]);
    expect(errorOf(await leave(truck))).toMatchObject({
      ...{ code: "SCAN_THE_TRUCK", values: { pallets: 3 } },
    });
    for (const id of s)
      expectWritten(await putting([id], { shipmentId: truck, scanned: true }));
    expectWritten(await leave(truck));
  });
});

describe("With both steps off", () => {
  it("nothing of today is different", async () => {
    const own = await planWorld({});
    const { world, siam, h, s, saving, scan, screen, open, sendings } = own;
    expectRefused(await saving({ stops: [[siam]] }), "PLANNING_OFF");
    const truck = expectWritten(await scan(undefined, s[0]!));
    expectWritten(await scan(truck, h[0]!));
    expect(await screen(truck)).toMatchObject({ plan: null, planning: "off" });
    expect(await open()).toMatchObject({
      ...{ planned: [], planning: "off", filling: [{ id: truck, no: null }] },
    });
    const row = (await world.rows("stockShipments"))[0]!;
    expect(row).not.toHaveProperty("stops");
    expect(row).not.toHaveProperty("hasStops");
    await own.goes(truck);
    expect((await sendings()).map(({ to }) => to)).toEqual(["Siam", "Hana"]);
    expect(await own.book()).not.toContain("flows.planJobOff");
  });

  it("a truck that was planned before is filled like any other", async () => {
    const own = await planWorld({ plan: "must", order: "must" });
    const { siam, hana, s, h, m, plan, scan, steps, open, screen } = own;
    const truck = await plan([[siam], [hana]]);
    expectRefused(await scan(truck, s[0]!), "TOO_EARLY");
    expectWritten(await scan(truck, h[0]!));
    await steps({ plan: "off" });
    expectWritten(await scan(truck, s[0]!));
    expectWritten(await scan(truck, m[0]!));
    expect(await screen(truck)).toMatchObject({ plan: null, stopped: [] });
    expect((await open()).filling).toMatchObject([{ id: truck, pallets: 3 }]);
    await own.goes(truck);
    expect((await own.sendings()).map(({ to }) => to)).toEqual([
      ...["Siam", "Hana", "Mali"],
    ]);
  });
});
