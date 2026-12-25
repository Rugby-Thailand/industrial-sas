/**
 * The packing and job-scan commands respect what the storage map says: a
 * closed spot takes nothing new, a spot being counted stays as it is, and a
 * pallet on hold is not shipped.
 */
import { describe, expect, it } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import * as catalogue from "../../convex/finishedGoods/catalogue";
import * as jobScans from "../../convex/finishedGoods/jobScans";
import * as jobShipments from "../../convex/finishedGoods/jobShipments";
import { shipPallet } from "../../convex/finishedGoods/palletShipments";
import * as scanning from "../../convex/finishedGoods/scanning";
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
  const spot = (place: PlaceCode, more: object = {}) => ({
    zoneId: world.places[place].zoneId,
    xMm: 0,
    yMm: 0,
    rotation: 0,
    ...more,
  });
  const reserve = (palletId: PalletId, place: PlaceCode, more: object = {}) =>
    run(workflow.reserve, { palletId, ...spot(place, more) });
  const verify = (palletId: PalletId, code: string) =>
    run(workflow.verifyDestination, { palletId, code, method: "MANUAL" });
  const store = async (palletId: PalletId, place: PlaceCode) => {
    expectWritten(await reserve(palletId, place));
    expectWritten(await verify(palletId, place));
    expectWritten(await run(workflow.confirmStored, { palletId }));
    return palletId;
  };
  const planMove = async (palletId: PalletId, place: PlaceCode) =>
    run(workflow.reserveMove, {
      palletId,
      expectedSourcePlacementId: (await world.get(palletId))!.placementId!,
      ...spot(place),
    });
  const moving = { confirmationMethod: "ACKNOWLEDGEMENT" } as const;
  const step = (fn: unknown, palletId: PalletId, moveId: string) =>
    run(fn, { palletId, moveId, physicalConfirmed: true, ...moving });
  const ship = async (palletId: PalletId) =>
    run(shipPallet, {
      palletId,
      expectedUpdatedAt: (await world.get(palletId))!.updatedAt,
    });
  return {
    world,
    places: world.places,
    pallet: world.pallet,
    run,
    close,
    count,
    reserve,
    verify,
    store,
    planMove,
    step,
    ship,
  };
}

