/** "Did these leave today?": when it is asked, answered and taken back. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as counts from "../../convex/stock/counts";
import * as dayChecks from "../../convex/stock/dayChecks";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
import * as settings from "../../convex/stock/settings";
import { expectRefused } from "../fixtures/domain-results";
import { insertPackJob, usualPallet } from "../fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  expectAllowed,
  expectWritten,
} from "../fixtures/stock-world";

type PalletId = Id<"finishedGoodsPallets">;
type TruckId = Id<"stockShipments">;
interface Question {
  readonly status: string;
  readonly day: string;
  readonly answered: { readonly pallets: number; by: { name: string } } | null;
  readonly customers: readonly {
    readonly customer: { readonly name: string };
    readonly palletIds: readonly PalletId[];
    readonly blocked: readonly { code: string; count: number }[];
  }[];
  readonly trucks: readonly {
    readonly id: TruckId;
    readonly pallets: number;
    readonly blocked: string | null;
  }[];
  readonly mustScan: boolean;
}
interface Rows {
  readonly late: { readonly jobs: number } | null;
  readonly days: readonly {
    readonly pallets: number;
    readonly answered: { readonly pallets: number } | null;
  }[];
}

/** Bangkok is UTC+7: 17:00 there is 10:00 UTC. */
const today = "2026-12-28";
const at = (time: string, day = today) =>
  vi.setSystemTime(new Date(`${day}T${time}:00+07:00`));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at("09:00");
});
afterEach(() => void vi.useRealTimers());

let requests = 0;
/** Three pallets due today for Siam and two for Hana, none loaded. */
async function eveningWorld() {
  const world = await createStockWorld();
  const { warehouseId, buildingId, products } = world;
  await usualPallet(world, products.film);
  const ask = (fn: unknown, args: object, requestId = `day-${++requests}`) =>
    call(world, fn, { warehouseId, requestId, ...args });
  const done = async (fn: unknown, args: object, requestId?: string) => {
    const answer = await ask(fn, args, requestId);
    expectWritten(answer);
    return expectAllowed(answer);
  };
  const read = async <T>(fn: unknown, args: object) =>
    expectAllowed(
      await call(world, fn, { warehouseId, ...args }),
    ) as unknown as T;
  const newJob = async (number: string, name: string, deliveryOn = today) => {
    const jobId = await insertPackJob(world, number, {
      productId: products.film,
      ordered: 1_000,
      perPallet: 400,
      deliveryOn,
    });
    const { customerId } = (await world.get(jobId))!;
    await world.t.run((ctx) => ctx.db.patch(customerId, { name }));
    return jobId;
  };
  const siam = await newJob("FO-1", "Siam");
  const hana = await newJob("FO-2", "Hana", "2026-12-25");
  const pack = async (jobId: Id<"stockPackJobs">, pieces: number) => {
    const { palletIds } = await done(packing.full, {
      ...{ jobId, buildingId, pieces },
    });
    return (palletIds as PalletId[])[0]!;
  };
  const s = [
    await pack(siam, 400),
    await pack(siam, 400),
    await pack(siam, 200),
  ];
  const h = [await pack(hana, 400), await pack(hana, 400)];
  const question = () =>
    read<Question>(dayChecks.question, { buildingId, at: "x" });
  const rows = () => read<Rows>(dayChecks.rows, { at: "x" });
  const saying = (
    palletIds: readonly PalletId[],
    truckIds: readonly TruckId[] = [],
    requestId?: string,
    day = today,
  ) =>
    ask(dayChecks.answer, { buildingId, day, palletIds, truckIds }, requestId);
  const say = async (
    palletIds: readonly PalletId[],
    truckIds: readonly TruckId[] = [],
  ) => expectWritten(await saying(palletIds, truckIds));
  const reopen = () => ask(dayChecks.reopen, { buildingId, day: today });
  const put = async (palletIds: readonly PalletId[]) =>
    expectWritten(await ask(loads.put, { buildingId, palletIds })) as TruckId;
  const set = (values: object) =>
    done(dayChecks.saveSettings, { buildingId, set: values });
  const gone = async (ids: readonly PalletId[]) =>
    Promise.all(
      ids.map(async (id) => (await world.get(id))!.retirementKind ?? "here"),
    );
  const book = async () =>
    (await world.rows("stockHistory")).filter(
      ({ text }) => text.key === "flows.truckToldLater",
    );
  return {
    ...{ world, warehouseId, buildingId, products, s, h, siam, hana },
    ...{ ask, done, read, newJob, pack, question, rows, saying, say },
    ...{ reopen, put, set, gone, book },
  };
}

