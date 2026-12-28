/** Packing bays, their print stations, and what stands on the sticker. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import { sweep } from "../../convex/operations/temporaryRetention";
import * as history from "../../convex/stock/history";
import * as packing from "../../convex/stock/packing";
import * as prints from "../../convex/stock/prints";
import { CLAIM_MS } from "../../convex/model/stock/prints";
import { insertPackJob, usualPallet } from "../fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  DAY,
  expectAllowed,
  expectWritten,
} from "../fixtures/stock-world";
import { expectDenied, expectRefused } from "../fixtures/domain-results";

type PalletId = Id<"finishedGoodsPallets">;
const START = new Date("2026-12-27T08:00:00+07:00").getTime();
let now = START;
/** The clock, moved by hand: claims go by it. */
const pass = (ms: number) => vi.setSystemTime((now += ms));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime((now = START));
});
afterEach(() => vi.useRealTimers());

let requests = 0;
async function printWorld() {
  const world = await createStockWorld();
  const { warehouseId, buildingId, products } = world;
  await usualPallet(world, products.film);
  const run = async <T>(fn: unknown, args: object, where = warehouseId) =>
    expectAllowed(
      await call(world, fn, { warehouseId: where, ...args }),
    ) as unknown as T;
  const write = (fn: unknown, args: object) =>
    call(world, fn, {
      warehouseId,
      requestId: `prints-${++requests}`,
      ...args,
    });
  const save = (set: object) => write(prints.saveSettings, { set });
  const settings = () =>
    run<{
      bays: { id: string; name: string }[];
      sticker: Record<string, unknown>;
    }>(prints.settings, {});
  const addBay = async (name: string) => {
    expectWritten(await save({ addBay: name }));
    return (await settings()).bays.at(-1)!.id;
  };
  const jobId = await insertPackJob(world, "FO-1", {
    productId: products.film,
    ordered: 4000,
    perPallet: 400,
  });
  const full = async (more: object = {}) => {
    const answer = await write(packing.full, {
      jobId,
      buildingId,
      pieces: 400,
      ...more,
    });
    expectWritten(answer);
    return expectAllowed(answer) as unknown as {
      palletIds: PalletId[];
      historyId: Id<"stockHistory">;
    };
  };
  const claim = (bay: string) =>
    run<{ id: string; palletIds: PalletId[]; again: boolean } | null>(
      prints.claim,
      { bay },
    );
  const done = (printId: string) => run(prints.done, { printId });
  const watch = (palletId?: PalletId) =>
    run<{
      bays: { id: string; name: string }[];
      job: { bay: string; state: string } | null;
    }>(prints.watch, palletId ? { palletId } : {});
  const waiting = (bay: string) =>
    run<{
      waiting: { codes: string[]; claimed: boolean }[];
      printed: { codes: string[] }[];
    } | null>(prints.waiting, { bay });
  const take = (code: string) =>
    world.t.run(async (ctx) => {
      for (const given of await ctx.db.query("rolePermissions").collect())
        if (given.permissionCode === code) await ctx.db.delete(given._id);
    });
  return {
    ...{ world, warehouseId, run, write, save, settings, addBay, full },
    ...{ claim, done, watch, waiting, take },
  };
}

describe("bays and the sticker in Settings", () => {
  it("has no bays and today's sticker until somebody says otherwise", async () => {
    const at = await printWorld();
    expect(await at.settings()).toEqual({
      bays: [],
      sticker: {
        customer: true,
        barcode: true,
        madeOn: true,
        copies: 1,
        colour: "hand",
      },
    });
    const { palletIds } = await at.full();
    expect((await at.world.get(palletIds[0]!))!.bay).toBeUndefined();
    expect(await at.world.rows("stockPrints")).toEqual([]);
    const stickers = await at.run<{ sticker: { copies: number } }>(
      packing.stickers,
      { palletIds },
    );
    expect(stickers.sticker.copies).toBe(1);
  });

  it("names, renames and removes bays, each name once", async () => {
    const at = await printWorld();
    const a = await at.addBay("  Bay   A ");
    const b = await at.addBay("Bay B");
    expect((await at.settings()).bays.map(({ name }) => name)).toEqual([
      "Bay A",
      "Bay B",
    ]);
    expectRefused(await at.save({ addBay: "bay a" }), "BAY_NAME_TAKEN");
    expectRefused(await at.save({ addBay: "  " }), "BAY_NAME_NEEDED");
    expectRefused(await at.save({ addBay: "x".repeat(31) }), "BAY_NAME_LONG");
    expectRefused(
      await at.save({ renameBay: { id: a, name: "Bay A" } }),
      "NOTHING_CHANGED",
    );
    expectWritten(await at.save({ renameBay: { id: a, name: "Front" } }));
    expectWritten(await at.save({ removeBay: b }));
    expect((await at.settings()).bays).toEqual([{ id: a, name: "Front" }]);
    for (let n = 2; n <= 12; n++) await at.addBay(`Bay ${n}`);
    expectRefused(await at.save({ addBay: "One more" }), "TOO_MANY_BAYS");
  });

  it("changes one switch and keeps the others, also in the sticker query", async () => {
    const at = await printWorld();
    expectWritten(await at.save({ sticker: { barcode: false } }));
    expectWritten(await at.save({ sticker: { copies: 2, colour: "none" } }));
    const { palletIds } = await at.full();
    const stickers = await at.run<{ sticker: object }>(packing.stickers, {
      palletIds,
    });
    expect(stickers.sticker).toEqual({
      customer: true,
      barcode: false,
      madeOn: true,
      copies: 2,
      colour: "none",
    });
    expectRefused(await at.save({ sticker: { copies: 2 } }), "NOTHING_CHANGED");
  });

  it("is changed only by who may change places", async () => {
    const at = await printWorld();
    const a = await at.addBay("Bay A");
    await at.take("stock.places");
    expectDenied(await at.save({ addBay: "Bay B" }));
    // Packing and printing go on.
    await at.full({ bay: a, printAt: a });
    expect(await at.claim(a)).not.toBeNull();
  });
});

