/**
 * What the storage map says about a spot holds for everybody: a closed one
 * takes nothing new, and one that is counted stays as it is, for the map's own
 * commands and for job tickets.
 */
import { describe, expect, it } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import * as catalogue from "../../convex/finishedGoods/catalogue";
import * as jobScans from "../../convex/finishedGoods/jobScans";
import * as jobShipments from "../../convex/finishedGoods/jobShipments";
import * as workflow from "../../convex/finishedGoods/workflow";
import * as handling from "../../convex/stock/handling";
import * as moves from "../../convex/stock/moves";
import * as shipments from "../../convex/stock/shipments";
import { newFilters } from "../../src/features/finishedGoods/catalogueFilters";
import { jobScan } from "../fixtures/dashboard-world";
import { expectRefused } from "../fixtures/domain-results";
import {
  call,
  createStockWorld,
  expectAllowed,
  expectWritten,
  type PlaceCode,
} from "../fixtures/stock-world";

type PalletId = Id<"finishedGoodsPallets">;
type LineStatus = "WAITING" | "COUNTED" | "AGAIN";

async function setup() {
  const world = await createStockWorld();
  const { warehouseId, buildingId } = world;
  let request = 0;
  const run = (fn: unknown, args: object) =>
    call(world, fn, { warehouseId, requestId: `guard-${++request}`, ...args });
  const stamps = () => ({
    createdAt: Date.now(),
    createdByUserId: world.userA,
    updatedAt: Date.now(),
    updatedByUserId: world.userA,
  });
  const shared = { orgId: world.orgA, warehouseId, buildingId };
  const close = (locationId: Id<"locations">) =>
    world.t.run((ctx) =>
      ctx.db.insert("stockPlaceSettings", {
        ...shared,
        locationId,
        closedReason: "Wet floor",
        ...stamps(),
      }),
    );
  /** Somebody counts the spot. The answer sets its line to another state. */
  const count = async (
    locationId: Id<"locations">,
    line: { status?: LineStatus; still?: boolean } = {},
  ) => {
    const { status = "WAITING", still = true } = line;
    const id = await world.t.run(async (ctx) => {
      const countId = await ctx.db.insert("stockCounts", {
        ...shared,
        number: "C-000001",
        status: "OPEN",
        scope: { kind: "PICKED" },
        blind: false,
        still,
        places: 1,
        counted: 0,
        ...stamps(),
      });
      return ctx.db.insert("stockCountLines", {
        ...shared,
        countId,
        locationId,
        order: 0,
        status,
        active: true,
        still,
        expected: [],
        missing: [],
        found: [],
      });
    });
    return (next: { status?: LineStatus; active?: boolean }) =>
      world.t.run((ctx) => ctx.db.patch(id, next));
  };
  const here = { buildingId };
  const some = (palletId: PalletId) => ({ ...here, palletIds: [palletId] });
  const put = (
    palletId: PalletId,
    place: PlaceCode,
    how: "PLACE" | "RESERVE" = "PLACE",
  ) =>
    run(handling.putAway, {
      ...some(palletId),
      locationId: world.places[place].id,
      how,
    });
  const planMove = (palletId: PalletId, place: PlaceCode) =>
    run(moves.plan, {
      ...here,
      moves: [{ palletId, locationId: world.places[place].id }],
    });
  const step = (fn: unknown, palletId: PalletId) => run(fn, some(palletId));
  return {
    world,
    places: world.places,
    pallet: world.pallet,
    run,
    close,
    count,
    put,
    planMove,
    step,
  };
}

describe("putting a pallet away", () => {
  it("refuses a closed spot, also to keep it", async () => {
    const { world, places, pallet, close, put } = await setup();
    const id = await pallet();
    await close(places.A01.id);
    expectRefused(await put(id, "A01"), "PLACE_CLOSED");
    expectRefused(await put(id, "A01", "RESERVE"), "PLACE_CLOSED");
    expect(await world.rows("finishedGoodsPlacements")).toEqual([]);
    expectWritten(await put(id, "A02"));
  });

  it("refuses a spot only until its count line is done", async () => {
    const { places, pallet, count, put } = await setup();
    const id = await pallet();
    const set = await count(places.A01.id);
    expectRefused(await put(id, "A01"), "PLACE_BEING_COUNTED");
    await set({ status: "AGAIN" });
    expectRefused(await put(id, "A01"), "PLACE_BEING_COUNTED");
    await set({ status: "COUNTED" });
    expectWritten(await put(id, "A01"));
  });

  it("does not stop work for a count that lets things move, or one that ended", async () => {
    const { places, pallet, count, put } = await setup();
    await count(places.A01.id, { still: false });
    await (
      await count(places.A02.id)
    )({ active: false });
    expectWritten(await put(await pallet(), "A01"));
    expectWritten(await put(await pallet(), "A02"));
  });
});

