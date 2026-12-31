/** Storing with a phone: the spot that is offered, and what the rules refuse. */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import type { StepState } from "../../convex/model/stock/flow";
import * as dayChecks from "../../convex/stock/dayChecks";
import { ZONE_OCCUPANCY_VERSION } from "../../convex/lib/zoneOccupancy";
import type { CompiledLayout } from "../../convex/model/storageMap/language";
import { wayInto, type RowWays } from "../../convex/model/storageMap/palletWay";
import { waysToRow } from "../../convex/model/storageMap/rowWays";
import * as board from "../../convex/stock/board";
import * as handling from "../../convex/stock/handling";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
import * as problems from "../../convex/stock/problems";
import * as settings from "../../convex/stock/settings";
import * as storing from "../../convex/stock/storing";
import { expectRefused } from "../fixtures/domain-results";
import { insertPackJob, usualPallet } from "../fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  expectAllowed,
  expectWritten,
  type PlaceCode,
} from "../fixtures/stock-world";

type PalletId = Id<"finishedGoodsPallets">;
type Spot = { id: Id<"locations">; code: string };
type Refused = {
  code: string;
  values?: Record<string, string | number>;
} | null;
interface Answer {
  readonly rules: Record<"store" | "label" | "count", StepState>;
  readonly building: { code: string } | null;
  readonly pallet: null | {
    readonly state: string;
    readonly uncounted: boolean;
    readonly place: { code: string } | null;
    readonly stored: { historyId: string } | null;
  };
  readonly spot?: (Spot & { refused: Refused }) | null;
  readonly elsewhere?: boolean;
  readonly row?: { spots: { code: string; held: number; free: number }[] };
  readonly waiting: {
    count: number;
    more: boolean;
    next: { code: string } | null;
    elsewhere: { building: { code: string }; count: number } | null;
  };
}
interface Suggested {
  readonly spot: Spot | null;
  readonly next: Spot | null;
  readonly none: string | null;
  readonly plan: { rows: { name: string }[] } | null;
  readonly ways?: RowWays[];
}

let requests = 0;
async function storeWorld(role?: string) {
  const world = await createStockWorld(role ? { role } : {});
  const { warehouseId, buildingId, products, places } = world;
  await usualPallet(world, products.film);
  const ask = (fn: unknown, args: object = {}) =>
    call(world, fn as Parameters<typeof call>[1], {
      warehouseId,
      requestId: `storing-${++requests}`,
      ...args,
    });
  const spotFor = async (palletId?: PalletId, more: object = {}) =>
    expectAllowed(
      await call(world, storing.spotFor, {
        warehouseId,
        ...(palletId ? { palletId } : {}),
        ...more,
      }),
    ) as unknown as Answer;
  const suggest = async (palletId: PalletId, more: object = {}) =>
    expectAllowed(
      await call(world, storing.suggest, { warehouseId, palletId, ...more }),
    ) as unknown as Suggested;
  const jobId = await insertPackJob(world, "FO-1", {
    productId: products.film,
    ordered: 10_000,
    perPallet: 400,
  });
  /** A full pallet from the bay. */
  const packOne = async (pieces = 400) =>
    (
      expectAllowed(await ask(packing.full, { jobId, buildingId, pieces })) as {
        palletIds: PalletId[];
      }
    ).palletIds[0]!;
  const store = (
    palletId: PalletId,
    place: PlaceCode = "A01",
    more: object = {},
  ) =>
    ask(handling.putAway, {
      buildingId,
      locationId: places[place].id,
      palletIds: [palletId],
      how: "PLACE",
      ...more,
    });
  /** "Can skip" is what a new warehouse has, so there is nothing to save. */
  const rule = async (flow: Record<string, StepState>) => {
    if (Object.values(flow).every((state) => state === "skip")) return;
    expectWritten(await ask(settings.save, { set: { flow } }));
  };
  const load = (palletIds: PalletId[], more: object = {}) =>
    ask(loads.put, { buildingId, palletIds, ...more });
  return {
    ...{ world, ask, spotFor, suggest, packOne, store, rule, load },
    ...{ places, jobId },
  };
}