describe("the history", () => {
  const said = async (at: Awaited<ReturnType<typeof printWorld>>) =>
    (await at.world.rows("stockHistory"))
      .filter(({ kind }) => kind === "SETTINGS")
      .map(({ text }) => text)
      .at(-1);

  it("names the one change, and counts several", async () => {
    const at = await printWorld();
    const a = await at.addBay("A");
    expect(await said(at)).toEqual({
      key: "counts.bayAdded",
      values: { name: "A" },
    });
    await at.save({ renameBay: { id: a, name: "Front" } });
    expect(await said(at)).toEqual({
      key: "counts.bayRenamed",
      values: { name: "A", to: "Front" },
    });
    await at.save({ sticker: { copies: 2 } });
    expect(await said(at)).toEqual({
      key: "counts.sticker",
      values: { what: "copies2" },
    });
    await at.save({ sticker: { colour: "printer" } });
    expect(await said(at)).toMatchObject({
      values: { what: "colourPrinter" },
    });
    await at.save({ sticker: { barcode: false } });
    expect(await said(at)).toMatchObject({ values: { what: "barcodeOff" } });
    await at.save({ removeBay: a });
    expect(await said(at)).toEqual({
      key: "counts.bayRemoved",
      values: { name: "Front" },
    });
    await at.save({ addBay: "B", sticker: { barcode: true } });
    expect(await said(at)).toEqual({
      key: "counts.settings",
      values: { changed: 2 },
    });
  });
});

describe("Full at a bay", () => {
  it("keeps the bay on the pallet and puts the sticker in the station's list", async () => {
    const at = await printWorld();
    const a = await at.addBay("Bay A");
    const b = await at.addBay("Bay B");
    const { palletIds } = await at.full({ bay: a, printAt: b, spare: 100 });
    expect((await at.world.get(palletIds[0]!))!.bay).toBe(a);
    expect((await at.waiting(a))!.waiting).toEqual([]);
    const [row] = (await at.waiting(b))!.waiting;
    expect(row!.codes).toHaveLength(2);
    expect((await at.claim(b))!.palletIds).toEqual(palletIds);
  });

  it("packs all the same when the bay is not there any more", async () => {
    const at = await printWorld();
    const { palletIds } = await at.full({ bay: "gone", printAt: "gone" });
    expect((await at.world.get(palletIds[0]!))!.bay).toBeUndefined();
    expect(await at.world.rows("stockPrints")).toEqual([]);
  });

  it("prints nothing for a Full that was undone before", async () => {
    const at = await printWorld();
    const a = await at.addBay("Bay A");
    const { palletIds, historyId } = await at.full({ bay: a, printAt: a });
    expectWritten(await at.write(history.undo, { historyId }));
    const stickers = await at.run<{ pallets: { undone: boolean }[] }>(
      packing.stickers,
      { palletIds },
    );
    expect(stickers.pallets[0]!.undone).toBe(true);
  });
});