describe("moving a stored pallet", () => {
  it("does not plan a move to a closed or counted spot", async () => {
    const { places, pallet, planMove, close, count } = await setup();
    const id = await pallet({ at: ["A01", 0, 0] });
    await close(places.A02.id);
    await count(places.OUT.id);
    expectRefused(await planMove(id, "A02"), "PLACE_CLOSED");
    expectRefused(await planMove(id, "OUT"), "PLACE_BEING_COUNTED");
  });

  it("takes goods away from a closed spot, and moves a pallet on hold", async () => {
    const { world, places, pallet, planMove, step, close } = await setup();
    const id = await pallet({ at: ["A01", 0, 0], holdReason: "Damaged" });
    await close(places.A01.id);
    expectWritten(await planMove(id, "A02"));
    expectWritten(await step(moves.pickUp, id));
    expectWritten(await step(moves.arrive, id));
    const row = (await world.get(id))!;
    expect(await world.get(row.placementId!)).toMatchObject({
      zoneId: places.A02.zoneId,
      status: "STORED",
    });
  });

  it("does not pick up from a spot that is counted", async () => {
    const { places, pallet, planMove, step, count } = await setup();
    const id = await pallet({ at: ["A01", 0, 0] });
    expectWritten(await planMove(id, "A02"));
    const set = await count(places.A01.id);
    expectRefused(await step(moves.pickUp, id), "PLACE_BEING_COUNTED");
    await set({ status: "COUNTED" });
    expectWritten(await step(moves.pickUp, id));
  });

  it.each([
    ["closed", "PLACE_CLOSED"],
    ["counted", "PLACE_BEING_COUNTED"],
  ] as const)(
    "does not put down on a spot that was %s meanwhile, but lets the pallet go back",
    async (state, code) => {
      const { world, places, pallet, planMove, step, close, count } =
        await setup();
      const id = await pallet({ at: ["A01", 0, 0] });
      const source = (await world.get(id))!.placementId!;
      expectWritten(await planMove(id, "A02"));
      expectWritten(await step(moves.pickUp, id));
      await (state === "closed" ? close : count)(places.A02.id);
      expectRefused(await step(moves.arrive, id), code);
      // Even its old spot may be counted by now: it counts as standing there.
      await count(places.A01.id);
      expectWritten(await step(moves.putBack, id));
      expect((await world.get(id))?.placementId).toBe(source);
    },
  );
});

describe("a pallet on its way to another building", () => {
  it("is not in the list of the building it left", async () => {
    const { world, pallet } = await setup();
    const id = await pallet({ pieces: 100 });
    const transferId = await world.t.run(async (ctx) => {
      const made = await ctx.db.insert("stockTransfers", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        number: "T-000001",
        fromBuildingId: world.buildingId,
        toBuildingId: world.otherBuildingId,
        status: "ON_THE_WAY",
        palletIds: [id],
        sentAt: Date.now(),
        sentByUserId: world.userA,
        createdAt: Date.now(),
        createdByUserId: world.userA,
        updatedAt: Date.now(),
        updatedByUserId: world.userA,
      });
      await ctx.db.patch(id, { transferId: made });
      return made;
    });
    const other = await pallet({ lot: "L-1" });
    await world.t.run(async (ctx) => {
      await ctx.db.patch(id, { lot: "L-1" });
      await ctx.db.insert("finishedGoodsSummaryReadiness", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        ready: true,
        version: 1,
      } as never);
    });
    for (const lot of ["", "L-1"])
      expect(
        expectAllowed(
          await call(world, catalogue.page, {
            warehouseId: world.warehouseId,
            tab: "pallets",
            search: "",
            filters: { ...newFilters(), lot },
            locale: "en",
            pageSize: 20,
          }),
        ),
      ).toMatchObject({ page: [{ _id: other }] });
    expect(await world.get(id)).toMatchObject({ transferId, quantity: 100 });
  });
});