describe("the spot that is offered", () => {
  it("keeps the same product together, as on the map", async () => {
    const { world, spotFor, suggest, packOne, places } = await storeWorld();
    await world.pallet({ at: ["A02", 0, 0] });
    const palletId = await packOne();
    const found = await suggest(palletId);
    expect(found.spot?.code).toBe("A02");
    expect(found.next?.code).not.toBe("A02");
    expect(found.plan?.rows.map(({ name }) => name)).toContain("A02");
    // Without a spot named, the live question looks at none.
    expect((await spotFor(palletId)).spot).toBeUndefined();
    const answer = await spotFor(palletId, { spot: places.A02.id });
    expect(answer.spot).toMatchObject({ code: "A02", refused: null });
    expect(answer.row?.spots).toEqual([
      expect.objectContaining({ code: "A02", held: 1, free: 1 }),
    ]);
  });

  it("brings the way to its row, as the whole layout would give it", async () => {
    const { world, suggest, packOne, places } = await storeWorld();
    const { warehouseId, buildingId } = world;
    await world.drawDoor();
    await world.pallet({ at: ["A02", 0, 0] });
    const palletId = await packOne();
    const { spot, next, ways } = await suggest(palletId);
    const layout = expectAllowed(
      await call(world, board.layout, { warehouseId, buildingId }),
    ) as unknown as CompiledLayout;
    // Both rows, so that the next one is there at once too.
    expect(ways).toEqual(
      [spot!, next!].map(({ code }) => waysToRow(layout, code)),
    );
    const way = wayInto(ways![0]!, "A02")!;
    expect(way[0]![1]).toBeGreaterThan(24);
    expect(way.at(-1)).toEqual([5.65, 1.6]);
    // For a spot that somebody chose, only that is asked.
    const chosen = await suggest(palletId, { planOf: places.DRY.id });
    expect(chosen).toMatchObject({ spot: null, next: null });
    expect(chosen.ways).toEqual([waysToRow(layout, "DRY")]);
  });

  it("says when another phone took the chosen spot, and offers the next", async () => {
    const { world, spotFor, suggest, packOne, store, places } =
      await storeWorld();
    const mine = await packOne();
    const theirs = await packOne();
    await world.pallet({ at: ["A02", 0, 0] });
    const before = await spotFor(mine, { spot: places.A02.id });
    expect(before.spot).toMatchObject({ code: "A02", refused: null });
    // The other phone is faster.
    expectWritten(await store(theirs, "A02"));
    expectRefused(await store(mine, "A02"), "PLACE_FULL");
    const after = await spotFor(mine, { spot: places.A02.id });
    expect(after.spot?.refused).toEqual({
      code: "PLACE_FULL",
      values: { place: "A02" },
    });
    const next = await suggest(mine, { not: places.A02.id });
    expect(next.spot?.code).toBeDefined();
    expect(next.spot?.code).not.toBe("A02");
  });

  it("says why a chosen spot cannot be used, with its values", async () => {
    const { world, spotFor, packOne, places } = await storeWorld();
    await world.t.run((ctx) =>
      ctx.db.insert("stockPlaceSettings", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        buildingId: world.buildingId,
        locationId: places.A01.id,
        closedReason: "Wet floor",
        createdAt: Date.now(),
        createdByUserId: world.userA,
        updatedAt: Date.now(),
        updatedByUserId: world.userA,
      }),
    );
    const answer = await spotFor(await packOne(), { spot: "a01" });
    expect(answer.spot?.refused).toEqual({
      code: "PLACE_CLOSED",
      values: { place: "A01", reason: "Wet floor" },
    });
  });

  it("leaves a spot alone that was reported as taken", async () => {
    const { world, ask, suggest, packOne, places } = await storeWorld();
    await world.pallet({ at: ["A02", 0, 0] });
    const palletId = await packOne();
    expectWritten(
      await ask(problems.report, {
        buildingId: world.buildingId,
        locationId: places.A02.id,
        reason: "WRONG_SPOT",
      }),
    );
    expect((await suggest(palletId)).spot?.code).not.toBe("A02");
  });

  it("does not offer what somebody passed over, until nothing else is left", async () => {
    const { suggest, packOne, places } = await storeWorld();
    const palletId = await packOne();
    const first = (await suggest(palletId)).spot!;
    const second = await suggest(palletId, {
      skip: [first.id],
      not: first.id,
    });
    expect(second.spot?.code).not.toBe(first.code);
    const all = Object.values(places).map(({ id }) => id);
    expect((await suggest(palletId, { skip: all })).spot).not.toBeNull();
  });

  it("says where a stored pallet stands, with an undo for whoever stored it", async () => {
    const { spotFor, packOne, store } = await storeWorld();
    const palletId = await packOne();
    const next = await packOne();
    expectWritten(await store(palletId));
    const answer = await spotFor(palletId);
    expect(answer.pallet).toMatchObject({
      state: "stored",
      place: { code: "A01" },
    });
    expect(answer.pallet?.stored?.historyId).toBeDefined();
    expect(answer.waiting).toMatchObject({ count: 1 });
    expect((await spotFor(next)).waiting).toMatchObject({ count: 0 });
  });

  it("starts without a pallet with the one that waits longest", async () => {
    const { spotFor, packOne } = await storeWorld();
    await packOne();
    await packOne();
    const answer = await spotFor();
    expect(answer.pallet).toBeNull();
    expect(answer.waiting).toMatchObject({
      count: 2,
      next: { code: "P-000001" },
    });
  });
});

