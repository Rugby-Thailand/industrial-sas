import { v } from "convex/values";
import { describe, expect, it } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import { inventoryWriter } from "../../convex/lib/inventoryWriter";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../../convex/lib/tenantFunctions";
import { palletRetirementPatch } from "../../convex/model/finishedGoods/palletLifecycle";
import { seatsOf } from "../../convex/model/stock/assemble";
import * as board from "../../convex/stock/board";
import { stockCommand, type StockEvent } from "../../convex/stock/command";
import type { StockRefusal } from "../../convex/stock/shared";
import { openPlaces } from "../../convex/stock/places";
import { seating } from "../../convex/stock/seating";
import { undoChange, undoProblem } from "../../convex/stock/undoing";
import {
  call,
  createStockWorld,
  expectAllowed,
  type StockWorld,
} from "../fixtures/stock-world";

type Pallet = Doc<"finishedGoodsPallets">;
type Step = (
  ctx: TenantFunctionContext,
  seats: ReturnType<typeof seating>,
) => Promise<StockRefusal | void>;

let requests = 0;
/** Runs one stock command that is only here for the test. */
async function change(
  world: StockWorld,
  step: Step,
  event: Partial<StockEvent> = {},
) {
  const fn = mutationWithOrg({
    writer: inventoryWriter,
    args: { warehouseId: v.id("warehouses"), requestId: v.string() },
    returns: v.any(),
    permissionCode: "stock.pallets.move",
    target: { table: "finishedGoodsPallets" },
    warehouseId: (args) => args.warehouseId,
    handler: (ctx, args) =>
      stockCommand(ctx, args, "stock.test", "stockHistory", async (inner) => {
        const seats = seating(inner, args.warehouseId);
        const refusal = await step(inner, seats);
        if (refusal) return refusal;
        return {
          documentId: "test",
          event: {
            buildingId: world.buildingId,
            kind: "MOVED",
            key: "pallets.moved",
            ...event,
          },
        };
      }),
  });
  return expectAllowed(
    await call(world, fn, {
      warehouseId: world.warehouseId,
      requestId: `request-${++requests}`,
    }),
  ) as { written: boolean; historyId?: Id<"stockHistory">; error?: unknown };
}

async function undo(world: StockWorld, historyId: Id<"stockHistory">) {
  const fn = mutationWithOrg({
    writer: inventoryWriter,
    args: { warehouseId: v.id("warehouses") },
    returns: v.any(),
    permissionCode: "stock.pallets.move",
    target: { table: "stockHistory" },
    warehouseId: (args) => args.warehouseId,
    handler: async (ctx) => {
      const entry = await ctx.tenantDb.getX<Doc<"stockHistory">>(
        "stockHistory",
        historyId,
      );
      const problem = await undoProblem(ctx, entry);
      if (!problem) await undoChange(ctx, entry);
      return problem;
    },
  });
  return expectAllowed(
    await call(world, fn, { warehouseId: world.warehouseId }),
  );
}
const undone = async (world: StockWorld, id: Id<"stockHistory">) =>
  expect(await undo(world, id)).toBeNull();

const docs = (ctx: TenantFunctionContext, ids: readonly string[]) =>
  Promise.all(
    ids.map((id) => ctx.tenantDb.getX<Pallet>("finishedGoodsPallets", id)),
  );
const ship =
  (ids: readonly Id<"finishedGoodsPallets">[]): Step =>
  async (ctx, seats) => {
    for (const pallet of await docs(ctx, ids)) {
      await seats.letGo(pallet);
      await ctx.tenantDb.patch("finishedGoodsPallets", pallet._id, {
        placementId: undefined,
        ...palletRetirementPatch("SHIPPED", Date.now()),
      });
    }
    await seats.settle();
  };
const store =
  (
    world: StockWorld,
    ids: readonly Id<"finishedGoodsPallets">[],
    code: keyof StockWorld["places"],
  ): Step =>
  async (ctx, seats) => {
    const open = await seats.places.open(world.places[code].id);
    await seats.store(await docs(ctx, ids), open!);
    await seats.settle();
  };

/** Where the pallets of a place stand, as the map puts it together. */
async function seatsIn(world: StockWorld, code: keyof StockWorld["places"]) {
  const { zoneId, id } = world.places[code];
  const [part, layout] = await Promise.all([
    call(world, board.stock, {
      warehouseId: world.warehouseId,
      zoneIds: [zoneId],
    }).then(expectAllowed),
    call(world, board.layout, {
      warehouseId: world.warehouseId,
      buildingId: code === "B01" ? world.otherBuildingId : world.buildingId,
    }).then(expectAllowed),
  ]);
  const { holds, pallets } = part as unknown as {
    holds: Parameters<typeof seatsOf>[2];
    pallets: { id: string }[];
  };
  const place = (layout as unknown as board.BoardLayout).places.find(
    (p) => p.id === id,
  )!;
  return seatsOf(
    place,
    {},
    holds,
    new Map(pallets.map((p) => [p.id, p])) as unknown as Parameters<
      typeof seatsOf
    >[3],
  ).map((s) => [s.pallet.code, s.c, s.l, s.state]);
}

