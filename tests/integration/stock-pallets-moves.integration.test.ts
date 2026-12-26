import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import * as reasonCodes from "../../convex/model/stock/reasons";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as moves from "../../convex/stock/moves";
import * as placeSettings from "../../convex/stock/placeSettings";
import * as problems from "../../convex/stock/problems";
import en from "../../messages/en/stockPallets.json";
import th from "../../messages/th/stockPallets.json";
import { expectDenied } from "../fixtures/domain-results";
import {
  call,
  createStockWorld,
  DAY,
  expectAllowed,
  type PlaceCode,
  type StockWorld,
} from "../fixtures/stock-world";

type PalletId = Id<"finishedGoodsPallets">;
type Values = Record<string, string | number>;
type Entry = Doc<"stockHistory">;

/** The sentence people read has to exist, and to have all its values. */
function reads(key: string, values: Values = {}) {
  for (const [locale, messages] of [
    ["en", en],
    ["th", th],
  ] as const) {
    const t = createTranslator({
      locale,
      messages: messages as Record<string, unknown>,
      onError: (error) => {
        throw error;
      },
    }) as unknown as (key: string, values: Values) => string;
    expect(t(`StockPallets.${key}`, values)).not.toMatch(/[{}]|undefined/);
  }
}

let requests = 0;
const run = (world: StockWorld, fn: unknown, args: object) =>
  call(world, fn, {
    warehouseId: world.warehouseId,
    requestId: `request-${++requests}`,
    ...args,
  });
/** Runs a command that has to work, and returns its entry in the book. */
async function done(world: StockWorld, fn: unknown, args: object) {
  const outcome = expectAllowed(await run(world, fn, args));
  expect(outcome).toMatchObject({ written: true, replayed: false });
  const entry = (await world.get(outcome.historyId as Id<"stockHistory">))!;
  reads(`events.${entry.text.key.split(".")[1]}`, entry.text.values);
  return entry;
}
async function refuses(
  world: StockWorld,
  fn: unknown,
  args: object,
  code: string,
) {
  const outcome = expectAllowed(await run(world, fn, args));
  expect(outcome).toMatchObject({ written: false, error: { code } });
  reads(`errors.${code}`, (outcome.error as { values?: Values }).values);
}
const undo = (world: StockWorld, entry: Entry) =>
  run(world, history.undo, { historyId: entry._id });
async function undone(world: StockWorld, entry: Entry) {
  expect(expectAllowed(await undo(world, entry))).toMatchObject({
    written: true,
  });
}
const read = (world: StockWorld, fn: unknown, args: object) =>
  call(world, fn, { warehouseId: world.warehouseId, ...args }).then(
    expectAllowed,
  );
const listed = async (world: StockWorld, fn: unknown, args: object) =>
  (await read(world, fn, args)) as unknown as {
    items: Record<string, unknown>[];
    cursor: string | null;
  };

const at = (world: StockWorld, code: PlaceCode) => world.places[code].id;
async function where(world: StockWorld, id: PalletId) {
  const pallet = (await world.get(id))!;
  const placement = (await world.get(pallet.placementId!))!;
  if (!("slot" in placement)) throw new Error("It has no position");
  const code = placement.positionCode.split("-")[0];
  return `${code} ${placement.slot!.c}.${placement.slot!.l}`;
}
const inA = (world: StockWorld, palletIds: readonly PalletId[]) => ({
  buildingId: world.buildingId,
  palletIds,
});
const planTo = (world: StockWorld, code: PlaceCode, ids: PalletId[]) => ({
  buildingId: world.buildingId,
  moves: ids.map((palletId) => ({ palletId, locationId: at(world, code) })),
});
/** Stands or is expected at a corner, as before pallets had positions. */
const byCorner = (
  world: StockWorld,
  palletId: PalletId,
  code: PlaceCode,
  xMm: number,
  status: "RESERVED" | "STORED" = "RESERVED",
) =>
  world.t.run(async (ctx) => {
    const { id: locationId, zoneId } = world.places[code];
    const { buildingId, floorId } = (await ctx.db.get(zoneId))!;
    return ctx.db.insert("finishedGoodsPlacements", {
      orgId: world.orgA,
      warehouseId: world.warehouseId,
      palletId,
      buildingId,
      floorId,
      zoneId,
      locationId,
      positionCode: `${code}-${xMm}`,
      qrValue: `${code}-${xMm}`,
      xMm,
      yMm: 0,
      zMm: 0,
      widthMm: 300,
      depthMm: 300,
      heightMm: 900,
      rotation: 0,
      status,
      createdAt: 1,
      createdByUserId: world.userA,
      updatedAt: 1,
      updatedByUserId: world.userA,
    });
  });