/** A spot like A01 for each code, each with what `held` puts on it. */
const spotsLikeA01 = (
  world: Awaited<ReturnType<typeof createStockWorld>>,
  count: number,
  held: "reserved" | "counted" | "other",
) =>
  world.t.run(async (ctx) => {
    const { id, zoneId } = world.places.A01;
    const { _id, _creationTime, ...zone } = (await ctx.db.get(zoneId))!;
    for (let i = 0; i < count; i++) {
      const location = (await ctx.db.get(id))!;
      const { _id: _a, _creationTime: _b, ...place } = location;
      const locationId = await ctx.db.insert("locations", {
        ...place,
        code: `Z${i}`,
      });
      const made = await ctx.db.insert("storageZones", {
        ...zone,
        locationId,
        code: `Z${i}`,
        label: `Z${i}`,
        qrValue: `ISAS:LOCATION:1:${locationId}`,
        // Before every other spot in the order in which they are looked at.
        planOrder: i - 1_000,
      });
      if (held === "counted")
        await ctx.db.insert("stockCountLines", {
          orgId: world.orgA,
          warehouseId: world.warehouseId,
          buildingId: world.buildingId,
          countId: await ctx.db.insert("stockCounts", {
            orgId: world.orgA,
            warehouseId: world.warehouseId,
            buildingId: world.buildingId,
            number: `C-${i}`,
            status: "OPEN",
            scope: { kind: "BUILDING" },
            blind: true,
            still: true,
            places: 1,
            counted: 0,
            createdAt: 1,
            createdByUserId: world.userA,
            updatedAt: 1,
            updatedByUserId: world.userA,
          } as never),
          locationId,
          active: true,
          still: true,
          status: "WAITING",
          order: i,
          expected: [],
          missing: [],
          found: [],
        } as never);
      // A place is kept on each stack, so nothing goes on top of it.
      const columns = { reserved: [0, 1], counted: [], other: [0] }[held];
      for (const c of columns) {
        const shared = { orgId: world.orgA, warehouseId: world.warehouseId };
        const stamps = {
          createdAt: 1,
          createdByUserId: world.userA,
          updatedAt: 1,
          updatedByUserId: world.userA,
        };
        const palletId = await ctx.db.insert("finishedGoodsPallets", {
          ...shared,
          productId: world.products[held === "other" ? "label" : "film"],
          code: `Z${i}-${c}`,
          quantity: 1,
          status: "RESERVED",
          ...stamps,
        } as never);
        await ctx.db.insert("finishedGoodsPlacements", {
          ...shared,
          palletId,
          buildingId: world.buildingId,
          floorId: zone.floorId,
          zoneId: made,
          locationId,
          positionCode: `Z${i}-${c}`,
          qrValue: `Z${i}-${c}`,
          mode: "GEOMETRIC",
          slot: { c, l: 0 },
          xMm: 100,
          yMm: 100,
          zMm: 0,
          widthMm: 1_100,
          depthMm: 1_000,
          heightMm: 1_000,
          rotation: 0,
          status: "RESERVED",
          ...stamps,
        } as never);
      }
    }
  });