describe("stock commands", () => {
  it("puts pallets on the free positions and records what changed", async () => {
    const world = await createStockWorld();
    await world.pallet({ at: ["A01", 0, 0] });
    const waiting = [await world.pallet({ lot: "L1" }), await world.pallet()];

    const outcome = await change(world, store(world, waiting, "A01"), {
      kind: "PUT_AWAY",
      key: "pallets.placed",
    });
    expect(outcome.written).toBe(true);
    expect(await seatsIn(world, "A01")).toEqual([
      ["P-000001", 0, 0, "stored"],
      ["P-000003", 0, 1, "stored"],
      ["P-000002", 1, 0, "stored"],
    ]);

    const [entry] = await world.rows("stockHistory");
    expect(entry).toMatchObject({
      kind: "PUT_AWAY",
      lines: [],
      palletIds: waiting,
      locationIds: [world.places.A01.id],
      text: { key: "pallets.placed", values: {} },
    });
    const subjects = await world.rows("stockHistorySubjects");
    expect(new Set(subjects.map((row) => row.subject))).toEqual(
      new Set(["test", world.places.A01.id, world.products.film, ...waiting]),
    );
  });

  it("closes the gap when a pallet leaves the middle of a stack", async () => {
    const world = await createStockWorld();
    const ids = [
      await world.pallet({ at: ["A01", 0, 0] }),
      await world.pallet({ at: ["A01", 0, 1] }),
      await world.pallet({ at: ["A01", 0, 2] }),
    ];
    const shelf = [
      await world.pallet({ at: ["SH1", 0, 0] }),
      await world.pallet({ at: ["SH1", 0, 1] }),
    ];
    const outcome = await change(world, ship([ids[1]!, shelf[0]!]), {
      kind: "SHIPPED",
    });
    expect(await seatsIn(world, "A01")).toEqual([
      ["P-000001", 0, 0, "stored"],
      ["P-000003", 0, 1, "stored"],
    ]);
    // A shelf has a board for every level.
    expect(await seatsIn(world, "SH1")).toEqual([["P-000005", 0, 1, "stored"]]);

    const [entry] = await world.rows("stockHistory");
    expect(entry?.lines).toEqual([
      { productId: world.products.film, pallets: -2, pieces: -200, value: 0 },
    ]);
    expect(await world.rows("stockDailyFlow")).toMatchObject([
      { kind: "SHIPPED", pallets: -2, pieces: -200, reason: "" },
    ]);
    expect(await world.rows("finishedGoodsDailyStats")).toMatchObject([
      { palletsIn: 0, palletsOut: 2 },
    ]);

    await undone(world, outcome.historyId!);
    expect(await seatsIn(world, "A01")).toEqual([
      ["P-000001", 0, 0, "stored"],
      ["P-000002", 0, 1, "stored"],
      ["P-000003", 0, 2, "stored"],
    ]);
    expect(await seatsIn(world, "SH1")).toHaveLength(2);
    expect(await world.rows("stockDailyFlow")).toMatchObject([
      { pallets: 0, pieces: 0 },
    ]);
    // Taken off the day again, and not counted as new pallets.
    expect(await world.rows("finishedGoodsDailyStats")).toEqual([]);
    expect(await undo(world, outcome.historyId!)).toEqual({
      code: "UNDONE_ALREADY",
    });
  });

  it("keeps a planned move apart from where the pallet stands", async () => {
    const world = await createStockWorld();
    const id = await world.pallet({ at: ["A01", 0, 0] });
    await change(world, async (ctx, seats) => {
      const open = await seats.places.open(world.places.A02.id);
      await seats.plan(await docs(ctx, [id]), open!);
    });
    expect(await seatsIn(world, "A01")).toEqual([["P-000001", 0, 0, "stored"]]);
    expect(await seatsIn(world, "A02")).toEqual([["P-000001", 0, 0, "target"]]);

    const move = async () => (await world.rows("finishedGoodsMoves"))[0]!;
    const planned = await move();
    await change(world, (_ctx, seats) => seats.pickUp([planned]));
    const moving = await move();
    expect(moving).toMatchObject({ status: "IN_TRANSIT" });
    await change(world, async (_ctx, seats) => {
      await seats.arrive([moving], { verified: "SCAN" });
      await seats.settle();
    });
    expect(await seatsIn(world, "A01")).toEqual([]);
    expect(await seatsIn(world, "A02")).toEqual([["P-000001", 0, 0, "stored"]]);
    expect(await move()).toMatchObject({ status: "COMPLETED" });
    expect(await world.get(id)).toMatchObject({ status: "STORED" });
  });

  it("does not undo what a later change builds on, and names it", async () => {
    const world = await createStockWorld();
    const id = await world.pallet();
    const first = await change(world, store(world, [id], "A01"), {
      kind: "PUT_AWAY",
      key: "pallets.placed",
    });
    const second = await change(world, store(world, [id], "A02"));
    expect(await undo(world, first.historyId!)).toMatchObject({
      code: "CHANGED_SINCE",
      later: { _id: second.historyId, text: { key: "pallets.moved" } },
    });
    await undone(world, second.historyId!);
    await undone(world, first.historyId!);
    expect(await world.get(id)).toMatchObject({ status: "AWAITING_PLACEMENT" });
    expect((await world.get(id))?.storedAt).toBeUndefined();
    expect(await seatsIn(world, "A01")).toEqual([]);
  });

  it("does not put a pallet back where another one stands now", async () => {
    const world = await createStockWorld();
    const [out, next] = [
      await world.pallet({ at: ["A02", 0, 0] }),
      await world.pallet(),
    ];
    const shipped = await change(world, ship([out]), { kind: "SHIPPED" });
    await change(world, store(world, [next], "A02"));
    await expect(undo(world, shipped.historyId!)).rejects.toMatchObject({
      data: { code: "UNDO_TAKEN", values: { place: "A02" } },
    });
    expect(await world.get(out)).toMatchObject({ retirementKind: "SHIPPED" });
  });

  it("rolls back a change in a place that has to stay still", async () => {
    const world = await createStockWorld();
    const id = await world.pallet({ at: ["A01", 0, 0] });
    await world.t.run(async (ctx) => {
      const shared = {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        buildingId: world.buildingId,
      };
      const stamps = {
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      };
      const countId = await ctx.db.insert("stockCounts", {
        ...shared,
        number: "C-000001",
        status: "OPEN",
        scope: { kind: "BUILDING" },
        blind: true,
        still: true,
        places: 1,
        counted: 0,
        ...stamps,
      });
      await ctx.db.insert("stockCountLines", {
        ...shared,
        countId,
        locationId: world.places.A01.id,
        order: 0,
        status: "WAITING",
        active: true,
        still: true,
        expected: [id],
        missing: [],
        found: [],
      });
    });
    await expect(change(world, ship([id]))).rejects.toMatchObject({
      data: { code: "PLACE_BEING_COUNTED", values: { place: "A01" } },
    });
    expect((await world.get(id))?.retiredAt).toBeUndefined();
  });

  it("reads the same place with and without the derived rows", async () => {
    const world = await createStockWorld();
    await world.pallet({
      at: ["A01", 0, 0],
      lot: "L1",
      expiresOn: "2027-01-31",
    });
    await world.pallet({ at: ["A01", 1, 0], holdReason: "DAMAGED" });
    const read = async (direct: boolean) => {
      const fn = mutationWithOrg({
        args: { warehouseId: v.id("warehouses") },
        returns: v.any(),
        permissionCode: "stock.pallets.move",
        target: { table: "locations" },
        warehouseId: (args) => args.warehouseId,
        handler: async (ctx, args) => {
          const places = openPlaces(ctx, args.warehouseId, { direct });
          const open = await places.open(world.places.A01.id);
          return open && { seats: open.seats, place: open.place };
        },
      });
      return expectAllowed(
        await call(world, fn, { warehouseId: world.warehouseId }),
      );
    };
    const first = await read(true);
    expect(first).toMatchObject({
      place: { code: "A01", load: { high: 3, grid: [2, 1] } },
      seats: [
        { c: 0, l: 0, state: "stored", pallet: { lot: "L1", h: 1_000 } },
        { c: 1, l: 0, pallet: { hold: "DAMAGED" } },
      ],
    });
    // Writing to the place makes its derived row; a ready warehouse uses it.
    const next = await world.pallet();
    await change(world, store(world, [next], "A01"));
    await world.t.run((ctx) =>
      ctx.db.insert("storageZoneOccupancyReadiness", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        version: 3,
        ready: true,
      } as Doc<"storageZoneOccupancyReadiness">),
    );
    const derived = await read(false);
    expect(derived).toEqual(await read(true));
  });
});

describe("finding a code", () => {
  const find = async (world: StockWorld, code: string) =>
    expectAllowed(
      await call(world, board.find, { warehouseId: world.warehouseId, code }),
    );

  it("knows labels, printed codes and short codes", async () => {
    const world = await createStockWorld();
    const id = await world.pallet({ at: ["B01", 0, 0] });
    const pallet = {
      kind: "pallet",
      id,
      placeId: world.places.B01.id,
      buildingId: world.otherBuildingId,
    };
    for (const code of [`ISAS:PALLET:1:${id}`, "P-000001", "p-1", " 1 "])
      expect(await find(world, code)).toMatchObject(pallet);
    const place = { kind: "place", id: world.places.SH1.id, active: true };
    expect(await find(world, "sh1")).toMatchObject(place);
    expect(
      await find(world, `ISAS:LOCATION:1:${world.places.SH1.id}`),
    ).toMatchObject(place);
    expect(await find(world, "ZZZ")).toBeNull();
  });
});