describe("When it asks", () => {
  it("asks from the hour of the business's own clock", async () => {
    const { question, rows, saying, s } = await eveningWorld();
    at("16:59");
    expect(await question()).toMatchObject({ status: "early", day: today });
    expect(await rows()).toEqual({
      ...{ late: null, days: [] },
      ...{ asked: false, hour: 17 },
    });
    expectRefused(await saying(s), "NOT_ASKED_YET");

    at("17:00");
    expect(await rows()).toMatchObject({
      days: [{ pallets: 5, answered: null }],
    });
    const asked = await question();
    expect(asked.status).toBe("ask");
    expect(
      asked.customers.map(({ customer, palletIds }) => [
        customer.name,
        palletIds.length,
      ]),
    ).toEqual([
      ["Hana", 2],
      ["Siam", 3],
    ]);
  });

  it("leaves later days out, and asks nothing where nothing is due", async () => {
    const { world, rows, question, newJob, pack, say } = await eveningWorld();
    const later = await newJob("FO-3", "Later", "2026-12-29");
    await pack(later, 400);
    at("18:00");
    expect((await question()).customers.map((c) => c.customer.name)).toEqual([
      "Hana",
      "Siam",
    ]);
    await say((await question()).customers.flatMap((c) => c.palletIds));
    at("18:00", "2026-12-29");
    expect(await rows()).toMatchObject({ days: [{ pallets: 1 }] });
    // Without pallet jobs there is nothing to ask.
    for (const job of await world.rows("stockPackJobs"))
      await world.t.run((ctx) => ctx.db.delete(job._id));
    expect((await rows()).days).toEqual([]);
  });

  it("follows the settings", async () => {
    const { rows, question, set, ask, buildingId } = await eveningWorld();
    expectRefused(
      await ask(dayChecks.saveSettings, { buildingId, set: { hour: 24 } }),
      "SETTING_OUT_OF_RANGE",
    );
    await set({ hour: 12 });
    at("12:00");
    expect((await question()).status).toBe("ask");
    await set({ evening: false });
    expect((await question()).status).toBe("off");
    expect(await rows()).toMatchObject({ days: [], asked: false, hour: null });
    expectRefused(
      await ask(dayChecks.saveSettings, {
        buildingId,
        set: { evening: false },
      }),
      "NOTHING_CHANGED",
    );
  });

  it("has a row for late jobs only when switched on", async () => {
    const { rows, set } = await eveningWorld();
    expect((await rows()).late).toBeNull();
    await set({ late: true });
    expect((await rows()).late).toMatchObject({ jobs: 1, more: false });
  });
});