describe("putting a pallet away", () => {
  it("refuses a closed spot for a new reservation", async () => {
    const { world, places, pallet, close, reserve } = await setup();
    const id = await pallet();
    await close(places.A01.id);
    expectRefused(await reserve(id, "A01"), "PLACE_CLOSED");
    expect(await world.rows("finishedGoodsPlacements")).toEqual([]);
    expectWritten(await reserve(id, "A02"));
  });

  it("refuses a spot that was closed after it was reserved", async () => {
    const { world, places, pallet, run, close, reserve, verify } =
      await setup();
    const id = await pallet();
    expectWritten(await reserve(id, "A01"));
    expectWritten(await verify(id, "A01"));
    await close(places.A01.id);
    expectRefused(await verify(id, "A01"), "PLACE_CLOSED");
    expectRefused(
      await run(workflow.confirmStored, { palletId: id }),
      "PLACE_CLOSED",
    );
    expect((await world.get(id))?.status).toBe("RESERVED");
    // The reservation can still be let go.
    expectWritten(await run(workflow.cancelReservation, { palletId: id }));
  });

  it("refuses a spot only until its count line is done", async () => {
    const { places, pallet, count, reserve } = await setup();
    const id = await pallet();
    const set = await count(places.A01.id);
    expectRefused(await reserve(id, "A01"), "PLACE_BEING_COUNTED");
    await set({ status: "AGAIN" });
    expectRefused(await reserve(id, "A01"), "PLACE_BEING_COUNTED");
    await set({ status: "COUNTED" });
    expectWritten(await reserve(id, "A01"));
  });

  it("does not stop work for a count that lets things move, or one that ended", async () => {
    const { places, pallet, count, reserve } = await setup();
    await count(places.A01.id, { still: false });
    await (
      await count(places.A02.id)
    )({ active: false });
    expectWritten(await reserve(await pallet(), "A01"));
    expectWritten(await reserve(await pallet(), "A02"));
  });

  it("follows a stack down to its spot, and tells exact spots apart", async () => {
    const { world, places, pallet, close, reserve, verify, run } =
      await setup();
    // The area keeps two exact spots; each has a place of its own on the map.
    const [left, right] = await world.t.run(async (ctx) => {
      const zone = (await ctx.db.get(places.A01.zoneId))!;
      await ctx.db.patch(zone._id, { mode: "FLOOR_POSITIONS" });
      const { orgId, warehouseId, buildingId, floorId } = zone;
      const base = { orgId, warehouseId };
      const add = async (code: string, xMm: number) => {
        const locationId = await ctx.db.insert("locations", {
          ...base,
          code,
          locationType: "FLOOR_BLOCK",
          status: "ACTIVE",
        });
        const positionId = await ctx.db.insert("storagePositions", {
          ...base,
          buildingId,
          floorId,
          zoneId: zone._id,
          locationId,
          code,
          label: code,
          qrValue: `ISAS:LOCATION:1:${locationId}`,
          kind: "FLOOR",
          isDefault: false,
          xMm: zone.xMm + xMm,
          yMm: zone.yMm,
          widthMm: 1_300,
          depthMm: 1_200,
          status: "ACTIVE",
          createdAt: 1,
          createdByUserId: world.userA,
          updatedAt: 1,
          updatedByUserId: world.userA,
        });
        return { locationId, positionId };
      };
      return [await add("A01-L", 0), await add("A01-R", 1_300)] as const;
    });
    const bottom = await pallet();
    const top = await pallet();
    const upper = await pallet();
    await world.t.run(async (ctx) => {
      for (const id of [bottom, top, upper])
        await ctx.db.patch(id, { stackable: true, maxStackLevels: 3 });
    });
    const at = { supportPositionId: left.positionId };
    expectWritten(await reserve(bottom, "A01", at));
    expectWritten(await verify(bottom, "A01-L"));
    expectWritten(await run(workflow.confirmStored, { palletId: bottom }));
    // Only the lowest one says which spot it is; the map shows both on it.
    expectWritten(await reserve(upper, "A01", { supportPalletId: bottom }));
    expectWritten(await verify(upper, (await world.get(bottom))!.code));
    expectWritten(
      await run(workflow.confirmStored, {
        palletId: upper,
        physicalConfirmed: true,
        palletCode: (await world.get(upper))!.code,
      }),
    );
    const seen = async (fn: unknown, args: object) =>
      expectAllowed(
        await call(world, fn, { warehouseId: world.warehouseId, ...args }),
      );
    expect(await seen(handling.pallet, { palletId: upper })).toMatchObject({
      state: "stored",
      place: { code: "A01-L" },
      seat: { level: 1 },
    });
    expect(await seen(handling.pallet, { palletId: bottom })).toMatchObject({
      place: { code: "A01-L" },
      onTop: [{ id: upper }],
    });
    expectWritten(
      await run(moves.moveNow, {
        buildingId: world.buildingId,
        palletIds: [upper],
        locationId: places.A02.id,
      }),
    );

    await close(left.locationId);
    expectRefused(
      await reserve(top, "A01", { supportPalletId: bottom }),
      "PLACE_CLOSED",
    );
    expectWritten(
      await reserve(top, "A01", {
        supportPositionId: right.positionId,
        xMm: 1_300,
      }),
    );
  });

  it("refuses scanned units on a closed or counted spot", async () => {
    const { world, places, pallet, run, close, count } = await setup();
    const id = await pallet({ product: "label" });
    const scan = async (code: PlaceCode) => {
      const { location } = expectAllowed(
        await call(world, scanning.resolveLocationCode, {
          warehouseId: world.warehouseId,
          code,
        }),
      ) as { location: object };
      return run(scanning.confirmScanAssignment, {
        units: [
          {
            unitId: id,
            version: (await world.get(id))!.updatedAt,
            fillPercent: 100,
          },
        ],
        location: { ...location, code, method: "SCAN" },
        sameSize: false,
        physicalConfirmed: true,
      });
    };
    await close(places.A01.id);
    const set = await count(places.A02.id);
    expectRefused(await scan("A01"), "PLACE_CLOSED");
    expectRefused(await scan("A02"), "PLACE_BEING_COUNTED");
    expect(await world.rows("finishedGoodsScanAssignments")).toEqual([]);
    await set({ status: "COUNTED" });
    expectWritten(await scan("A02"));

    // Taking it off again: not while the spot is counted.
    const release = async () => {
      const row = (await world.get(id))!;
      return run(scanning.releaseLocationOnly, {
        palletId: id,
        expectedPlacementId: row.placementId!,
        expectedUpdatedAt: row.updatedAt,
        reason: "Wrong spot",
        physicalConfirmed: true,
      });
    };
    await set({ status: "AGAIN" });
    expectRefused(await release(), "PLACE_BEING_COUNTED");
    expect((await world.get(id))?.status).toBe("STORED");
    await set({ status: "COUNTED" });
    expectWritten(await release());
  });
});