/** Books a pallet for a shipment as the storage map does. */
const book = (
  world: Awaited<ReturnType<typeof createStockWorld>>,
  palletId: PalletId,
) =>
  world.t.run(async (ctx) => {
    const { warehouseId, buildingId, orgA: orgId, userA } = world;
    const by = { createdAt: Date.now(), createdByUserId: userA };
    const shipmentId = await ctx.db.insert("stockShipments", {
      orgId,
      warehouseId,
      buildingId,
      number: "S-000001",
      status: "PLANNED",
      leavesOn: "2027-01-01",
      lines: [],
      ...by,
      updatedAt: Date.now(),
      updatedByUserId: userA,
    });
    await ctx.db.insert("stockShipmentPallets", {
      orgId,
      warehouseId,
      buildingId,
      shipmentId,
      palletId,
      byHand: true,
      active: true,
      ...by,
    });
    await ctx.db.patch(palletId, { shipmentId });
    return shipmentId;
  });

describe("job tickets", () => {
  async function tickets() {
    const base = await setup();
    const { world, run } = base;
    const at = (place: PlaceCode) => ({
      mapped: true,
      zoneId: world.places[place].zoneId,
      locationId: world.places[place].id,
      buildingId: world.buildingId,
      locationCode: place,
      locationText: place,
    });
    const ticket = (factoryOrder: string, fields: object = {}) =>
      world.t.run((ctx) =>
        ctx.db.insert("finishedGoodsJobScans", {
          orgId: world.orgA,
          ...jobScan(world, factoryOrder, Date.now(), {
            version: 1,
            ...fields,
          }),
        }),
      );
    type TicketId = Awaited<ReturnType<typeof ticket>>;
    const reviewed = async (ids: readonly TicketId[]) => ({
      ids,
      expectedVersions: await Promise.all(
        ids.map(async (id) => ({
          id,
          version: (await world.get(id))!.version,
        })),
      ),
    });
    const to = (place: PlaceCode) => ({
      location: { locationId: world.places[place].id },
    });
    const assign = async (ids: readonly TicketId[], place: PlaceCode) =>
      run(jobScans.assignJobScanLocation, {
        ...(await reviewed(ids)),
        ...to(place),
      });
    const correct = async (jobScanId: TicketId, change: object) =>
      run(jobScans.updateJobScan, {
        jobScanId,
        expectedVersion: (await world.get(jobScanId))!.version,
        ...change,
      });
    const save = (place: PlaceCode) =>
      run(jobScans.saveJobScans, {
        locationText: "",
        ...to(place),
        items: [
          {
            factoryOrder: "FO-NEW",
            productBarcodeText: "BARCODE-NEW",
            source: "MANUAL",
          },
        ],
      });
    const send = async (ids: readonly TicketId[]) =>
      run(jobShipments.shipJobScans, await reviewed(ids));
    const takeBack = async (ids: readonly TicketId[]) =>
      run(jobShipments.returnJobScansToStock, await reviewed(ids));
    return { ...base, at, ticket, to, assign, correct, save, send, takeBack };
  }

  it("are not saved on, sent to or corrected to a closed or counted spot", async () => {
    const { world, places, close, count, ticket, to, assign, correct, save } =
      await tickets();
    const id = await ticket("FO-1");
    await close(places.A01.id);
    await count(places.A02.id);
    for (const [place, code] of [
      ["A01", "PLACE_CLOSED"],
      ["A02", "PLACE_BEING_COUNTED"],
    ] as const) {
      expectRefused(await save(place), code);
      expectRefused(await assign([id], place), code);
      expectRefused(await correct(id, to(place)), code);
    }
    const rows = await world.rows("finishedGoodsJobScans");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.mapped).toBe(false);
    expectWritten(await save("DRY"));
    expectWritten(await assign([id], "DRY"));
  });

  it("keep exact spots of one area apart", async () => {
    const { world, places, close, run } = await tickets();
    const [left, right] = await world.t.run(async (ctx) => {
      const { zoneId } = places.A01;
      await ctx.db.patch(zoneId, { mode: "FLOOR_POSITIONS" });
      const { _id, _creationTime, ...own } = (
        await ctx.db.query("storagePositions").collect()
      ).find((position) => position.zoneId === zoneId)!;
      const add = async (code: string) => {
        const locationId = await ctx.db.insert("locations", {
          orgId: world.orgA,
          warehouseId: world.warehouseId,
          code,
          locationType: "FLOOR_BLOCK",
          status: "ACTIVE",
        });
        await ctx.db.insert("storagePositions", {
          ...own,
          locationId,
          code,
          kind: "FLOOR",
          isDefault: false,
        });
        return locationId;
      };
      return [await add("A01-L"), await add("A01-R")] as const;
    });
    await close(left);
    const save = (locationId: Id<"locations">) =>
      run(jobScans.saveJobScans, {
        locationText: "",
        location: { locationId },
        items: [
          {
            factoryOrder: "FO-NEW",
            productBarcodeText: "BARCODE-NEW",
            source: "MANUAL",
          },
        ],
      });
    expectRefused(await save(left), "PLACE_CLOSED");
    expectWritten(await save(right));
  });

  it("do not leave a counted spot, and leave a closed one", async () => {
    const { places, close, count, at, ticket, to, assign, correct, send } =
      await tickets();
    const counted = await ticket("FO-1", at("A01"));
    const closed = await ticket("FO-2", at("A02"));
    const set = await count(places.A01.id);
    await close(places.A02.id);
    expectRefused(
      await assign([closed, counted], "DRY"),
      "PLACE_BEING_COUNTED",
    );
    expectRefused(await correct(counted, to("DRY")), "PLACE_BEING_COUNTED");
    expectRefused(await send([closed, counted]), "PLACE_BEING_COUNTED");
    expectWritten(await assign([closed], "DRY"));
    await set({ status: "COUNTED" });
    expectWritten(await send([closed, counted]));
  });

  it("can be corrected where they are, whatever the spot's state", async () => {
    const { places, close, count, at, ticket, to, correct } = await tickets();
    const id = await ticket("FO-1", at("A01"));
    await close(places.A01.id);
    await count(places.A01.id);
    expectWritten(
      await correct(id, { ...to("A01"), ticketPatch: { quantity: 12 } }),
    );
  });

  it("come back to a closed spot, but not while it is counted", async () => {
    const { places, close, count, at, ticket, send, takeBack } =
      await tickets();
    const id = await ticket("FO-1", at("A01"));
    expectWritten(await send([id]));
    await close(places.A01.id);
    const set = await count(places.A01.id);
    expectRefused(await takeBack([id]), "PLACE_BEING_COUNTED");
    await set({ status: "COUNTED" });
    expectWritten(await takeBack([id]));
  });
});

