/** The record of a job for Quality: what the paper form said, from the pallets. */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as jobRecord from "../../convex/stock/jobRecord";
import * as packing from "../../convex/stock/packing";
import type { JobRecordPage } from "@/lib/convex/stockApi";
import { arrivalWorld } from "@tests/fixtures/arrival-world";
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

describe("The record of a job", () => {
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