describe("free spots that are hard to find", () => {
  it("asks for a scan when it could not look at every spot", async () => {
    const { world, suggest, packOne } = await storeWorld();
    await spotsLikeA01(world, 210, "reserved");
    expect(await suggest(await packOne())).toMatchObject({
      spot: null,
      none: "NOT_FOUND",
    });
  });

  it("does not stop at spots that are being counted", async () => {
    const { world, suggest, packOne } = await storeWorld();
    // They come before A02 and the rest in the order of what is offered.
    await spotsLikeA01(world, 210, "counted");
    const found = await suggest(await packOne());
    expect(found.spot?.code).toMatch(/^(A01|A02|SH1)$/);
  });
});

describe("how many a spot holds", () => {
  it("reads the placements when the derived row cannot say", async () => {
    const { world, spotFor, suggest, packOne, places } = await storeWorld();
    await world.pallet({ at: ["A02", 0, 0] });
    await world.pallet({ at: ["A02", 0, 1] });
    const shared = { orgId: world.orgA, warehouseId: world.warehouseId };
    const palletId = await packOne();
    const [summaries] = await world.rows("finishedGoodsSummaryReadiness");
    await world.t.run(async (ctx) => {
      await ctx.db.insert("storageZoneOccupancyReadiness", {
        ...shared,
        version: ZONE_OCCUPANCY_VERSION,
        ready: true,
        // Else no row is trusted and the test proves nothing.
        summaryGeneration: summaries?.generation ?? 0,
      });
      // More than the row keeps: it says nothing about what is there.
      await ctx.db.insert("storageZoneOccupancy", {
        ...shared,
        buildingId: world.buildingId,
        zoneId: places.A02.zoneId,
        version: ZONE_OCCUPANCY_VERSION,
        complete: false,
        held: 0,
        unmeasured: 0,
        buildingMismatch: false,
        storedFootprintAreaSqMm: 0,
        heldFootprintAreaSqMm: 0,
      });
      // A real zone past the cap has no entries to read either.
      await ctx.db.insert("storageZoneOccupancyEntries", {
        ...shared,
        buildingId: world.buildingId,
        zoneId: places.A02.zoneId,
        version: ZONE_OCCUPANCY_VERSION,
        complete: false,
        placements: [],
        pallets: [],
      });
    });
    const answer = await spotFor(palletId, { spot: places.A02.id });
    expect(answer.row?.spots).toEqual([
      expect.objectContaining({ held: 2, free: 0 }),
    ]);
    expect((await suggest(palletId)).spot?.code).not.toBe("A02");
  });
});

describe("what waits", () => {
  it("counts past the pallets on hold", async () => {
    const { world, spotFor, packOne } = await storeWorld();
    for (let i = 0; i < 101; i++) await world.pallet({ holdReason: "Damaged" });
    await packOne();
    const { waiting } = await spotFor();
    expect(waiting.count).toBe(1);
    expect(waiting.next).not.toBeNull();
  });

  it("names another building only when nothing waits here", async () => {
    const { world, spotFor, packOne } = await storeWorld();
    const there = await world.pallet();
    await world.t.run((ctx) =>
      ctx.db.patch(there, { waitingBuildingId: world.otherBuildingId }),
    );
    const mine = await packOne();
    const here = await spotFor(undefined, { buildingId: world.buildingId });
    expect(here.waiting).toMatchObject({ count: 1, elsewhere: null });
    const from = await spotFor(mine);
    expect(from.waiting).toMatchObject({
      count: 0,
      next: null,
      elsewhere: { building: { code: "B" }, count: 1 },
    });
  });
});

describe("the same product", () => {
  it("looks past newer pallets of other buildings", async () => {
    const { world, suggest, packOne } = await storeWorld();
    // Ten spots with something else come before A02 in the order of the plan.
    await spotsLikeA01(world, 10, "other");
    await world.pallet({ at: ["A02", 0, 0] });
    for (let i = 0; i < 61; i++) await world.pallet({ at: ["B01", 0, 0] });
    expect((await suggest(await packOne())).spot?.code).toBe("A02");
  });
});

describe("store in a spot", () => {
  const unstored = async (state: StepState) => {
    const world = await storeWorld();
    await world.rule({ store: state });
    const palletId = await world.packOne();
    return { ...world, palletId };
  };

  for (const state of ["off", "skip"] as const)
    it(`lets a pallet go from the bay to the truck when ${state}`, async () => {
      const { load, palletId } = await unstored(state);
      expectWritten(await load([palletId]));
    });

  it("keeps an unstored pallet off the truck when it is a must", async () => {
    const { load, store, palletId } = await unstored("must");
    expectRefused(await load([palletId]), "PALLET_NOT_IN_A_SPOT");
    expectWritten(await store(palletId));
    expectWritten(await load([palletId]));
  });
});