const grant = (world: StockWorld, permissionCode: string) =>
  world.t.run(async (ctx) => {
    const role = (await ctx.db.query("roles").collect()).find(
      (row) => row.orgId === world.orgA && row.key === "SUPERVISOR",
    )!;
    await ctx.db.insert("rolePermissions", {
      orgId: world.orgA,
      roleId: role._id,
      permissionCode,
    });
  });

describe("moving pallets", () => {
  /** Three on top of each other. */
  async function stacked() {
    const world = await createStockWorld();
    const ids = [
      await world.pallet({ at: ["A01", 0, 0] }),
      await world.pallet({ at: ["A01", 0, 1] }),
      await world.pallet({ at: ["A01", 0, 2] }),
    ] as const;
    return { world, ids };
  }

  it("moves a stack highest first, and back", async () => {
    const { world, ids } = await stacked();
    const [low, middle, high] = ids;
    const now = (code: PlaceCode, palletIds: readonly PalletId[]) => ({
      ...inA(world, palletIds),
      locationId: at(world, code),
    });
    await refuses(world, moves.moveNow, now("A02", [low]), "ON_TOP");
    await refuses(world, moves.moveNow, now("A02", ids), "NOT_ENOUGH_ROOM");
    await refuses(world, moves.moveNow, now("A01", [high]), "ALREADY_THERE");
    await refuses(world, moves.moveNow, now("B01", [high]), "PLACE_ELSEWHERE");
    await refuses(
      world,
      moves.moveNow,
      now("A02", [await world.pallet()]),
      "PALLET_NOT_PLACED",
    );
    const entry = await done(world, moves.moveNow, now("A02", [middle, high]));
    expect(entry).toMatchObject({
      kind: "MOVED",
      lines: [],
      text: { values: { from: "A01", place: "A02", pallets: 2 } },
    });
    // The top one is taken first, so it ends up at the bottom.
    expect(await where(world, high)).toBe("A02 0.0");
    expect(await where(world, middle)).toBe("A02 0.1");
    await undone(world, entry);
    expect(await where(world, high)).toBe("A01 0.2");
    // Not when somebody chose the positions.
    await done(world, moves.moveNow, {
      ...now("A02", [middle, high]),
      slots: [
        { column: 0, level: 0 },
        { column: 0, level: 1 },
      ],
    });
    expect(await where(world, middle)).toBe("A02 0.0");
  });

  it("plans a move, picks it up, notes a problem and puts it down", async () => {
    const { world, ids } = await stacked();
    const [low, middle, high] = ids;
    await refuses(world, moves.plan, planTo(world, "A02", [middle]), "ON_TOP");
    await refuses(
      world,
      moves.plan,
      planTo(world, "A02", [await world.pallet()]),
      "PALLET_NOT_PLACED",
    );
    const planned = await done(
      world,
      moves.plan,
      planTo(world, "A02", [middle, high]),
    );
    expect(planned.kind).toBe("PLANNED");
    // Planned ones on top will be gone by then.
    await done(world, moves.plan, planTo(world, "SH1", [low]));
    expect(await where(world, high)).toBe("A01 0.2");
    const list = await listed(world, moves.list, {
      buildingId: world.buildingId,
    });
    expect(list.items).toHaveLength(3);
    expect(list.items[0]).toMatchObject({
      state: "planned",
      from: { code: "A01" },
      to: { code: "A02" },
      by: { id: world.userA },
      pallet: { product: "Film roll" },
    });

    await refuses(world, moves.pickUp, inA(world, [middle]), "ON_TOP");
    await refuses(world, moves.putBack, inA(world, [high]), "NOT_PICKED_UP");
    const lifted = await done(world, moves.pickUp, inA(world, [high]));
    expect(lifted.palletIds).toEqual([high]);
    await refuses(world, moves.pickUp, inA(world, [high]), "ALREADY_PICKED_UP");
    await refuses(world, moves.cancel, inA(world, [high]), "ALREADY_PICKED_UP");
    await undone(world, lifted);
    await done(world, moves.pickUp, inA(world, [high]));
    await refuses(
      world,
      moves.note,
      { palletIds: [high], text: " " },
      "TEXT_NEEDED",
    );
    await done(world, moves.note, {
      palletIds: [high],
      text: "Lift is broken",
    });
    expect(
      await read(world, handling.pallet, { palletId: high }),
    ).toMatchObject({
      move: { state: "moving", note: "Lift is broken", to: { code: "A02" } },
    });
    const back = await done(world, moves.putBack, inA(world, [high]));
    expect(await where(world, high)).toBe("A01 0.2");
    await undone(world, back);
    const arrived = await done(world, moves.arrive, inA(world, [high]));
    expect(await where(world, high)).toBe("A02 0.0");
    await refuses(world, moves.arrive, inA(world, [high]), "NOT_PLANNED");
    await undone(world, arrived);
    expect(await where(world, high)).toBe("A01 0.2");
  });

  it("puts a moving pallet down somewhere else", async () => {
    const { world, ids } = await stacked();
    const high = ids[2];
    const elsewhere = { ...inA(world, [high]), locationId: at(world, "SH1") };
    await refuses(world, moves.arrive, elsewhere, "NOT_PLANNED");
    await done(world, moves.plan, planTo(world, "A02", [high]));
    await done(world, moves.pickUp, inA(world, [high]));
    await done(world, moves.arrive, elsewhere);
    expect(await where(world, high)).toBe("SH1 0.0");
    const { items } = await listed(world, moves.list, {
      buildingId: world.buildingId,
    });
    expect(items).toEqual([]);
    // Nothing is kept at the place it was planned for.
    const kept = (await world.rows("finishedGoodsPlacements")).filter(
      (row) => row.status === "RESERVED",
    );
    expect(kept).toEqual([]);
  });

  it("stacks planned pallets in the order they arrive", async () => {
    const world = await createStockWorld();
    const first = await world.pallet({ at: ["A01", 0, 0] });
    const second = await world.pallet({ at: ["A01", 1, 0] });
    await done(world, moves.plan, planTo(world, "A02", [first, second]));
    const inA02 = async () =>
      (await world.rows("finishedGoodsPlacements"))
        .filter(
          (row) =>
            row.status !== "RELEASED" && row.locationId === world.places.A02.id,
        )
        .map((row) => ({
          pallet: row.palletId,
          level: "slot" in row ? row.slot?.l : undefined,
          on: row.supportPalletId,
        }));
    const early = await done(world, moves.arrive, inA(world, [second]));
    expect(await inA02()).toEqual([
      { pallet: first, level: 1, on: second },
      { pallet: second, level: 0, on: undefined },
    ]);
    await undone(world, early);
    expect(await inA02()).toEqual([
      { pallet: first, level: 0, on: undefined },
      { pallet: second, level: 1, on: first },
    ]);
    await done(world, moves.arrive, inA(world, [second]));
    await done(world, moves.arrive, inA(world, [first]));
    // The one that came last is on top.
    await refuses(world, moves.plan, planTo(world, "SH1", [second]), "ON_TOP");
    await done(world, moves.plan, planTo(world, "SH1", [first]));
  });

  it("lets nobody ship a pallet from under one that came after it", async () => {
    const world = await createStockWorld();
    for (const l of [0, 1, 2]) await world.pallet({ at: ["A01", 1, l] });
    const ids = [
      await world.pallet({ at: ["SH1", 0, 0] }),
      await world.pallet({ at: ["SH1", 1, 0] }),
      await world.pallet({ at: ["A02", 0, 0] }),
    ];
    await done(world, moves.plan, planTo(world, "A01", ids));
    const column = async () =>
      (await world.rows("finishedGoodsPlacements"))
        .filter(
          (row) =>
            row.status !== "RELEASED" && ids.includes(row.palletId as never),
        )
        .filter((row) => row.locationId === world.places.A01.id)
        .flatMap((row) => ("slot" in row && row.slot ? [{ ...row }] : []))
        .sort((a, b) => a.slot!.l - b.slot!.l);
    const planned = (await column()).map(({ palletId }) => palletId);
    // The middle one comes first, then the lowest, then the highest.
    const order = [planned[1]!, planned[0]!, planned[2]!];
    for (const id of order) await done(world, moves.arrive, inA(world, [id]));
    const stood = await column();
    expect(stood.map(({ palletId }) => palletId)).toEqual(order);
    expect(stood.map(({ supportPalletId }) => supportPalletId)).toEqual([
      undefined,
      order[0],
      order[1],
    ]);
    await refuses(
      world,
      handling.takeOut,
      { ...inA(world, [order[1]!]), reason: "SAMPLE" },
      "ON_TOP",
    );
  });

  it("leaves older pallets on the floor beside each other", async () => {
    const world = await createStockWorld();
    const small = async (xMm: number, status: "RESERVED" | "STORED") => {
      const id = await world.pallet({ size: [300, 300, 900] });
      const placementId = await byCorner(world, id, "A02", xMm, status);
      await world.t.run((ctx) => ctx.db.patch(id, { placementId, status }));
      return id;
    };
    for (const xMm of [0, 450]) await small(xMm, "STORED");
    const third = await small(900, "RESERVED");
    const floor = async () =>
      (await world.rows("finishedGoodsPlacements")).filter(
        ({ status }) => status === "STORED",
      );
    const before = await floor();
    expect(before).toHaveLength(2);
    // The plan has one stack here, but nobody put one on the other.
    await done(world, handling.release, inA(world, [third]));
    expect(await floor()).toEqual(before);
  });

  it("puts nothing on a level that is not there, also when the place is named", async () => {
    const world = await createStockWorld();
    const small = [300, 300, 900] as const;
    await done(world, placeSettings.save, {
      buildingId: world.buildingId,
      locationIds: [at(world, "A02")],
      set: { stackHigh: 1 },
    });
    const [stands, comes] = [
      await world.pallet({ size: small }),
      await world.pallet({ size: small, at: ["A01", 0, 0] }),
    ];
    await done(world, handling.putAway, {
      ...inA(world, [stands]),
      locationId: at(world, "A02"),
      how: "PLACE",
    });
    // A move from before the map: planned by corner, beside the other one.
    const targetPlacementId = await byCorner(world, comes, "A02", 0);
    const pallet = (await world.get(comes))!;
    await world.t.run((ctx) =>
      ctx.db.insert("finishedGoodsMoves", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        palletId: comes,
        sourcePlacementId: pallet.placementId!,
        targetPlacementId,
        sourceUpdatedAt: pallet.updatedAt,
        targetUpdatedAt: pallet.updatedAt,
        palletUpdatedAt: pallet.updatedAt,
        ownerUserId: world.userA,
        status: "RESERVED",
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      }),
    );
    const args = inA(world, [comes]);
    await refuses(world, moves.arrive, args, "PLACE_FULL");
    await refuses(
      world,
      moves.arrive,
      { ...args, locationId: at(world, "A02") },
      "PLACE_FULL",
    );
  });

  it("uses the place that is kept when a planned pallet is just moved", async () => {
    const { world, ids } = await stacked();
    await world.pallet({ at: ["A02", 0, 0] });
    await done(world, moves.plan, planTo(world, "A02", [ids[2]]));
    // The place is full with it, and still takes it.
    await done(world, moves.moveNow, {
      ...inA(world, [ids[2]]),
      locationId: at(world, "A02"),
    });
    expect(await where(world, ids[2])).toBe("A02 0.1");
  });

  it("takes another position than the planned one", async () => {
    const { world, ids } = await stacked();
    await done(world, moves.plan, planTo(world, "SH1", [ids[2]]));
    await done(world, moves.arrive, {
      ...inA(world, [ids[2]]),
      locationId: at(world, "SH1"),
      scanned: "SCAN",
    });
    expect(await where(world, ids[2])).toBe("SH1 0.0");
    await done(world, moves.plan, planTo(world, "SH1", [ids[1]]));
    await done(world, moves.moveNow, {
      ...inA(world, [ids[1]]),
      locationId: at(world, "SH1"),
      slots: [{ column: 1, level: 1 }],
    });
    expect(await where(world, ids[1])).toBe("SH1 1.1");
    expect(
      (await world.rows("finishedGoodsPlacements")).filter(
        ({ status }) => status === "RESERVED",
      ),
    ).toEqual([]);
  });

  it("drops a planned move", async () => {
    const { world, ids } = await stacked();
    await refuses(world, moves.cancel, inA(world, [ids[2]]), "NOT_PLANNED");
    await refuses(
      world,
      moves.note,
      { palletIds: [ids[2]], text: "x" },
      "NOT_PLANNED",
    );
    await done(world, moves.plan, planTo(world, "A02", [ids[2]]));
    const dropped = await done(world, moves.cancel, inA(world, [ids[2]]));
    expect((await world.rows("finishedGoodsMoves"))[0]!.status).toBe(
      "CANCELLED",
    );
    await undone(world, dropped);
    expect((await world.rows("finishedGoodsMoves"))[0]!.status).toBe(
      "RESERVED",
    );
  });

  it("does not plan on top of a pallet that is about to leave", async () => {
    const world = await createStockWorld();
    const a = await world.pallet({ at: ["A02", 0, 0] });
    const b = await world.pallet({ at: ["A01", 0, 0] });
    await refuses(
      world,
      moves.plan,
      {
        buildingId: world.buildingId,
        moves: [
          { palletId: a, locationId: at(world, "SH1") },
          { palletId: b, locationId: at(world, "A02") },
        ],
      },
      "PLACE_FULL",
    );
  });

  it("asks for a scan and for the right", async () => {
    const world = await createStockWorld({ role: "SUPERVISOR" });
    const id = await world.pallet({ at: ["A01", 0, 0] });
    const some = inA(world, [id]);
    const locationId = at(world, "A02");
    for (const [fn, args] of [
      [moves.plan, planTo(world, "A02", [id])],
      [moves.moveNow, { ...some, locationId }],
      [moves.pickUp, some],
      [moves.putBack, some],
      [moves.cancel, some],
      [moves.arrive, some],
      [moves.note, { palletIds: [id], text: "x" }],
    ] as const)
      expectDenied(await run(world, fn, args));
    await grant(world, "stock.pallets.move");
    await world.t.run((ctx) =>
      ctx.db.insert("stockSettings", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        suggest: "SAME",
        scanLabels: true,
        countEveryDays: 30,
        expirySoonDays: 30,
        shortShipments: "KEEP",
        secondApprover: false,
        blindCounts: false,
        overReceivePercent: 0,
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      }),
    );
    await refuses(world, moves.moveNow, { ...some, locationId }, "SCAN_FIRST");
    await done(world, moves.plan, planTo(world, "A02", [id]));
    await refuses(world, moves.arrive, some, "SCAN_FIRST");
    await done(world, moves.arrive, { ...some, scanned: "SCAN" });
  });
});

