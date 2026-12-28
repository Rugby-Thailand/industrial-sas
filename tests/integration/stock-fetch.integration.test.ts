/** The storekeeper fetches the goods of the next truck to the waiting area. */
import { afterEach, describe, expect, it, vi } from "vitest";

import * as fetching from "../../convex/stock/fetching";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
import * as plans from "../../convex/stock/plans";
import * as problems from "../../convex/stock/problems";
import * as settings from "../../convex/stock/settings";
import {
  expectAllowed,
  expectDenied,
  expectRefused,
  expectWritten,
} from "../fixtures/domain-results";
import { fetchWorld } from "../fixtures/fetch-world";
import { call, createStockWorld } from "../fixtures/stock-world";
import {
  day,
  type LoadId,
  type PalletId,
  type Values,
} from "../fixtures/truck-world";

afterEach(() => void vi.useRealTimers());

/** A planned truck with Siam first and Hana second. */
async function planned(...options: Parameters<typeof fetchWorld>) {
  const own = await fetchWorld(...options);
  const truck = await own.plan([[own.siam], [own.hana]]);
  return { ...own, truck };
}

describe("Fetching for a planned truck", () => {
  it("fills the waiting area and sends what is over onto the truck", async () => {
    const own = await planned();
    const { world, s, h, truck, screen, fetch, standsOn } = own;
    const before = await screen(truck);
    expect(before).toMatchObject({
      ...{ kind: "ready", places: 3, fetched: 0, total: 5 },
    });
    // The first stop first: it stands deepest and goes in last.
    expect(before.list.map(({ stop }) => stop)).toEqual([1, 1, 1, 2, 2]);
    expect(before.list.map(({ straight }) => straight)).toEqual([
      ...[false, false, false, true, true],
    ]);
    const order = before.list.map(({ id }) => id);
    for (const id of order) await fetch(id, truck, { scanned: true });
    for (const id of s) expect(await standsOn(id)).toBe("OUT");
    for (const id of h) expect((await world.get(id))!.shipmentId).toBe(truck);
    expect(await screen(truck)).toMatchObject({
      ...{ fetched: 5, total: 5, list: [] },
      onTruck: [{}, {}],
    });
    // Fetched is not loaded: nothing is booked for those at the door.
    for (const id of s)
      expect(await world.get(id)).toMatchObject({
        status: "STORED",
        fetched: { truckId: truck },
      });
    expect(await world.get(s[0]!)).not.toHaveProperty("shipmentId");
    const rows = (await own.loading(truck)).rows;
    const atDoor = rows
      .flatMap(({ pallets }) => pallets)
      .filter(({ id }) => s.includes(id));
    expect(atDoor).toMatchObject([
      ...[{ waits: true, place: "" }, { waits: true }, { waits: true }],
    ]);
    // What goes on the truck gives its place at the door back.
    await own.put(s, { shipmentId: truck, scanned: true });
    for (const id of s) {
      expect(await standsOn(id)).toBeNull();
      expect(await world.get(id)).not.toHaveProperty("fetched");
    }
    expect((await screen(truck)).waiting).toEqual([]);
    await own.goes(truck);
    expect((await world.get(truck))!.status).toBe("SENT");
  });

  it("serves two forklifts at once, in any order", async () => {
    const { s, h, truck, screen, fetch, request } = await planned();
    // The last one of the list first.
    await fetch(h[1]!, truck);
    const rest = await screen(truck);
    expect(rest.fetched).toBe(1);
    expect(rest.list.map(({ id }) => id)).not.toContain(h[1]);
    expectRefused(await request(h[1]!, truck), "FETCHED_ALREADY");
    await fetch(s[2]!, truck);
    await fetch(s[1]!, truck);
    await fetch(s[0]!, truck);
    expectRefused(await request(s[0]!, truck), "ON_TRUCK_ALREADY");
    const error = (
      expectAllowed(await request(s[0]!, truck)) as {
        error: { values: Values };
      }
    ).error;
    expect(error.values).toMatchObject({
      by: expect.any(String),
      time: expect.stringMatching(/^\d\d:\d\d$/),
    });
  });

  it("is in the history and can be taken back", async () => {
    const own = await planned();
    const { s, h, truck, world, fetch, standsOn, undo, screen } = own;
    const answer = await fetch(s[2]!, truck);
    expect(await own.lastEntry()).toMatchObject({
      kind: "MOVED",
      text: { key: "flows.fetched", values: { place: "OUT" } },
    });
    expectWritten(await undo(answer));
    expect(await standsOn(s[2]!)).toBe("A01");
    expect(await world.get(s[2]!)).not.toHaveProperty("fetched");
    expect((await screen(truck)).fetched).toBe(0);
    for (const id of [s[2]!, s[1]!, s[0]!]) await fetch(id, truck);
    await fetch(h[1]!, truck);
    // Straight onto the truck: it is taken off as every pallet is.
    await own.done(loads.takeOff, { shipmentId: truck, palletIds: [h[1]] });
    expect((await world.get(h[1]!))!.shipmentId).toBeUndefined();
  });

  it("says what stands on it, of this truck or of nobody", async () => {
    const { s, truck, screen, request, fetch } = await planned();
    const { list } = await screen(truck);
    const under = list.find(({ id }) => id === s[0])!;
    expect(under.under).toBeGreaterThan(0);
    expect(under.behind.every(({ ofTruck }) => ofTruck)).toBe(true);
    expectRefused(await request(s[0]!, truck), "PALLET_ON_TOP");
    for (const { id } of [...under.behind, under]) await fetch(id, truck);
    expect((await screen(truck)).fetched).toBe(under.behind.length + 1);
  });

  it("offers another pallet when one is not there", async () => {
    const own = await fetchWorld();
    const { world, s, siam, buildingId, plan, screen } = own;
    const truck = await plan([[[siam, 2]]]);
    const { list } = await screen(truck);
    expect(list).toHaveLength(2);
    const lost = list[0]!;
    const other = s.find((id) => !list.some((one) => one.id === id))!;
    expect(lost.instead?.id).toBe(other);
    await own.done(problems.report, {
      ...{ buildingId, palletId: lost.id, reason: "WRONG_SPOT" },
    });
    const after = await screen(truck);
    expect(after.list.map(({ id }) => id)).toContain(other);
    expect(after.list.map(({ id }) => id)).not.toContain(lost.id);
    expect(await world.rows("stockProblems")).toHaveLength(1);
  });

  it("says which is not there when no other can go instead", async () => {
    const { s, truck, buildingId, screen, done } = await planned();
    await done(problems.report, {
      ...{ buildingId, palletId: s[2], reason: "WRONG_SPOT" },
    });
    const after = await screen(truck);
    expect(after.cannot).toMatchObject([{ id: s[2], why: "PALLET_NOT_THERE" }]);
    expect(after).toMatchObject({ total: 4 });
  });

  it("leaves one on hold where it is and goes on", async () => {
    const own = await planned();
    const { s, truck, screen, request } = own;
    expectWritten(await own.hold([s[2]!]));
    const after = await screen(truck);
    expect(after.cannot).toMatchObject([{ id: s[2], why: "PALLET_ON_HOLD" }]);
    expect(after.list.map(({ id }) => id)).not.toContain(s[2]);
    expectRefused(await request(s[2]!, truck), "PALLET_ON_HOLD");
  });

  it("lets pallets wait for a spot when their job left the plan", async () => {
    const own = await planned();
    const { world, s, hana, truck, fetch, save, screen, standsOn } = own;
    for (const id of [s[2]!, s[1]!]) await fetch(id, truck);
    const stored = (await own.floorToday()).store!.pallets;
    const changed = await save({ stops: [[hana]] }, truck);
    // Nothing moves by itself.
    expect(await standsOn(s[1]!)).toBe("OUT");
    expect((await screen(truck)).waiting.map(({ ours }) => ours)).toEqual([
      ...[false, false],
    ]);
    expect((await own.floorToday()).store!.pallets).toBe(stored + 2);
    expect((await own.storePage()).waiting.count).toBe(stored + 2);
    expect((await own.storePage(s[1])).pallet!.state).toBe("waits");
    // The plan as it was: they wait for the truck again.
    expectWritten(await own.undo(changed));
    expect((await own.floorToday()).store!.pallets).toBe(stored);
    await save({ stops: [[hana]] }, truck);
    await own.store([s[1]!], "A01");
    expect(await standsOn(s[1]!)).toBe("A01");
    expect(await world.get(s[1]!)).not.toHaveProperty("fetched");
    expect((await own.floorToday()).store!.pallets).toBe(stored + 1);
  });

  it("does the same when the truck is cancelled, and undo takes it back", async () => {
    const own = await planned();
    const { world, s, truck, fetch } = own;
    await fetch(s[2]!, truck);
    const stored = (await own.floorToday()).store!.pallets;
    const cancelled = await own.done(plans.cancel, {
      shipmentId: truck,
      rev: (await world.get(truck))!.updatedAt,
    });
    expect((await own.floorToday()).store!.pallets).toBe(stored + 1);
    expect((await own.screen(truck)).kind).toBe("gone");
    expectWritten(await own.undo(cancelled));
    expect((await own.floorToday()).store!.pallets).toBe(stored);
  });

  it("needs a spot for one that was taken off the truck again", async () => {
    const own = await planned();
    const { s, truck, fetch, standsOn } = own;
    await fetch(s[2]!, truck);
    await own.put([s[2]!], { shipmentId: truck, scanned: true });
    const stored = (await own.floorToday()).store!.pallets;
    await own.done(loads.takeOff, { shipmentId: truck, palletIds: [s[2]] });
    expect(await standsOn(s[2]!)).toBeNull();
    expect((await own.floorToday()).store!.pallets).toBe(stored + 1);
  });

  it("shares the waiting area with a second truck", async () => {
    const own = await fetchWorld();
    const { world, s, h, siam, hana, plan, screen, fetch } = own;
    const first = await plan([[siam]]);
    const second = await plan([[hana]]);
    await fetch(s[2]!, first);
    await fetch(s[1]!, first);
    const other = await screen(second);
    expect(other.waiting.map(({ ours }) => ours)).toEqual([false, false]);
    expect(other.list.map(({ straight }) => straight)).toEqual([false, true]);
    await fetch(h[1]!, second);
    await fetch(h[0]!, second);
    expect((await world.get(h[0]!))!.shipmentId).toBeDefined();
    expect((await screen(first)).waiting).toHaveLength(3);
  });

  it("counts a shared pallet once, for every job on it", async () => {
    const own = await fetchWorld();
    const { world, newJob, done, plan, screen, fetch, buildingId } = own;
    const one = await newJob("SH-1", "Shared", { ordered: 200 });
    const { customerId } = (await world.get(one))!;
    const two = await newJob("SH-2", "Shared", { ordered: 200, customerId });
    const answer = await done(packing.full, {
      ...{ jobId: one, buildingId, pieces: 200 },
      also: [{ jobId: two, pieces: 200 }],
    });
    const [both] = answer.palletIds as PalletId[];
    const truck = await plan([[one, two]]);
    expect((await screen(truck)).total).toBe(1);
    await fetch(both!, truck);
    expect(await screen(truck)).toMatchObject({ fetched: 1, total: 1 });
  });

  it("goes straight to the truck in a building without a waiting area", async () => {
    const own = await planned();
    const { world, s, truck, screen, fetch } = own;
    await world.t.run((ctx) =>
      ctx.db.patch(own.places.OUT.zoneId, { use: undefined }),
    );
    const before = await screen(truck);
    expect(before.places).toBe(0);
    expect(before.list.every(({ straight }) => straight)).toBe(true);
    await fetch(s[2]!, truck);
    expect((await world.get(s[2]!))!.shipmentId).toBe(truck);
  });

  it("holds no more than the setting says", async () => {
    const own = await planned();
    const { done, truck, screen } = own;
    await done(settings.save, { set: { waitPlaces: 1 } });
    const { places, list } = await screen(truck);
    expect(places).toBe(1);
    expect(list.filter(({ straight }) => !straight)).toHaveLength(1);
    expectRefused(
      await own.ask(settings.save, { set: { waitPlaces: 0 } }),
      "SETTING_OUT_OF_RANGE",
    );
  });
});