describe("a pallet the storage map placed", () => {
  it("has its spot on the batch page, also on top of another one", async () => {
    const { world, places, pallet, run } = await setup();
    const { warehouseId, buildingId } = world;
    const ids = [await pallet(), await pallet()];
    expectWritten(
      await run(handling.putAway, {
        buildingId,
        locationId: places.A02.id,
        palletIds: ids,
        how: "PLACE",
      }),
    );
    const seen = await Promise.all(
      ids.map(async (palletId) =>
        expectAllowed(
          await call(world, workflow.getPallet, { warehouseId, palletId }),
        ),
      ),
    );
    expect(seen).toMatchObject([
      { destination: { locationName: "A02" }, carriesPallet: true },
      { destination: { locationName: "A02" }, carriesPallet: false },
    ]);
  });

  it("names a spot of a rack only while that spot is in use", async () => {
    const { world, places, pallet } = await setup();
    const palletId = await pallet({ at: ["A02", 0, 0] });
    const rackSpot = await world.t.run(async (ctx) => {
      const { _id, _creationTime, ...own } = (
        await ctx.db.query("storagePositions").collect()
      ).find(({ zoneId }) => zoneId === places.A02.zoneId)!;
      void _id;
      void _creationTime;
      const id = await ctx.db.insert("storagePositions", {
        ...own,
        code: "A02-L2",
        isDefault: false,
      });
      const { placementId } = (await ctx.db.get(palletId))!;
      await ctx.db.patch(placementId!, { supportPositionId: id });
      return id;
    });
    const seen = async () =>
      expectAllowed(
        await call(world, workflow.getPallet, {
          warehouseId: world.warehouseId,
          palletId,
        }),
      );
    expect(await seen()).toHaveProperty("destination.supportCode", "A02-L2");
    await world.t.run((ctx) => ctx.db.patch(rackSpot, { status: "INACTIVE" }));
    expect(await seen()).not.toHaveProperty("destination.supportCode");
    expect(await seen()).toHaveProperty("destination.locationName", "A02");
  });
});