describe("limits of a place", () => {
  const save = (world: StockWorld, codes: PlaceCode[], set: object) => ({
    buildingId: world.buildingId,
    locationIds: codes.map((code) => at(world, code)),
    set,
  });
  const settings = (world: StockWorld) => world.rows("stockPlaceSettings");

  it("closes places and opens them again", async () => {
    const world = await createStockWorld();
    const closed = await done(
      world,
      placeSettings.save,
      save(world, ["A01", "A02"], { closedReason: " Floor  repair " }),
    );
    expect(closed).toMatchObject({
      kind: "SETTINGS",
      reason: "Floor repair",
      text: { key: "pallets.closed", values: { places: 2 } },
    });
    expect(closed.locationIds).toEqual([at(world, "A01"), at(world, "A02")]);
    expect(await settings(world)).toMatchObject([
      { closedReason: "Floor repair" },
      { closedReason: "Floor repair" },
    ]);
    const opened = await done(
      world,
      placeSettings.save,
      save(world, ["A01"], { closedReason: null }),
    );
    expect(opened.text.key).toBe("pallets.opened");
    expect((await settings(world))[0]!.closedReason).toBeUndefined();
    await undone(world, opened);
    expect((await settings(world))[0]!.closedReason).toBe("Floor repair");
    await undone(world, closed);
    expect(await settings(world)).toEqual([]);
  });

  it("changes limits only when today's pallets still fit", async () => {
    const world = await createStockWorld();
    const far = await world.pallet({ at: ["A01", 1, 0] });
    await world.pallet({ at: ["A01", 1, 1] });
    await world.pallet({ at: ["SH1", 0, 0] });
    await world.pallet({ at: ["SH1", 1, 0] });
    const no = (set: object, code: string, codes: PlaceCode[] = ["A01"]) =>
      refuses(world, placeSettings.save, save(world, codes, set), code);
    await no({ stackHigh: 1 }, "STACKS_TOO_HIGH");
    await no(
      { palletWidthMm: 2_200, palletDepthMm: 1_100 },
      "TOO_MANY_STACKS",
      ["SH1"],
    );
    await no({ stackHigh: 3, palletHeightMm: 3_000 }, "STACKS_TOO_HIGH");
    await no({ palletWidthMm: 2_900 }, "PLACE_TOO_SMALL", ["A02"]);
    await no({}, "NOTHING_CHANGED");
    await no({ stackHigh: 2.5 }, "LEVELS_INVALID");
    await no({ palletWidthMm: 5 }, "SIZE_INVALID");
    await no({ palletHeightMm: 9_000 }, "SIZE_INVALID");
    await no({ closedReason: " " }, "REASON_NEEDED");
    await no({ closedReason: "x".repeat(200) }, "TEXT_TOO_LONG");
    await no({ stackHigh: 1 }, "NO_PLACES", []);
    await no({ stackHigh: 1 }, "PLACE_ELSEWHERE", ["B01"]);
    const many = await world.t.run((ctx) =>
      Promise.all(
        Array.from({ length: 61 }, (_, i) =>
          ctx.db.insert("locations", {
            orgId: world.orgA,
            warehouseId: world.warehouseId,
            code: `X${i}`,
            locationType: "FLOOR_BLOCK",
            status: "ACTIVE",
            buildingId: world.buildingId,
          }),
        ),
      ),
    );
    await refuses(
      world,
      placeSettings.save,
      { ...save(world, [], { stackHigh: 1 }), locationIds: many },
      "TOO_MANY_PLACES",
    );

    // One wide position is left, so the stack moves to it.
    const entry = await done(
      world,
      placeSettings.save,
      save(world, ["A01"], { palletWidthMm: 2_200, stackHigh: 2 }),
    );
    expect(entry.text.key).toBe("pallets.limits");
    expect(await where(world, far)).toBe("A01 0.0");
    await undone(world, entry);
    expect(await where(world, far)).toBe("A01 1.0");
  });

  it("names the first of several places that do not fit", async () => {
    const world = await createStockWorld();
    for (const l of [0, 1]) {
      await world.pallet({ at: ["A01", 0, l] });
      await world.pallet({ at: ["A02", 0, l] });
    }
    await refuses(
      world,
      placeSettings.save,
      save(world, ["A01", "A02"], { stackHigh: 1 }),
      "SETTINGS_DO_NOT_FIT",
    );
  });

  it("sets the storage conditions of a place, in place of the plan's", async () => {
    const world = await createStockWorld();
    const pallet = await world.pallet({ product: "label" });
    const put = (code: PlaceCode) => ({
      buildingId: world.buildingId,
      palletIds: [pallet],
      locationId: at(world, code),
      how: "RESERVE",
    });
    const cool = await done(
      world,
      placeSettings.save,
      save(world, ["A01"], { condition: " cool " }),
    );
    expect(cool.text.key).toBe("pallets.limits");
    expect(await settings(world)).toMatchObject([{ condition: "COOL" }]);
    await refuses(world, handling.putAway, put("A01"), "PLACE_CONDITION");
    await done(
      world,
      placeSettings.save,
      save(world, ["A01"], { condition: "any" }),
    );
    expect(await settings(world)).toMatchObject([{ condition: "ANY" }]);
    await done(world, handling.putAway, put("A01"));
    await done(
      world,
      placeSettings.save,
      save(world, ["A01"], { condition: null }),
    );
    expect((await settings(world))[0]!.condition).toBeUndefined();
  });

  it("needs the right to change places", async () => {
    const world = await createStockWorld({ role: "SUPERVISOR" });
    expectDenied(
      await run(
        world,
        placeSettings.save,
        save(world, ["A01"], { stackHigh: 1 }),
      ),
    );
  });
});