describe("The rule", () => {
  it("off: no page, no row, no word of it", async () => {
    const own = await planned({ plan: "skip" });
    const { s, truck, screen, request, floorToday } = own;
    expect(await screen(truck)).toEqual({ kind: "off" });
    expect((await floorToday()).fetch).toBeNull();
    expect(await own.loading(truck)).toMatchObject({ fetch: false });
    expect(await own.read(plans.screen, { shipmentId: truck })).toMatchObject({
      fetch: false,
    });
    expectRefused(await request(s[2]!, truck), "FETCH_OFF");
    expectWritten(await own.putting([s[2]!], { shipmentId: truck }));
  });

  it("can skip: a pallet goes on from the rows too", async () => {
    const { s, truck, putting, floorToday } = await planned();
    expect((await floorToday()).fetch).toMatchObject({ truck: { id: truck } });
    expectWritten(await putting([s[2]!], { shipmentId: truck }));
  });

  it("must: from the waiting area, unless it is full or the pallet has no spot", async () => {
    const own = await planned({ plan: "skip", fetch: "must" });
    const { s, h, m, truck, putting, fetch, pack, siam } = own;
    expectRefused(await putting([s[2]!], { shipmentId: truck }), "FETCH_FIRST");
    // At the bay, without a spot.
    await own.world.t.run((ctx) => ctx.db.patch(siam, { ordered: 2_000 }));
    const bay = await pack(siam, 100);
    expectWritten(await putting([bay], { shipmentId: truck }));
    await fetch(s[2]!, truck);
    expectWritten(await putting([s[2]!], { shipmentId: truck }));
    await fetch(s[1]!, truck);
    await fetch(s[0]!, truck);
    await fetch(h[1]!, truck);
    // Full now.
    expectWritten(await putting([h[0]!], { shipmentId: truck }));
    expect(m).toHaveLength(1);
  });

  it("asks for the scan where scanning is a must", async () => {
    const { s, truck, request } = await planned({
      ...{ plan: "skip", fetch: "skip", scan: "must" },
    });
    expectRefused(await request(s[2]!, truck), "SCAN_THE_PALLET");
    expectWritten(await request(s[2]!, truck, { scanned: true }));
  });
});

