/** Storing with a phone: the spot that is offered, and what the rules refuse. */
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import type { StepState } from "../../convex/model/stock/flow";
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
type Spot = { id: string; code: string; refused?: string | null };
interface Answer {
  readonly rules: Record<"store" | "label" | "count", StepState>;
  readonly pallet: null | {
    readonly state: string;
    readonly uncounted: boolean;
    readonly place: { code: string } | null;
    readonly stored: { historyId: string } | null;
  };
  readonly spot?: Spot | null;
  readonly next?: Spot | null;
  readonly none?: string | null;
  readonly row?: { spots: { code: string; held: number; free: number }[] };
  readonly waiting: { count: number; next: { code: string } | null };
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
  return { world, ask, spotFor, packOne, store, rule, load, places, jobId };
}

describe("the spot that is offered", () => {
  it("keeps the same product together, as on the map", async () => {
    const { world, spotFor, packOne } = await storeWorld();
    await world.pallet({ at: ["A02", 0, 0] });
    const palletId = await packOne();
    const answer = await spotFor(palletId);
    expect(answer.spot).toMatchObject({ code: "A02", refused: null });
    expect(answer.next?.code).not.toBe("A02");
    expect(answer.row?.spots).toEqual([
      expect.objectContaining({ code: "A02", held: 1, free: 1 }),
    ]);
  });

  it("says when another phone took the chosen spot, and offers the next", async () => {
    const { world, spotFor, packOne, store, places } = await storeWorld();
    const mine = await packOne();
    const theirs = await packOne();
    await world.pallet({ at: ["A02", 0, 0] });
    const before = await spotFor(mine, { spot: places.A02.id });
    expect(before.spot).toMatchObject({ code: "A02", refused: null });
    // The other phone is faster.
    expectWritten(await store(theirs, "A02"));
    expectRefused(await store(mine, "A02"), "PLACE_FULL");
    const after = await spotFor(mine, { spot: places.A02.id });
    expect(after.spot).toMatchObject({ code: "A02", refused: "FULL" });
    expect(after.next?.code).toBeDefined();
    expect(after.next?.code).not.toBe("A02");
  });

  it("leaves a spot alone that was reported as taken", async () => {
    const { world, ask, spotFor, packOne, places } = await storeWorld();
    await world.pallet({ at: ["A02", 0, 0] });
    const palletId = await packOne();
    expectWritten(
      await ask(problems.report, {
        buildingId: world.buildingId,
        locationId: places.A02.id,
        reason: "WRONG_SPOT",
      }),
    );
    expect((await spotFor(palletId)).spot?.code).not.toBe("A02");
  });

  it("does not offer what somebody passed over, until nothing else is left", async () => {
    const { spotFor, packOne } = await storeWorld();
    const palletId = await packOne();
    const first = (await spotFor(palletId)).spot!;
    const second = await spotFor(palletId, { skip: [first.id] });
    expect(second.spot?.code).not.toBe(first.code);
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
    const { ask, store, palletId, spotFor } = await counted("must");
    expect((await spotFor(palletId)).pallet?.uncounted).toBe(true);
    expectRefused(await store(palletId), "COUNT_FIRST");
    expectRefused(
      await store(palletId, "A01", { counted: 399 }),
      "CHANGED_MEANWHILE",
    );
    // A different number changes the pallet first, as at the bay.
    expectWritten(await ask(packing.change, { palletId, pieces: 399 }));
    expectWritten(await store(palletId, "A01", { counted: 399 }));
    // It was counted: a later move to another spot asks nothing.
    expect((await spotFor(palletId)).pallet?.uncounted).toBe(false);
    // And after storing, the number is no storekeeper's any more.
    expectRefused(
      await ask(packing.change, { palletId, pieces: 398 }),
      "PALLET_IS_STORED",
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