describe("problems", () => {
  it("are reported by anybody who works with the stock, and settled", async () => {
    const world = await createStockWorld({ role: "SUPERVISOR" });
    const id = await world.pallet({ at: ["A01", 0, 0] });
    const report = {
      buildingId: world.buildingId,
      reason: "DAMAGED",
      palletId: id,
      locationId: at(world, "A01"),
      text: "Wrap is torn",
    };
    const no = (args: object, code: string) =>
      refuses(world, problems.report, { ...report, ...args }, code);
    await no({}, "NOT_ALLOWED");
    await grant(world, "stock.count");
    await no({ reason: "BORED" }, "REASON_NEEDED");
    await no({ text: "x".repeat(501) }, "TEXT_TOO_LONG");
    await no({ palletId: undefined, locationId: undefined }, "NOTHING_CHOSEN");
    await no({ locationId: at(world, "B01") }, "PLACE_ELSEWHERE");
    const reported = await done(world, problems.report, report);
    expect(reported).toMatchObject({
      kind: "SETTINGS",
      palletIds: [id],
      locationIds: [at(world, "A01")],
    });
    const open = await listed(world, problems.list, {
      buildingId: world.buildingId,
    });
    expect(open.items).toMatchObject([
      {
        number: "R-000001",
        reason: "DAMAGED",
        text: "Wrap is torn",
        pallet: { id },
        place: { code: "A01" },
      },
    ]);
    for (const page of [
      await read(world, handling.pallet, { palletId: id }),
      await read(world, handling.place, { locationId: at(world, "A01") }),
    ])
      expect(page.problems).toHaveLength(1);

    const problemId = open.items[0]!.id;
    expectDenied(await run(world, problems.settle, { problemId }));
    await grant(world, "stock.approve");
    const settled = await done(world, problems.settle, {
      problemId,
      note: "Wrapped again",
    });
    await refuses(world, problems.settle, { problemId }, "PROBLEM_SETTLED");
    const left = await listed(world, problems.list, {
      buildingId: world.buildingId,
    });
    expect(left.items).toEqual([]);
    expect(await world.rows("stockProblems")).toMatchObject([
      {
        status: "SETTLED",
        settledNote: "Wrapped again",
        settledByUserId: world.userA,
      },
    ]);
    await undone(world, settled);
    await undone(world, reported);
    await world.t.run((ctx) =>
      ctx.db.patch(problemId as Id<"stockProblems">, {
        warehouseId: world.warehouses.bravoA,
      }),
    );
    await refuses(world, problems.settle, { problemId }, "PROBLEM_NOT_FOUND");
    expect((await world.rows("stockProblems"))[0]!.status).toBe("CANCELLED");
  });
});