describe("The answer", () => {
  beforeEach(() => at("09:00"));

  it("sends who was ticked, with a sending for each customer", async () => {
    const world = await eveningWorld();
    const { s, h, say, gone, book, question, rows, siam } = world;
    at("17:30");
    await say([...s, ...h]);
    expect(await gone([...s, ...h])).toEqual(Array(5).fill("SHIPPED"));
    expect(await world.world.get(siam)).toMatchObject({
      here: 0,
      left: 1_000,
    });
    const sendings = await world.world.rows("stockDispatches");
    expect(sendings.map(({ to }) => to?.name).sort()).toEqual(["Hana", "Siam"]);
    const [entry] = await book();
    expect(entry).toMatchObject({
      kind: "SHIPPED",
      byUserId: world.world.userA,
      text: { values: { pallets: 5, unscanned: 5 } },
    });
    expect(await question()).toMatchObject({
      status: "answered",
      answered: { pallets: 5 },
    });
    expect(await rows()).toMatchObject({
      days: [{ answered: { pallets: 5 } }],
    });
  });

  it("is taken once: the second one is told who was first", async () => {
    const { s, h, saying, book } = await eveningWorld();
    at("17:30");
    expectWritten(await saying(s, [], "first"));
    // The same request again, after no answer, is the same answer.
    expectWritten(await saying(s, [], "first"));
    const second = await saying(h);
    expectRefused(second, "DAY_ANSWERED");
    expect(expectAllowed(second)).toMatchObject({
      error: { values: { time: "17:30" } },
    });
    expect(await book()).toHaveLength(1);
  });

  it("sends a truck that is being filled as it is", async () => {
    const { s, h, put, question, say, gone, book } = await eveningWorld();
    const truck = await put([s[0]!]);
    at("17:30");
    const asked = await question();
    expect(asked.trucks).toMatchObject([{ id: truck, pallets: 1 }]);
    expect(asked.customers.flatMap((c) => c.palletIds)).not.toContain(s[0]);
    await say([...h], [truck]);
    expect(await gone([s[0]!, s[1]!, h[0]!])).toEqual([
      "SHIPPED",
      "here",
      "SHIPPED",
    ]);
    expect(await book()).toHaveLength(2);
  });

  it("says what stands in the way, and lets the others go", async () => {
    const { s, h, ask, buildingId, question, saying, say, gone } =
      await eveningWorld();
    expectWritten(
      await ask(handling.hold, {
        ...{ buildingId, palletIds: [h[0]], on: true, reason: "DAMAGED" },
      }),
    );
    at("17:30");
    const [hana] = (await question()).customers;
    expect(hana).toMatchObject({
      palletIds: [h[1]],
      blocked: [{ code: "PALLET_ON_HOLD", count: 1 }],
    });
    // Nothing at all happens when one of them may not go.
    expectRefused(await saying([...s, ...h]), "QUESTION_CHANGED");
    expect(await gone(s)).toEqual(["here", "here", "here"]);
    await say([...s, h[1]!]);
    expect(await gone([h[0]!, h[1]!])).toEqual(["here", "SHIPPED"]);
  });

  it("leaves out what stands in a place that is being counted", async () => {
    const { world, s, h, ask, done, buildingId, question, saying } =
      await eveningWorld();
    const { A01 } = world.places;
    expectWritten(
      await ask(handling.putAway, {
        ...{ buildingId, locationId: A01.id, palletIds: [h[0]], how: "PLACE" },
      }),
    );
    await done(counts.start, {
      ...{ buildingId, locationIds: [A01.id], scope: { kind: "PICKED" } },
      ...{ blind: false, still: true },
    });
    at("17:30");
    const [hana, siam] = (await question()).customers;
    expect(hana).toMatchObject({
      palletIds: [h[1]],
      blocked: [{ code: "PLACE_BEING_COUNTED", count: 1 }],
    });
    expect(siam).toMatchObject({ palletIds: s, blocked: [] });
    expectRefused(await saying([h[0]!]), "QUESTION_CHANGED");
  });

  it("records what was not scanned where a truck must be scanned", async () => {
    const { s, put, ask, buildingId, question, say, book } =
      await eveningWorld();
    const truck = await put([s[0]!]);
    expectWritten(
      await ask(settings.save, { buildingId, set: { flow: { scan: "must" } } }),
    );
    expectRefused(
      await ask(loads.leave, { shipmentId: truck }),
      "SCAN_THE_TRUCK",
    );
    at("17:30");
    expect(await question()).toMatchObject({
      mustScan: true,
      trucks: [{ blocked: null }],
    });
    await say([s[1]!], [truck]);
    const entries = await book();
    expect(entries.map(({ text }) => text.values.unscanned)).toEqual([1, 1]);
  });

  it("can be nothing, and is asked again the next day", async () => {
    const { say, question, gone, s, book, saying } = await eveningWorld();
    at("17:30");
    await say([]);
    expect(await question()).toMatchObject({
      status: "answered",
      answered: { pallets: 0 },
    });
    expect(await gone(s)).toEqual(["here", "here", "here"]);
    expect(await book()).toEqual([]);
    at("17:30", "2026-12-29");
    expectRefused(await saying(s), "DAY_IS_OVER");
    expect((await question()).status).toBe("ask");
  });
});