describe("moving a stored pallet", () => {
  it("does not plan a move to a closed or counted spot", async () => {
    const { places, pallet, store, planMove, close, count } = await setup();
    const id = await store(await pallet(), "A01");
    await close(places.A02.id);
    await count(places.OUT.id);
    expectRefused(await planMove(id, "A02"), "PLACE_CLOSED");
    expectRefused(await planMove(id, "OUT"), "PLACE_BEING_COUNTED");
  });

  it("takes goods away from a closed spot, and moves a pallet on hold", async () => {
    const { world, places, pallet, store, planMove, step, close } =
      await setup();
    const id = await store(await pallet({ holdReason: "Damaged" }), "A01");
    await close(places.A01.id);
    const moveId = expectWritten(await planMove(id, "A02"));
    expectWritten(await step(workflow.startMove, id, moveId));
    expectWritten(await step(workflow.completeMove, id, moveId));
    const row = (await world.get(id))!;
    expect(await world.get(row.placementId!)).toMatchObject({
      zoneId: places.A02.zoneId,
      status: "STORED",
    });
  });

  it("does not pick up from a spot that is counted", async () => {
    const { places, pallet, store, planMove, step, count } = await setup();
    const id = await store(await pallet(), "A01");
    const moveId = expectWritten(await planMove(id, "A02"));
    const set = await count(places.A01.id);
    expectRefused(
      await step(workflow.startMove, id, moveId),
      "PLACE_BEING_COUNTED",
    );
    await set({ status: "COUNTED" });
    expectWritten(await step(workflow.startMove, id, moveId));
  });

  it.each([
    ["closed", "PLACE_CLOSED"],
    ["counted", "PLACE_BEING_COUNTED"],
  ] as const)(
    "does not put down on a spot that was %s meanwhile, but lets the pallet go back",
    async (state, code) => {
      const { world, places, pallet, store, planMove, step, close, count } =
        await setup();
      const id = await store(await pallet(), "A01");
      const source = (await world.get(id))!.placementId!;
      const moveId = expectWritten(await planMove(id, "A02"));
      expectWritten(await step(workflow.startMove, id, moveId));
      await (state === "closed" ? close : count)(places.A02.id);
      expectRefused(await step(workflow.completeMove, id, moveId), code);
      // Even its old spot may be counted by now: it counts as standing there.
      await count(places.A01.id);
      expectWritten(await step(workflow.returnMove, id, moveId));
      expect((await world.get(id))?.placementId).toBe(source);
    },
  );
});