describe("the book", () => {
  /** Entries as they would be after some days of work. */
  async function book() {
    const world = await createStockWorld();
    const ids = [await world.pallet(), await world.pallet()];
    const put = await done(world, handling.putAway, {
      ...inA(world, ids),
      locationId: at(world, "A01"),
      how: "PLACE",
    });
    const held = await done(world, handling.hold, {
      ...inA(world, [ids[0]!]),
      reason: "DAMAGED",
      on: true,
    });
    const out = await done(world, handling.takeOut, {
      ...inA(world, [ids[1]!]),
      reason: "LOST",
    });
    return { world, ids, put, held, out };
  }
  const entriesOf = async (world: StockWorld, args: object = {}) =>
    listed(world, history.entries, { buildingId: world.buildingId, ...args });

  it("is read a page at a time, newest first, also with the same time", async () => {
    const { world, put, held, out } = await book();
    // Three changes in one millisecond.
    await world.t.run(async (ctx) => {
      for (const { _id } of [put, held, out])
        await ctx.db.patch(_id, { at: put.at });
    });
    const seen: unknown[] = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<typeof entriesOf>> = await entriesOf(
        world,
        { limit: 1, ...(cursor ? { cursor } : {}) },
      );
      seen.push(...page.items.map(({ id }) => id));
      cursor = page.cursor;
    } while (cursor);
    expect(seen).toEqual([out._id, held._id, put._id]);
    expect(await entriesOf(world, { cursor: "nonsense" })).toEqual({
      items: [],
      cursor: null,
    });
  });

  it("can be narrowed down by kind, person and day", async () => {
    const { world, put, held, out } = await book();
    await world.t.run((ctx) => ctx.db.patch(put._id, { at: put.at - 3 * DAY }));
    const found = async (args: object) =>
      (await entriesOf(world, args)).items.map(({ id }) => id);
    expect(await found({ kinds: ["HOLD", "WRITTEN_OFF"] })).toEqual([
      out._id,
      held._id,
    ]);
    expect(await found({ byUserId: world.userA, kinds: ["HOLD"] })).toEqual([
      held._id,
    ]);
    const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    expect(await found({ to: day(put.at - 2 * DAY) })).toEqual([put._id]);
    expect(await found({ from: day(put.at - DAY) })).toEqual([
      out._id,
      held._id,
    ]);
  });

  it("shows what touched a pallet, a place or a product", async () => {
    const { world, ids, put, held, out } = await book();
    const about = async (subject: string) =>
      (await listed(world, history.about, { subject })).items.map(
        ({ id }) => id,
      );
    expect(await about(ids[0]!)).toEqual([held._id, put._id]);
    expect(await about(at(world, "A01"))).toEqual([out._id, put._id]);
    expect(await about(world.products.film)).toHaveLength(3);
  });

  it("shows one change, and what has to be undone first", async () => {
    const { world, ids, put, held, out } = await book();
    const page = (entry: Entry) =>
      read(world, history.entry, { historyId: entry._id });
    expect(await page(out)).toMatchObject({
      kind: "WRITTEN_OFF",
      reason: "LOST",
      by: { id: world.userA },
      lines: [{ name: "Film roll", sku: "FILM", pieces: -100, value: 0 }],
      pallets: [{ id: ids[1] }],
      places: [{ code: "A01" }],
      undo: null,
    });
    expect(await page(put)).toMatchObject({
      undo: { code: "CHANGED_SINCE", later: { id: out._id } },
    });
    await refuses(world, history.undo, { historyId: put._id }, "CHANGED_SINCE");
    await undone(world, out);
    await undone(world, held);
    await undone(world, put);
    expect(await page(put)).toMatchObject({
      undone: { by: { id: world.userA } },
      undo: { code: "UNDONE_ALREADY" },
    });
    await refuses(
      world,
      history.undo,
      { historyId: put._id },
      "UNDONE_ALREADY",
    );
  });

  it("lets somebody undo only what they could have done, and hides costs", async () => {
    const world = await createStockWorld({ role: "SUPERVISOR" });
    const id = await world.pallet({ at: ["A01", 0, 0] });
    await grant(world, "stock.approve");
    const entry = await done(world, handling.takeOut, {
      ...inA(world, [id]),
      reason: "LOST",
    });
    const page = await read(world, history.entry, { historyId: entry._id });
    expect(page.undo).toBeNull();
    expect((page.lines as object[])[0]).not.toHaveProperty("value");
    await world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("rolePermissions").collect())
        if (row.permissionCode === "stock.approve")
          await ctx.db.delete(row._id);
    });
    await grant(world, "stock.pallets.move");
    expect(
      await read(world, history.entry, { historyId: entry._id }),
    ).toMatchObject({ undo: { code: "NOT_ALLOWED" } });
    await refuses(world, history.undo, { historyId: entry._id }, "NOT_ALLOWED");
  });

  it("says so when a change was too large to keep what undoing needs", async () => {
    const { world, out } = await book();
    await world.t.run((ctx) => ctx.db.patch(out._id, { undoId: undefined }));
    await refuses(world, history.undo, { historyId: out._id }, "TOO_LONG_AGO");
  });

  it("does not show another warehouse's changes", async () => {
    const { world, put } = await book();
    await world.t.run((ctx) =>
      ctx.db.patch(put._id, { warehouseId: world.warehouses.bravoA }),
    );
    expect(await read(world, history.entry, { historyId: put._id })).toBeNull();
    await refuses(
      world,
      history.undo,
      { historyId: put._id },
      "ENTRY_NOT_FOUND",
    );
  });
});

describe("texts", () => {
  it("has a text for what the kernel says when an undo fails", () => {
    for (const code of ["TAKEN", "NOTHING_BELOW", "NO_LONGER_FITS"])
      reads(`errors.UNDO_${code}`, { place: "A01" });
  });

  it("has a text for every reason", () => {
    const { OUT_REASONS, OWN_REASONS, CAME_BACK_HOLD, ...lists } = reasonCodes;
    const codes = [
      ...Object.keys(OUT_REASONS),
      ...Object.values(OWN_REASONS),
      CAME_BACK_HOLD,
      ...Object.values(lists).flatMap((list) =>
        Array.isArray(list) ? (list as string[]) : [],
      ),
    ];
    expect(codes.length).toBeGreaterThan(30);
    for (const code of codes) reads(`reasons.${code}`);
  });
});