describe("Taking the answer back", () => {
  it("leaves the pallets as they were, and asks again", async () => {
    const world = await eveningWorld();
    const { s, h, put, say, reopen, question, gone } = world;
    const truck = await put([s[0]!]);
    at("17:30");
    await say([...h], [truck]);
    expectWritten(await reopen());
    expect(await gone([s[0]!, ...h])).toEqual(["here", "here", "here"]);
    // The truck somebody was filling is being filled again; the other is gone.
    const asked = await question();
    expect(asked).toMatchObject({
      status: "ask",
      trucks: [{ id: truck, pallets: 1 }],
    });
    expect(asked.customers[0]!.palletIds).toHaveLength(2);
    for (const id of h)
      expect(await world.world.get(id)).not.toHaveProperty("shipmentId");
    // And it can be answered once more.
    await say([], [truck]);
    expect((await question()).status).toBe("answered");
  });

  it("asks again after one truck is taken back where it left", async () => {
    const { s, put, say, done, question } = await eveningWorld();
    const truck = await put([s[0]!]);
    at("17:30");
    await say([], [truck]);
    await done(loads.takeBack, { shipmentId: truck });
    expect(await question()).toMatchObject({
      status: "ask",
      trucks: [{ id: truck }],
    });
  });

  it("keeps the other trucks in the answer that follows", async () => {
    const { s, h, put, say, done, question, world } = await eveningWorld();
    const truck = await put([s[0]!]);
    at("17:30");
    await say([...h], [truck]);
    await done(loads.takeBack, { shipmentId: truck });
    await say([]);
    expect(await question()).toMatchObject({ answered: { pallets: 2 } });
    const [check] = await world.rows("stockDayChecks");
    expect(check!.madeIds).toHaveLength(1);
    // The truck that was taken back is not taken apart with the answer.
    await done(dayChecks.reopen, { buildingId: world.buildingId, day: today });
    expect((await question()).trucks).toMatchObject([{ id: truck }]);
  });

  it("asks again after Undo on the storage map", async () => {
    const { s, say, done, question, book } = await eveningWorld();
    at("17:30");
    await say(s);
    const [entry] = await book();
    await done(history.undo, { historyId: entry!._id });
    expect((await question()).status).toBe("ask");
  });

  it("is refused where a truck cannot be taken back", async () => {
    const { s, put, say, set, ask, reopen, question } = await eveningWorld();
    const truck = await put([s[0]!]);
    at("17:30");
    await set({ undo: false });
    await say([], [truck]);
    expectRefused(
      await ask(loads.takeBack, { shipmentId: truck }),
      "TRUCK_UNDO_OFF",
    );
    expectRefused(await reopen(), "TRUCK_UNDO_OFF");
    expect((await question()).status).toBe("answered");
  });

  it("is always possible for 'nothing left'", async () => {
    const { say, set, reopen, question } = await eveningWorld();
    await set({ undo: false });
    at("17:30");
    await say([]);
    expectWritten(await reopen());
    expect((await question()).status).toBe("ask");
  });
});