describe("loading where storing is a must", () => {
  it("does not call a pallet free that has no spot", async () => {
    const { world, packOne, rule, store } = await storeWorld();
    await rule({ store: "must" });
    const here = await packOne();
    const stored = await packOne();
    expectWritten(await store(stored));
    const states = async () => {
      const screen = expectAllowed(
        await call(world, loads.screen, {
          warehouseId: world.warehouseId,
          buildingId: world.buildingId,
          today: "2026-12-28",
        }),
      ) as unknown as {
        rows: { pallets: { id: string; state: string }[] }[];
      };
      return Object.fromEntries(
        screen.rows.flatMap((row) =>
          row.pallets.map(({ id, state }) => [id, state]),
        ),
      );
    };
    expect(await states()).toEqual({ [here]: "unstored", [stored]: "free" });
  });

  it("leaves a truck as it was that was being loaded when it changed", async () => {
    const { world, ask, packOne, rule } = await storeWorld();
    const palletId = await packOne();
    const truck = expectWritten(
      await ask(loads.put, {
        buildingId: world.buildingId,
        palletIds: [palletId],
      }),
    );
    await rule({ store: "must" });
    expectWritten(await ask(loads.leave, { shipmentId: truck }));
  });
});

describe("check the count", () => {
  const counted = async (state: StepState) => {
    const world = await storeWorld();
    await world.rule({ count: state });
    const palletId = await world.packOne();
    return { ...world, palletId };
  };

  for (const state of ["off", "skip"] as const)
    it(`stores without a number when ${state}`, async () => {
      const { store, palletId } = await counted(state);
      expectWritten(await store(palletId));
    });

  it("asks for the number first when it is a must, once", async () => {
    const { world, ask, store, palletId, spotFor } = await counted("must");
    expect((await spotFor(palletId)).pallet?.uncounted).toBe(true);
    expectRefused(await store(palletId), "COUNT_FIRST");
    expectRefused(
      await store(palletId, "A01", { counted: 399 }),
      "CHANGED_MEANWHILE",
    );
    // A different number changes the pallet first, as at the bay.
    expectWritten(await ask(packing.change, { palletId, pieces: 399 }));
    expectWritten(await store(palletId, "A01", { counted: 399 }));
    // And the history says which number was checked.
    const entry = (await world.rows("stockHistory")).find(
      ({ text }) => text.key === "pallets.placed",
    );
    expect(entry?.text.values).toMatchObject({ counted: 399 });
    // It was counted: a later move to another spot asks nothing.
    expect((await spotFor(palletId)).pallet?.uncounted).toBe(false);
    // And after storing, the number is no storekeeper's any more.
    expectRefused(
      await ask(packing.change, { palletId, pieces: 398 }),
      "PALLET_IS_STORED",
    );
  });
});

describe("the evening question where storing is a must", () => {
  afterEach(() => void vi.useRealTimers());

  it("still takes a pallet that was never stored", async () => {
    // It is asked from 17:00, whatever time these tests run.
    const today = "2026-12-28";
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${today}T18:00:00+07:00`));
    const { world, ask, packOne, rule, jobId } = await storeWorld();
    await rule({ store: "must" });
    const palletId = await packOne();
    await world.t.run((ctx) => ctx.db.patch(jobId, { deliveryOn: today }));
    // It asks what has already happened: a refusal would only make people
    // say it stood somewhere. The rule is for loading.
    expectWritten(
      await ask(dayChecks.answer, {
        buildingId: world.buildingId,
        day: today,
        palletIds: [palletId],
        truckIds: [],
      }),
    );
  });
});

describe("scan the floor label", () => {
  for (const [state, refused] of [
    ["off", false],
    ["skip", false],
    ["must", true],
  ] as const)
    it(`${refused ? "needs" : "does not need"} the label when ${state}`, async () => {
      const { rule, packOne, store } = await storeWorld();
      await rule({ label: state });
      const palletId = await packOne();
      const tapped = await store(palletId);
      if (!refused) return expectWritten(tapped);
      expectRefused(tapped, "SCAN_FIRST");
      expectWritten(await store(palletId, "A01", { scanned: "SCAN" }));
    });
});
