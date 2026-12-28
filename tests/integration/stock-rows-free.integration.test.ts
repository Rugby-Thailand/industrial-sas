/** The rule "keep rows free": no pallet in front of one that leaves sooner. */
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import type { StepState } from "../../convex/model/stock/flow";
import * as handling from "../../convex/stock/handling";
import * as packing from "../../convex/stock/packing";
import * as settings from "../../convex/stock/settings";
import * as storing from "../../convex/stock/storing";
import { dashboardRows } from "../fixtures/dashboard-world";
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
type JobId = Id<"stockPackJobs">;
interface Page {
  readonly spot?: {
    refused: { code: string; values?: object } | null;
    blocks?: number;
  } | null;
}
interface Suggested {
  readonly spot: { code: string } | null;
  readonly next: { code: string } | null;
  readonly none: string | null;
}

let requests = 0;
async function rowsWorld(deep?: StepState) {
  const world = await createStockWorld();
  const { warehouseId, buildingId, products, places } = world;
  await usualPallet(world, products.film);
  const ask = (fn: unknown, args: object = {}) =>
    call(world, fn as Parameters<typeof call>[1], {
      warehouseId,
      requestId: `rows-${++requests}`,
      ...args,
    });
  if (deep)
    expectWritten(await ask(settings.save, { set: { flow: { deep } } }));
  const jobs = new Map<string, JobId>();
  const jobOn = async (day: number) => {
    const deliveryOn = `2026-12-${day}`;
    const jobId =
      jobs.get(deliveryOn) ??
      (await insertPackJob(world, `FO-${day}`, {
        ...{ productId: products.film, ordered: 90_000, perPallet: 400 },
        deliveryOn,
      }));
    jobs.set(deliveryOn, jobId);
    return jobId;
  };
  /** A full pallet from the bay, of a job that leaves on this day. */
  const packed = async (day: number) =>
    (
      expectAllowed(
        await ask(packing.full, {
          ...{ jobId: await jobOn(day), buildingId, pieces: 400 },
        }),
      ) as { palletIds: PalletId[] }
    ).palletIds[0]!;
  const store = (ids: PalletId[], place: PlaceCode, more: object = {}) =>
    ask(handling.putAway, {
      ...{ buildingId, locationId: places[place].id, palletIds: ids },
      ...{ how: "PLACE", ...more },
    });
  /** One that stands there, put there before the rule was switched on. */
  const stands = async (
    day: number,
    place: PlaceCode,
    c: number,
    l: number,
  ) => {
    const id = await packed(day);
    expectWritten(
      await store([id], place, { slots: [{ column: c, level: l }] }),
    );
    return id;
  };
  const suggest = async (palletId: PalletId) =>
    expectAllowed(
      await call(world, storing.suggest, { warehouseId, palletId }),
    ) as unknown as Suggested;
  const look = async (palletId: PalletId, place: PlaceCode) =>
    (
      expectAllowed(
        await call(world, storing.spotFor, {
          ...{ warehouseId, palletId, spot: places[place].id },
        }),
      ) as unknown as Page
    ).spot;
  const seatOf = async (id: PalletId) => {
    const { placementId } = (await world.get(id))!;
    return (await world.get(placementId!)) as { slot?: object } | null;
  };
  return { world, ask, packed, stands, store, suggest, look, seatOf, jobs };
}

