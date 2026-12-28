/** The record of a job for Quality: what the paper form said, from the pallets. */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as jobRecord from "../../convex/stock/jobRecord";
import * as packing from "../../convex/stock/packing";
import type { JobRecordPage } from "@/lib/convex/stockApi";
import { arrivalWorld } from "@tests/fixtures/arrival-world";
import { written } from "@tests/fixtures/shared-world";
import { countedReads } from "@tests/fixtures/counted-reads";
import { expectAllowed, expectDenied } from "@tests/fixtures/domain-results";
import { call } from "@tests/fixtures/stock-world";

type JobId = Id<"stockPackJobs">;
type World = Awaited<ReturnType<typeof arrivalWorld>>;
type Item = JobRecordPage["items"][number];

afterEach(() => void vi.useRealTimers());

/** All of it, page after page, as the paper reads it. */
async function recordOf(w: World, jobId: JobId = w.siam) {
  const items: Item[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page: JobRecordPage = await w.read(jobRecord.read, {
      today: undefined,
      jobId,
      ...(cursor ? { cursor } : {}),
    });
    items.push(...page.items);
    if (page.cursor === null) return { job: page.job, items };
    cursor = page.cursor;
  }
}
const texts = ({ changes }: Item) => changes.map(({ text }) => text.key);

const one = async (w: World, jobId: JobId, no = 1) =>
  (await recordOf(w, jobId)).items.find((item) => item.no === no)!;

describe("What the customer got", () => {
  /** 200 of FO-11 and 200 of FO-12 on one pallet, and FO-11 leaves first. */
  async function shared() {
    const w = await arrivalWorld();
    const { pallet } = await w.share(200, 200);
    const leaves = async (jobId: JobId) =>
      w.sendingOf(await w.sent([pallet], { jobId, pieces: 200 }), w.small);
    const first = await leaves(w.small);
    const small = () => one(w, w.small);
    const large = () => one(w, w.large);
    return { w, pallet, first, leaves, small, large };
  }

  it("is of the truck of this job, not of the other jobs on the pallet", async () => {
    const { w, pallet, first, leaves, small, large } = await shared();
    await w.arrived(first, [{ palletId: pallet, arrived: 190 }]);
    expect(await small()).toMatchObject({
      ...{ went: 200, arrived: 190, open: 0, wentAt: first.sentAt },
    });
    expect(texts(await small())).toEqual(["flows.atCustomerShort"]);
    // The other one is still here. Nothing of it left, or was short.
    expect(await large()).toMatchObject({
      ...{ went: 0, wentAt: null, arrived: null, open: 0, pieces: 200 },
      ...{ changes: [], others: ["FO-11"] },
    });
    const second = await leaves(w.large);
    expect(await small()).toMatchObject({ arrived: 190, open: 0 });
    expect(await large()).toMatchObject({ arrived: null, open: 200 });
    await w.arrived(second);
    expectAllowed(await w.unsaying((await w.world.get(first._id))!));
    expect(await small()).toMatchObject({ arrived: null, open: 200 });
    expect(await large()).toMatchObject({ arrived: 200, open: 0 });
  });

  it("keeps the day it left when all of it is missing", async () => {
    const { w, pallet, first, leaves, small } = await shared();
    await w.arrived(first, [{ palletId: pallet, arrived: 0 }]);
    const second = await leaves(w.large);
    expect(second._id).not.toBe(first._id);
    expect(await small()).toMatchObject({
      ...{ went: 200, arrived: 0, wentAt: first.sentAt },
    });
  });

  it("is counted for each truck that took a part of the pallet", async () => {
    const w = await arrivalWorld();
    const [pallet] = w.s;
    const first = await w.sendingOf(await w.sent([pallet!], { pieces: 150 }));
    const second = await w.sendingOf(await w.sent([pallet!]));
    await w.arrived(second);
    expect(await one(w, w.siam)).toMatchObject({
      ...{ went: 400, arrived: 250, open: 150, wentAt: second.sentAt },
    });
    await w.arrived(first);
    expect(await one(w, w.siam)).toMatchObject({ arrived: 400, open: 0 });
  });

  it("is nothing of what came back on the same truck", async () => {
    const w = await arrivalWorld();
    const [whole, part] = w.s;
    await w.arrived(await w.sendingOf(await w.sent([whole!, part!])), [
      { palletId: whole!, arrived: 0, back: "DAMAGED" },
      { palletId: part!, arrived: 300, back: "DAMAGED" },
    ]);
    const { items } = await recordOf(w);
    expect(items[0]).toMatchObject({
      ...{ came: 400, went: 0, wentAt: null, arrived: null, pieces: 400 },
    });
    expect(items[1]).toMatchObject({ went: 300, arrived: 300, open: 0 });
    // What came back of a part has its own pallet, that nobody packed.
    expect(items.at(-1)).toMatchObject({
      ...{ came: 100, went: 0, arrived: null, pieces: 100 },
      packed: { at: expect.any(Number), by: null },
    });
  });

  it("stays when the pallet comes back weeks later and leaves again", async () => {
    const w = await arrivalWorld();
    const [whole, part] = w.s;
    const sending = await w.sendingOf(await w.sent([whole!, part!]));
    await w.arrived(sending);
    const back = async (palletId: string, pieces: number) =>
      expectAllowed(
        await w.returning((await w.world.get(sending._id))!, [
          { palletId: palletId as (typeof w.s)[number], pieces },
        ]),
      );
    await back(part!, 100);
    await back(whole!, 400);
    expectAllowed(await w.release([whole!]));
    await w.store([whole!]);
    await w.sent([whole!]);
    const { items } = await recordOf(w);
    expect(items[0]).toMatchObject({
      ...{ went: 400, arrived: 400, open: 0, wentAt: sending.sentAt },
      checked: null,
    });
    expect(texts(items[0]!)).toEqual(["flows.cameBack"]);
    // Of a part a new pallet is made; the paper still says that it came back.
    expect(items[1]).toMatchObject({ went: 400, arrived: 400 });
    expect(texts(items[1]!)).toEqual(["flows.cameBack"]);
  });
});