describe("shipping a pallet", () => {
  it("refuses a pallet on hold until the hold ends", async () => {
    const { world, pallet, ship } = await setup();
    const id = await pallet({ at: ["A01", 0, 0], holdReason: "Damaged" });
    expectRefused(await ship(id), "PALLET_ON_HOLD");
    expect((await world.get(id))?.retiredAt).toBeUndefined();
    await world.t.run((ctx) => ctx.db.patch(id, { holdReason: undefined }));
    expectWritten(await ship(id));
  });

  it("refuses while its spot is counted, not when the spot is closed", async () => {
    const { places, pallet, ship, close, count } = await setup();
    const id = await pallet({ at: ["A01", 0, 0] });
    await close(places.A01.id);
    const set = await count(places.A01.id);
    expectRefused(await ship(id), "PLACE_BEING_COUNTED");
    await set({ status: "COUNTED" });
    expectWritten(await ship(id));
  });
});

describe("a pallet the storage map has other plans for", () => {
  it("is not shipped here while it is booked", async () => {
    const { world, pallet, ship } = await setup();
    const id = await pallet({ at: ["A01", 0, 0] });
    const shipmentId = await book(world, id);
    expectRefused(await ship(id), "PALLET_BOOKED");
    expect(await world.get(id)).toMatchObject({ shipmentId });
  });

  it("does not change its pieces while it is booked, but its size", async () => {
    const { world, pallet, run } = await setup();
    const id = await pallet({ pieces: 100 });
    await book(world, id);
    const measure = async (quantity: number) =>
      run(workflow.saveMeasurement, {
        palletId: id,
        expectedMeasurementUpdatedAt: (await world.get(id))!.updatedAt,
        quantity,
        dimensionsChecked: true,
        lengthMm: 1_000,
        widthMm: 1_100,
        heightMm: 900,
      });
    expectRefused(await measure(7), "PALLET_BOOKED");
    expectWritten(await measure(100));
    expect(await world.get(id)).toMatchObject({ heightMm: 900 });
  });

  it("is not here while it is on its way to another building", async () => {
    const { world, pallet, run, ship, reserve } = await setup();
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
    const { code, updatedAt } = (await world.get(id))!;
    expectRefused(await ship(id), "NOT_FOUND");
    expectRefused(await reserve(id, "A01"), "NOT_FOUND");
    expectRefused(
      await run(workflow.saveMeasurement, {
        palletId: id,
        expectedMeasurementUpdatedAt: updatedAt,
        quantity: 7,
      }),
      "NOT_FOUND",
    );
    expect(
      expectAllowed(
        await call(world, scanning.resolvePackageCode, {
          warehouseId: world.warehouseId,
          code,
        }),
      ),
    ).toMatchObject({ ok: false });
    // The older list would lead to a page that says it is unavailable.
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

  it("forgets its lot's date when somebody writes another lot on it", async () => {
    const { world, pallet, run } = await setup();
    const id = await pallet({ lot: "L1", expiresOn: "2027-06-01" });
    expectWritten(
      await run(workflow.saveMeasurement, {
        palletId: id,
        expectedMeasurementUpdatedAt: (await world.get(id))!.updatedAt,
        quantity: (await world.get(id))!.quantity,
        lot: "L2",
      }),
    );
    const { lot, expiresOn } = (await world.get(id))!;
    expect({ lot, expiresOn }).toEqual({ lot: "L2", expiresOn: undefined });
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
  const mapWork = async () => {
    const w = await setup();
    const { world, places, run, step } = w;
    const here = { buildingId: world.buildingId };
    const put = async (
      how: "PLACE" | "RESERVE",
      place: PlaceCode,
      palletIds: PalletId[],
    ) =>
      expectWritten(
        await run(handling.putAway, {
          ...here,
          locationId: places[place].id,
          palletIds,
          how,
        }),
      );
    /** Planned on the map, and picked up on the older page. */
    const pickUp = async (palletId: PalletId, place: PlaceCode) => {
      expectWritten(
        await run(moves.plan, {
          ...here,
          moves: [{ palletId, locationId: places[place].id }],
        }),
      );
      const move = (await world.rows("finishedGoodsMoves")).find(
        ({ status }) => status === "RESERVED",
      )!;
      expectWritten(await step(workflow.startMove, palletId, move._id));
      return move._id;
    };
    const page = async (palletId: PalletId) =>
      expectAllowed(
        await call(world, workflow.getPallet, {
          warehouseId: world.warehouseId,
          palletId,
        }),
      ) as { destination: { locationCode: string } | null };
    return { ...w, put, pickUp, page };
  };

  it("has its place on the older page, also on top of another one", async () => {
    const { pallet, put, page } = await mapWork();
    const ids = [await pallet(), await pallet()];
    await put("PLACE", "A02", ids);
    for (const id of ids)
      expect(await page(id)).toMatchObject({
        destination: { locationCode: "A02" },
      });
  });

  it("is verified and stored there when it was reserved on the map", async () => {
    const { world, pallet, put, verify, run } = await mapWork();
    const id = await pallet();
    await put("RESERVE", "A01", [id]);
    expectWritten(await verify(id, "A01"));
    expectWritten(await run(workflow.confirmStored, { palletId: id }));
    expect(await world.get(id)).toMatchObject({ status: "STORED" });
  });

  it("finishes a planned move there, or goes back", async () => {
    const { world, pallet, put, pickUp, run, step } = await mapWork();
    const id = await pallet();
    await put("PLACE", "A01", [id]);
    const moveId = await pickUp(id, "A02");
    expectWritten(
      await run(workflow.verifyMoveDestination, {
        palletId: id,
        moveId,
        code: "A02",
        method: "MANUAL",
      }),
    );
    expectWritten(await step(workflow.completeMove, id, moveId));
    const placementId = (await world.get(id))!.placementId!;
    expect(await world.get(placementId)).toMatchObject({
      zoneId: world.places.A02.zoneId,
    });
    expectWritten(await step(workflow.returnMove, id, await pickUp(id, "A01")));
    expect(await world.get(id)).toMatchObject({ placementId });
  });

  it("goes back on its stack, which has no limits of its own", async () => {
    const { pallet, put, pickUp, step } = await mapWork();
    const [bottom, top] = [await pallet(), await pallet()];
    await put("PLACE", "A02", [bottom, top]);
    expectWritten(
      await step(workflow.returnMove, top, await pickUp(top, "A01")),
    );
  });
});

describe("the map after its own plans were overtaken", () => {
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

  it("keeps a booked pallet in the building it leaves from", async () => {
    const { world, pallet, run, store, planMove, step } = await setup();
    const { buildingId } = world;
    const id = await store(await pallet(), "A01");
    // Planned on the older page first, booked on the map after that.
    const moveId = expectWritten(await planMove(id, "B01"));
    const shipmentId = await book(world, id);
    expectWritten(await step(workflow.startMove, id, moveId));
    expectWritten(await step(workflow.completeMove, id, moveId));
    const load = { shipmentId, palletId: id, on: true, scanned: "MANUAL" };
    expectRefused(await run(shipments.tick, load), "PALLET_NOT_IN_A_SPOT");
    expectRefused(
      await run(shipments.send, { shipmentId, palletIds: [], rest: "KEEP" }),
      "PALLET_NOT_IN_A_SPOT",
    );
    expect((await world.get(id))?.retiredAt).toBeUndefined();

    const other = await store(await pallet(), "A01");
    await book(world, other);
    expectRefused(await planMove(other, "B01"), "PALLET_BOOKED");
    expectWritten(await planMove(other, "A02"));
    expect(buildingId).not.toBe(world.otherBuildingId);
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
    const { world, places, pallet, run, count, reserve } = await setup();
    for (let i = 0; i < 6; i++)
      await count(places.A01.id, { status: "COUNTED" });
    await count(places.A01.id);
    const id = await pallet();
    expectRefused(await reserve(id, "A01"), "PLACE_BEING_COUNTED");
    expectRefused(
      await run(handling.putAway, {
        buildingId: world.buildingId,
        palletIds: [id],
        locationId: places.A01.id,
        how: "PLACE",
        scanned: "MANUAL",
      }),
      "PLACE_BEING_COUNTED",
    );
  });
});