describe("Without a plan", () => {
  it("fetches all that is due today, and loads on the usual truck", async () => {
    const own = await fetchWorld({ plan: "off", fetch: "skip" });
    const { world, s, h, m, screen, fetch } = own;
    const page = await screen();
    expect(page).toMatchObject({ truck: null, total: 6, places: 3 });
    expect(page.list.every(({ stop }) => stop === null)).toBe(true);
    for (const { id } of page.list) await fetch(id);
    expect((await screen()).fetched).toBe(6);
    const on = [...s, ...h, ...m];
    const trucks = new Set<string>();
    for (const id of on) {
      const { shipmentId } = (await world.get(id))!;
      if (shipmentId) trucks.add(shipmentId);
    }
    expect(trucks.size).toBe(1);
  });

  it("refuses what is not due yet", async () => {
    const own = await fetchWorld({ plan: "off", fetch: "skip" });
    const later = await own.newJob("FO-9", "Later", { deliveryOn: day(5) });
    const id = await own.pack(later, 100);
    expectRefused(await own.request(id), "NOT_DUE");
  });
});

describe("Who may fetch", () => {
  it("needs the right to move goods", async () => {
    const viewer = await createStockWorld({ role: "SUPERVISOR" });
    const palletId = await viewer.pallet();
    expectDenied(
      await call(viewer, fetching.fetch, {
        ...{ warehouseId: viewer.warehouseId, requestId: "viewer-fetch" },
        ...{ buildingId: viewer.buildingId, palletId },
      }),
    );
  });

  it("knows only its own warehouse", async () => {
    const own = await planned();
    const { world, ask, s, truck, buildingId } = own;
    await expect(
      call(world, fetching.screen, {
        ...{ warehouseId: world.warehouses.bravoA, today: day() },
        truckId: truck,
      }),
    ).rejects.toThrow("WAREHOUSE_OUT_OF_SCOPE");
    await expect(
      ask(fetching.fetch, {
        ...{ warehouseId: world.warehouses.bravoA, buildingId },
        ...{ palletId: s[2], today: day() },
      }),
    ).rejects.toThrow("WAREHOUSE_OUT_OF_SCOPE");
    expect(await own.standsOn(s[2]!)).toBe("A01");
  });
});