describe("keep rows free", () => {
  it("is off until somebody switches it on", async () => {
    const { packed, stands, suggest, look, store, seatOf } = await rowsWorld();
    await stands(28, "A02", 0, 0);
    const late = await packed(30);
    expect((await suggest(late)).spot?.code).toBe("A02");
    expect(await look(late, "A02")).toEqual({
      ...{ id: expect.any(String), code: "A02", refused: null },
    });
    expectWritten(await store([late], "A02"));
    expect(await seatOf(late)).toMatchObject({ slot: { c: 0, l: 1 } });
  });

  it("offers another spot than the one behind which a sooner one stands", async () => {
    const { packed, stands, suggest, look, store } = await rowsWorld("skip");
    await stands(28, "A02", 0, 0);
    const late = await packed(30);
    const found = await suggest(late);
    expect(found.spot).not.toBeNull();
    expect([found.spot?.code, found.next?.code]).not.toContain("A02");
    // Somebody who goes there anyway is told, and may.
    expect(await look(late, "A02")).toMatchObject({ refused: null, blocks: 1 });
    expectWritten(await store([late], "A02"));
  });

  it("refuses it where it is a must", async () => {
    const { packed, stands, look, store } = await rowsWorld("must");
    await stands(28, "A02", 0, 0);
    const late = await packed(30);
    expect((await look(late, "A02"))?.refused).toMatchObject({
      code: "BLOCKS_SOONER",
      values: { place: "A02", count: 1 },
    });
    expectRefused(await store([late], "A02"), "BLOCKS_SOONER");
    expectRefused(
      await store([late], "A02", { slots: [{ column: 0, level: 1 }] }),
      "BLOCKS_SOONER",
    );
  });

  it("minds neither the same day, nor a later one, nor one without a job", async () => {
    const { world, packed, stands, look, store } = await rowsWorld("must");
    await stands(28, "A02", 0, 0);
    const same = await packed(28);
    expect((await look(same, "A02"))?.refused).toBeNull();
    const sooner = await packed(27);
    expect((await look(sooner, "A02"))?.refused).toBeNull();
    const plain = await world.pallet();
    expect((await look(plain, "A02"))?.refused).toBeNull();
    expectWritten(await store([plain], "A02"));
  });

  it("puts it on the stack of the same spot that is in nobody's way", async () => {
    const { packed, stands, look, store, seatOf } = await rowsWorld("must");
    await stands(28, "A01", 0, 0);
    await stands(31, "A01", 1, 0);
    const late = await packed(30);
    expect((await look(late, "A01"))?.refused).toBeNull();
    expectWritten(await store([late], "A01"));
    expect(await seatOf(late)).toMatchObject({ slot: { c: 1, l: 1 } });
  });

  it("puts several that come together in so that the last to leave is first", async () => {
    const { packed, store, seatOf } = await rowsWorld("must");
    const [first, second] = [await packed(28), await packed(30)];
    // One position, two high: the later one has to stand below.
    const at = (levels: number[]) => ({
      slots: levels.map((level) => ({ column: 0, level })),
    });
    expectRefused(
      await store([first, second], "A02", at([0, 1])),
      "BLOCKS_SOONER",
    );
    expectWritten(await store([first, second], "A02"));
    expect(await seatOf(first)).toMatchObject({ slot: { c: 0, l: 1 } });
    expect(await seatOf(second)).toMatchObject({ slot: { c: 0, l: 0 } });
  });

  it("leaves the clean stack to the one that needs it", async () => {
    const { world, packed, stands, store, seatOf } = await rowsWorld("must");
    for (const l of [0, 1]) {
      await stands(31, "A01", 0, l);
      await stands(28, "A01", 1, l);
    }
    const [plain, late] = [await world.pallet(), await packed(30)];
    expectWritten(await store([plain, late], "A01"));
    expect(await seatOf(late)).toMatchObject({ slot: { c: 0, l: 2 } });
    expect(await seatOf(plain)).toMatchObject({ slot: { c: 1, l: 2 } });
  });

  it("counts one whose place was kept and that arrives with the others", async () => {
    const { packed, stands, store, seatOf } = await rowsWorld("must");
    const kept = await packed(28);
    expectWritten(await store([kept], "A01", { how: "RESERVE" }));
    expect(await seatOf(kept)).toMatchObject({ slot: { c: 0, l: 0 } });
    await stands(27, "A01", 1, 0);
    const late = await packed(30);
    expectRefused(await store([kept, late], "A01"), "BLOCKS_SOONER");
    const sooner = await packed(26);
    expectWritten(await store([kept, sooner], "A01"));
    expect(await seatOf(kept)).toMatchObject({ status: "STORED" });
    expect(await seatOf(sooner)).toMatchObject({ slot: { c: 1, l: 1 } });
  });

  it("also says it of another spot than the one that is kept", async () => {
    const { packed, stands, store, look } = await rowsWorld("skip");
    await stands(28, "A02", 0, 0);
    const late = await packed(30);
    expectWritten(await store([late], "A01", { how: "RESERVE" }));
    expect(await look(late, "A02")).toMatchObject({ refused: null, blocks: 1 });
    expect(await look(late, "A01")).toBeUndefined();
  });

  it("offers the spot of an old sheet, but not where it may not stand", async () => {
    for (const [deep, code] of [
      ["skip", "A02"],
      ["must", undefined],
    ] as const) {
      const { world, packed, stands, suggest } = await rowsWorld(deep);
      await stands(28, "A02", 0, 0);
      const late = await packed(30);
      await world.t.run(async (ctx) => {
        await ctx.db.patch(late, { arrivedAt: 1 });
        await dashboardRows(ctx, world).scan("FO-30", "2026-12-01", {
          ...{ palletId: late, locationId: world.places.A02.id },
        });
      });
      const found = await suggest(late);
      if (code) expect(found.spot?.code).toBe(code);
      else expect([found.spot?.code, found.next?.code]).not.toContain("A02");
      expect(found.spot).not.toBeNull();
    }
  });

  it("does not count a job that is closed", async () => {
    const { world, packed, stands, look, jobs } = await rowsWorld("must");
    await stands(28, "A02", 0, 0);
    await world.t.run((ctx) =>
      ctx.db.patch(jobs.get("2026-12-28")!, { status: "CLOSED" }),
    );
    expect((await look(await packed(30), "A02"))?.refused).toBeNull();
  });

  it.each([
    ["skip", { none: null }],
    ["must", { spot: null, none: "BLOCKS" }],
  ] as const)(
    "with %s, says what is so when every free spot is in the way",
    async (deep, answer) => {
      const { packed, stands, suggest } = await rowsWorld(deep);
      for (const [place, c, l] of [
        ["A01", 0, 0],
        ["A01", 1, 0],
        ["A02", 0, 0],
        ["DRY", 0, 0],
        // Each board of a shelf is reached by itself.
        ["SH1", 0, 0],
        ["SH1", 1, 0],
        ["SH1", 0, 1],
        ["SH1", 1, 1],
      ] as const)
        await stands(28, place, c, l);
      const found = await suggest(await packed(30));
      expect(found).toMatchObject(answer);
      if (deep === "skip") expect(found.spot).not.toBeNull();
    },
  );
});