describe("the print station", () => {
  it("gives a sticker to one of two open pages, and never twice once printed", async () => {
    const at = await printWorld();
    const a = await at.addBay("Bay A");
    await at.full({ printAt: a });
    const [first, second] = [await at.claim(a), await at.claim(a)];
    expect(first).toMatchObject({ again: false });
    expect(second).toBeNull();
    await at.done(first!.id);
    pass(CLAIM_MS * 2);
    expect(await at.claim(a)).toBeNull();
    expect((await at.waiting(a))!.printed).toHaveLength(1);
  });

  it("frees a sticker again when its page was closed before it printed", async () => {
    const at = await printWorld();
    const a = await at.addBay("Bay A");
    await at.full({ printAt: a });
    await at.claim(a);
    pass(CLAIM_MS - 1);
    expect(await at.claim(a)).toBeNull();
    pass(1);
    expect(await at.claim(a)).toMatchObject({ again: true });
  });

  it("takes the oldest first", async () => {
    const at = await printWorld();
    const a = await at.addBay("Bay A");
    const one = await at.full({ printAt: a });
    pass(1000);
    await at.full({ printAt: a });
    expect((await at.claim(a))!.palletIds).toEqual(one.palletIds);
  });

  it("does not print what is older than a day", async () => {
    const at = await printWorld();
    const a = await at.addBay("Bay A");
    await at.full({ printAt: a });
    pass(DAY);
    expect(await at.claim(a)).toBeNull();
    expect((await at.waiting(a))!.waiting).toEqual([]);
  });

  it("says what became of a pallet's sticker", async () => {
    const at = await printWorld();
    const a = await at.addBay("Bay A");
    const { palletIds } = await at.full({ printAt: a });
    const job = async () => (await at.watch(palletIds[0]!)).job;
    expect(await job()).toMatchObject({ state: "waiting" });
    const taken = await at.claim(a);
    expect(await job()).toMatchObject({ state: "printing" });
    await at.done(taken!.id);
    expect(await job()).toMatchObject({ state: "sent", bay: a });
  });

  it("says when a station has had the sticker that is printed elsewhere", async () => {
    const at = await printWorld();
    const a = await at.addBay("Bay A");
    const { palletIds } = await at.full({ printAt: a });
    const cancel = () =>
      at.run<{ twice: boolean }>(prints.cancel, { palletId: palletIds[0]! });
    expect(await cancel()).toEqual({ twice: false });
    expect(await at.claim(a)).toBeNull();
    await at.run(prints.ask, { bay: a, palletIds });
    await at.claim(a);
    expect(await cancel()).toEqual({ twice: true });
  });

  it("moves a waiting sticker to another bay, or to the phone, without a second copy", async () => {
    const at = await printWorld();
    const a = await at.addBay("Bay A");
    const b = await at.addBay("Bay B");
    const { palletIds } = await at.full({ printAt: a });
    await at.run(prints.ask, { bay: b, palletIds });
    expect(await at.claim(a)).toBeNull();
    expect(await at.claim(b)).not.toBeNull();
    // A page has it now: asking again is a second print, on purpose.
    await at.run(prints.ask, { bay: b, palletIds });
    expect(await at.world.rows("stockPrints")).toHaveLength(2);
    await at.run(prints.cancel, { palletId: palletIds[0]! });
    expect(await at.world.rows("stockPrints")).toHaveLength(1);
  });

  it("is for whoever may handle goods", async () => {
    const at = await printWorld();
    const a = await at.addBay("Bay A");
    const { palletIds } = await at.full({ printAt: a });
    await at.take("stock.goods.handle");
    expectDenied(
      await call(at.world, prints.claim, {
        warehouseId: at.warehouseId,
        bay: a,
      }),
    );
    expectDenied(
      await call(at.world, prints.ask, {
        warehouseId: at.warehouseId,
        bay: a,
        palletIds,
      }),
    );
  });

  it("shows nothing of one warehouse in another, or of another organisation", async () => {
    const at = await printWorld();
    const a = await at.addBay("Bay A");
    const { palletIds } = await at.full({ printAt: a });
    const { bravoA, alphaB } = at.world.warehouses;
    // The same person may work in a second warehouse of the organisation.
    await at.world.t.run(async (ctx) => {
      const [scope] = (
        await ctx.db.query("membershipWarehouses").collect()
      ).filter(({ orgId }) => orgId === at.world.orgA);
      await ctx.db.insert("membershipWarehouses", {
        orgId: at.world.orgA,
        membershipId: scope!.membershipId,
        warehouseId: bravoA,
      });
    });
    expect(await at.run(prints.settings, {}, bravoA)).toMatchObject({
      bays: [],
    });
    expect(await at.run(prints.waiting, { bay: a }, bravoA)).toBeNull();
    expect(await at.run(prints.claim, { bay: a }, bravoA)).toBeNull();
    expect(
      await at.run(prints.watch, { palletId: palletIds[0] }, bravoA),
    ).toEqual({ bays: [], job: null });
    expect(await at.run(prints.ask, { bay: a, palletIds }, bravoA)).toEqual({
      asked: false,
    });
    for (const fn of [prints.settings, prints.waiting])
      await expect(
        call(at.world, fn, { warehouseId: alphaB, bay: a }),
      ).rejects.toThrow("TENANT_CONTEXT_DENIED");
  });
});

describe("the daily clean-up", () => {
  it("deletes jobs a day after they were asked for", async () => {
    const at = await printWorld();
    const a = await at.addBay("Bay A");
    await at.full({ printAt: a });
    pass(DAY / 2);
    await at.full({ printAt: a });
    pass(DAY / 2);
    await at.world.t.run((ctx) =>
      (
        sweep as unknown as {
          _handler: (c: unknown, a: object) => Promise<unknown>;
        }
      )._handler(ctx, {
        orgId: at.world.orgA,
        table: "stockPrints",
        cutoff: Date.now(),
        limit: 100,
        dryRun: false,
      }),
    );
    expect(await at.world.rows("stockPrints")).toHaveLength(1);
  });
});