/** Scans the first of the list until there is nothing left to scan. */
async function fetchInTurn(
  own: Awaited<ReturnType<typeof fetchWorld>>,
  truck: LoadId,
) {
  const went: string[] = [];
  for (;;) {
    const page = await own.screen(truck);
    const [next] = page.list;
    if (!next || page.truckWaits) return { went, page };
    await own.fetch(next.id, truck, { scanned: true });
    went.push(`${next.stop} ${next.straight ? "truck" : "door"}`);
  }
}

describe("Where the order of the stops is a must", () => {
  it("sends the last stops straight on, and keeps the first ones at the door", async () => {
    const own = await planned({ plan: "skip", fetch: "skip", order: "must" });
    await own.done(settings.save, { set: { waitPlaces: 1 } });
    const { went, page } = await fetchInTurn(own, own.truck);
    expect(went).toEqual([
      ...["1 door", "2 truck", "2 truck", "1 truck", "1 truck"],
    ]);
    expect(page).toMatchObject({ fetched: 5, total: 5, truckWaits: null });
  });

  it("says that the truck waits, instead of asking for a scan it refuses", async () => {
    const own = await planned({ plan: "skip", fetch: "skip", order: "must" });
    const { h, truck, screen, fetch } = own;
    await own.done(settings.save, { set: { waitPlaces: 1 } });
    // One of the last stop goes to the door, the other one onto the truck.
    await fetch(h[1]!, truck, { scanned: true });
    await fetch(h[0]!, truck, { scanned: true });
    const page = await screen(truck);
    expect(page.list[0]).toMatchObject({ stop: 1, straight: true });
    expect(page.truckWaits).toEqual({ pallets: 1, atDoor: 1 });
    expectRefused(await own.request(page.list[0]!.id, truck), "TOO_EARLY");
  });
});