describe("The record of a job", () => {
  it("does not take over what happened to a pallet before its pieces came", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const w = await arrivalWorld();
    const own = await w.done(packing.full, {
      ...{ jobId: w.small, buildingId: w.buildingId, pieces: 300 },
    });
    vi.setSystemTime(Date.now() + 60_000);
    const other = await w.done(packing.full, {
      ...{ jobId: w.large, buildingId: w.buildingId, pieces: 100 },
    });
    const [from] = own.palletIds as typeof w.s;
    const [onto] = other.palletIds as typeof w.s;
    await w.done(packing.change, { palletId: onto, pieces: 90 });
    const packedAt = (await w.world.get(from!))!.packedAt;
    await w.store([from!, onto!]);
    vi.setSystemTime(Date.now() + 60_000);
    written(await w.take(from!, 50, { kind: "PALLET", palletId: onto }));
    const items = (await recordOf(w, w.small)).items;
    const moved = items.find(({ code }) => code !== items[0]!.code)!;
    expect(moved).toMatchObject({
      ...{ pieces: 50, others: ["FO-12"] },
      packed: { at: packedAt, by: null },
    });
    expect(texts(moved)).not.toContain("pallets.recounted");
  });

  it("reads the first and the last changes of a pallet with very many", async () => {
    const w = await arrivalWorld();
    const [pallet] = w.s;
    const [entry] = (await w.world.rows("stockHistory")).filter(
      ({ palletIds }) => palletIds.includes(pallet!),
    );
    await w.world.t.run(async (ctx) => {
      const { _id, _creationTime, ...copy } = entry!;
      for (let i = 0; i < 130; i++) {
        const historyId = await ctx.db.insert("stockHistory", {
          ...{ ...copy, kind: "MOVED", at: entry!.at + 1 },
          text: { key: "pallets.moved", values: {} },
        });
        await ctx.db.insert("stockHistorySubjects", {
          ...{ orgId: copy.orgId, warehouseId: copy.warehouseId },
          ...{ historyId, subject: pallet!, at: entry!.at + 1 },
        });
      }
    });
    await w.done(packing.change, { palletId: pallet, pieces: 380 });
    await w.arrived(await w.sendingOf(await w.sent([pallet!])), [
      { palletId: pallet!, arrived: 350 },
    ]);
    const item = await one(w, w.siam);
    expect(item).toMatchObject({
      ...{ came: 380, went: 380, arrived: 350, more: true },
      packed: { by: expect.any(String) },
    });
    expect(texts(item)).toEqual(["pallets.recounted", "flows.atCustomerShort"]);
  });

  it("says when an old job was made that does not say it itself", async () => {
    const w = await arrivalWorld();
    await w.world.t.run((ctx) =>
      ctx.db.patch(w.siam, { firstPackedAt: undefined }),
    );
    expect((await recordOf(w)).job.madeOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("says of each pallet who packed it, what left and what the customer got", async () => {
    const w = await arrivalWorld();
    const before = await recordOf(w);
    expect(before.job).toMatchObject({
      ...{ number: "FO-1", ordered: 1_000, customer: { name: "Siam" } },
      madeOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    expect(before.items.map(({ no }) => no)).toEqual([1, 2, 3]);
    expect(before.items[0]).toMatchObject({
      ...{ came: 400, went: 0, wentAt: null, arrived: null, pieces: 400 },
      ...{ checked: null, changes: [], more: false },
      packed: { at: expect.any(Number), by: expect.any(String) },
    });

    const truck = await w.sent(w.s);
    const gone = await recordOf(w);
    for (const item of gone.items)
      expect(item).toMatchObject({
        ...{ pieces: 0, arrived: null, changes: [] },
        ...{ wentAt: expect.any(Number), went: item.came },
      });

    await w.arrived(await w.sendingOf(truck), [
      { palletId: w.s[0]!, arrived: 390 },
    ]);
    const { items } = await recordOf(w);
    // Ten pieces did not come: they left, and the paper has a line for it.
    expect(texts(items[1]!)).toEqual([]);
    expect(items[0]).toMatchObject({ came: 400, went: 400, arrived: 390 });
    expect(texts(items[0]!)).toEqual(["flows.atCustomerShort"]);
    expect(items[1]).toMatchObject({ went: 400, arrived: 400 });
  });

  it("names who checked the count, also when it was corrected first", async () => {
    const w = await arrivalWorld();
    const [first, second] = w.s;
    const store = (palletId: string, counted?: number) =>
      w.done(handling.putAway, {
        buildingId: w.buildingId,
        locationId: w.places.A01.id,
        palletIds: [palletId],
        how: "PLACE",
        ...(counted === undefined ? {} : { counted }),
      });
    await w.done(packing.change, {
      palletId: first,
      pieces: 380,
    });
    await store(first!, 380);
    const plain = await store(second!, 400);
    let { items } = await recordOf(w);
    expect(items[0]).toMatchObject({
      ...{ came: 380, pieces: 380 },
      checked: { by: expect.any(String) },
      changes: [
        {
          text: { key: "pallets.recounted", values: { from: 400, to: 380 } },
          undone: null,
        },
      ],
    });
    expect(items[1]!.checked).not.toBeNull();
    expect(items[2]!.checked).toBeNull();
    // Taken back: nobody checked it any more. That it stood there is no line.
    await w.done(history.undo, { historyId: plain.historyId });
    ({ items } = await recordOf(w));
    expect(items[1]).toMatchObject({ checked: null, changes: [] });
  });

  it("keeps what was taken back in sight: a pallet, and a truck", async () => {
    const w = await arrivalWorld();
    const jobId = await w.newJob("FO-2X", "Siam");
    const first = await w.pack(jobId, 400);
    const extra = await w.done(packing.full, {
      ...{ jobId, buildingId: w.buildingId, pieces: 400 },
    });
    await w.done(history.undo, { historyId: extra.historyId });
    const truck = await w.put([first]);
    await w.goes(truck);
    expectAllowed(await w.back(truck));
    const { items } = await recordOf(w, jobId);
    expect(items).toHaveLength(2);
    expect(items[1]).toMatchObject({
      ...{ ended: "UNDONE", came: 0, went: 0, pieces: 0 },
      packed: { by: expect.any(String) },
      changes: [{ undone: { at: expect.any(Number) } }],
    });
    expect(items[0]).toMatchObject({
      ...{ came: 400, went: 0, wentAt: null, pieces: 400 },
      changes: [{ text: { key: "flows.truckLeft" }, undone: {} }],
    });
  });

  it("reads 60 pallets in pages, and no page is a large read", async () => {
    const w = await arrivalWorld();
    const jobId = await w.newJob("FO-60", "Siam", { ordered: 24_000 });
    for (let i = 0; i < 60; i++) await w.pack(jobId, 400);
    const { items } = await recordOf(w, jobId);
    expect(items.map(({ no }) => no)).toEqual(
      Array.from({ length: 60 }, (_, i) => i + 1),
    );
    const { total } = await countedReads(w.world, jobRecord.read, {
      ...{ warehouseId: w.warehouseId, jobId },
    });
    expect(total).toBeLessThan(150);
  }, 120_000);

  it("is only of a job of this warehouse, for who may see it", async () => {
    const w = await arrivalWorld();
    const args = { jobId: w.siam };
    expect(
      await w.read(jobRecord.read, { today: undefined, jobId: "nothing" }),
    ).toBeNull();
    await w.world.t.run(async (ctx) => {
      for (const given of await ctx.db.query("rolePermissions").collect())
        await ctx.db.delete(given._id);
    });
    expectDenied(
      await call(w.world, jobRecord.read, {
        warehouseId: w.warehouseId,
        ...args,
      }),
    );
  });
});