describe("the map after things changed", () => {
  it("does not take a pallet to a spot that was closed since it was kept", async () => {
    const { world, places, pallet, run, close } = await setup();
    const at = { buildingId: world.buildingId, scanned: "MANUAL" };
    const waiting = await pallet();
    const stored = await pallet({ at: ["A01", 0, 0] });
    const some = (id: PalletId) => ({ ...at, palletIds: [id] });
    const { scanned: _, ...here } = at;
    expectWritten(
      await run(handling.putAway, {
        ...here,
        palletIds: [waiting],
        locationId: places.A02.id,
        how: "RESERVE",
      }),
    );
    expectWritten(
      await run(moves.plan, {
        ...here,
        moves: [{ palletId: stored, locationId: places.DRY.id }],
      }),
    );
    await close(places.A02.id);
    await close(places.DRY.id);
    const refuse = async (fn: unknown, args: object) =>
      expectRefused(await run(fn, args), "PLACE_CLOSED");
    await refuse(handling.confirm, some(waiting));
    const put = { ...some(waiting), locationId: places.A02.id, how: "PLACE" };
    await refuse(handling.putAway, put);
    await refuse(moves.arrive, some(stored));
    const now = { ...some(stored), locationId: places.DRY.id };
    await refuse(moves.moveNow, now);
    // Both can still be called off.
    expectWritten(
      await run(handling.release, { ...here, palletIds: [waiting] }),
    );
    expectWritten(await run(moves.cancel, { ...here, palletIds: [stored] }));
  });

  it("does not send a booked pallet that stands in another building", async () => {
    const { world, pallet, run } = await setup();
    const id = await pallet({ at: ["B01", 0, 0] });
    const shipmentId = await book(world, id);
    const load = { shipmentId, palletId: id, on: true, scanned: "MANUAL" };
    expectRefused(await run(shipments.tick, load), "PALLET_NOT_IN_A_SPOT");
    expectRefused(
      await run(shipments.send, { shipmentId, palletIds: [], rest: "KEEP" }),
      "PALLET_NOT_IN_A_SPOT",
    );
    expect((await world.get(id))?.retiredAt).toBeUndefined();
  });

  it("puts nothing on an area as a whole when it has exact spots", async () => {
    const { world, places, pallet, run } = await setup();
    await world.t.run(async (ctx) => {
      const { zoneId } = places.A01;
      await ctx.db.patch(zoneId, { mode: "FLOOR_POSITIONS" });
      const own = (await ctx.db.query("storagePositions").collect()).find(
        (position) => position.zoneId === zoneId,
      )!;
      const { _id, _creationTime, ...position } = own;
      const location = (await ctx.db.get(places.A01.id))!;
      const { _id: _a, _creationTime: _b, ...rest } = location;
      const locationId = await ctx.db.insert("locations", {
        ...rest,
        code: "A01-L",
      });
      await ctx.db.insert("storagePositions", {
        ...position,
        locationId,
        code: "A01-L",
        kind: "FLOOR",
        isDefault: false,
      });
    });
    const id = await pallet();
    expectRefused(
      await run(handling.putAway, {
        buildingId: world.buildingId,
        palletIds: [id],
        locationId: places.A01.id,
        how: "PLACE",
        scanned: "MANUAL",
      }),
      "PLACE_NOT_IN_USE",
    );
    expect(await world.rows("finishedGoodsPlacements")).toEqual([]);
  });

  it("sees a new count behind many that wait for approval", async () => {
    const { places, pallet, count, put } = await setup();
    for (let i = 0; i < 6; i++)
      await count(places.A01.id, { status: "COUNTED" });
    await count(places.A01.id);
    expectRefused(await put(await pallet(), "A01"), "PLACE_BEING_COUNTED");
  });
});