describe("Where storing in a spot is a must", () => {
  it("does not fetch a pallet that never had one, in the words of the truck", async () => {
    const own = await fetchWorld();
    const { screen, request, newJob } = own;
    const job = await newJob("FO-9", "Loose", { ordered: 400 });
    const loose = await own.pack(job, 400);
    const truck = await own.plan([[own.siam], [job]]);
    await own.rule({ plan: "skip", fetch: "skip", store: "must" });
    const page = await screen(truck);
    expect(page.list.map(({ id }) => id)).not.toContain(loose);
    expect(page.cannot).toMatchObject([
      { id: loose, why: "PALLET_NOT_IN_A_SPOT" },
    ]);
    expectRefused(await request(loose, truck), "PALLET_NOT_IN_A_SPOT");
    // Where it can be skipped, it goes to the door like any other.
    await own.rule({ plan: "skip", fetch: "skip", store: "skip" });
    await own.fetch(loose, truck);
    expect(await own.standsOn(loose)).toBe("OUT");
  });
});

describe("One that was reported as not there", () => {
  it("is found by fetching it, and undo opens the report again", async () => {
    const own = await planned();
    const { truck, s, buildingId, world } = own;
    const report = async () =>
      (await world.rows("stockProblems")).map(({ status }) => status);
    await own.done(problems.report, {
      ...{ buildingId, palletId: s[2], reason: "WRONG_SPOT" },
    });
    expect((await own.screen(truck)).cannot).toMatchObject([
      { why: "PALLET_NOT_THERE" },
    ]);
    const answer = await own.fetch(s[2]!, truck, { scanned: true });
    expect(await report()).toEqual(["SETTLED"]);
    const page = await own.screen(truck);
    expect(page).toMatchObject({ fetched: 1, cannot: [] });
    expect(page.waiting).toMatchObject([{ id: s[2], ours: true }]);
    expectWritten(await own.undo(answer));
    expect(await report()).toEqual(["OPEN"]);
  });

  it("is found as well when it was reported at the door", async () => {
    const own = await planned();
    const { truck, s, buildingId, world } = own;
    await own.fetch(s[2]!, truck);
    await own.done(problems.report, {
      ...{ buildingId, palletId: s[2], reason: "WRONG_SPOT" },
    });
    await own.fetch(s[2]!, truck);
    expect(await world.rows("stockProblems")).toMatchObject([
      { status: "SETTLED" },
    ]);
  });
});
