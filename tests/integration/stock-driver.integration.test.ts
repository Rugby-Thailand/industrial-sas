/** The driver's own phone: what a stranger with a code sees, says, and cannot do. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import { DRIVER_LIMITS } from "../../convex/model/stock/driver";
import * as counts from "../../convex/stock/counts";
import * as dayChecks from "../../convex/stock/dayChecks";
import * as driverCodes from "../../convex/stock/driverCodes";
import * as handling from "../../convex/stock/handling";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
import * as settings from "../../convex/stock/settings";
import { driverWorld, type DriverWorld } from "../fixtures/driver-world";
import { expectRefused } from "../fixtures/domain-results";
import { expectAllowed, expectWritten } from "../fixtures/stock-world";
import type { JobId } from "../fixtures/plan-world";
import type { LoadId, PalletId, Values } from "../fixtures/truck-world";

const today = "2026-12-28";
/** Bangkok is UTC+7. */
const at = (time: string, day = today) =>
  vi.setSystemTime(new Date(`${day}T${time}:00+07:00`));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at("07:20");
});
afterEach(() => void vi.useRealTimers());

const refusal = async (answer: Promise<unknown>) => {
  try {
    const { error } = expectAllowed(await answer) as {
      error?: { code: string; values?: Values };
    };
    return error ?? "WRITTEN";
  } catch (error) {
    return (error as { data: { code: string; values?: Values } }).data;
  }
};
const OVER = { said: false, why: "OVER" };

/** Everything of the stock, to see that nothing of it changed. */
const STOCK = [
  "finishedGoodsPallets",
  "finishedGoodsPlacements",
  "stockShipments",
  "stockShipmentPallets",
  "stockDispatches",
  "stockHistory",
  "stockPackJobs",
  "stockCounters",
  "auditEvents",
] as const;
const stockOf = async ({ world }: DriverWorld): Promise<string> =>
  JSON.stringify(await Promise.all(STOCK.map((table) => world.rows(table))));

describe("What the driver sees", () => {
  it("is this and nothing else, for the next truck of the building", async () => {
    const own = await driverWorld();
    const { world, s, h, m, siam, store, hold, putting, newJob, pack } = own;
    await store([s[0]!]);
    await hold([s[1]!]);
    // Somebody fills another truck with it.
    await putting([h[0]!]);
    const { customerId } = (await world.get(siam))!;
    await world.t.run(async (ctx) => {
      const companyId = await ctx.db.insert("customerCompanies", {
        orgId: world.orgA,
        code: "TG",
        name: "Top Gold",
        colour: 5,
        order: 1,
        version: 1,
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      } as never);
      await ctx.db.patch(customerId, { signColour: 8, companyId });
    });
    // Of another day, so it is not for this truck.
    const later = await newJob("FO-9", "Later", { deliveryOn: "2026-12-29" });
    await pack(later, 400);
    // Late, and it can leave now.
    const late = await newJob("FO-8", "Adam", { deliveryOn: "2026-12-20" });
    const a = await pack(late, 400);

    const code = await own.make();
    const none = { colour: null, company: null };
    const [s1, s2, s3, h1, h2, m1, a1] = await own.numbers([
      ...[s[0]!, s[1]!, s[2]!, h[0]!, h[1]!, m[0]!, a],
    ]);
    // The whole object: a field more would tell a stranger more.
    expect(await own.look(code)).toStrictEqual({
      rev: 0,
      said: null,
      customers: [
        {
          customer: { name: "Adam", ...none },
          pallets: [{ number: a1, place: "", state: "free" }],
          goes: 1,
        },
        {
          customer: { name: "Hana", ...none },
          pallets: [
            { number: h1, place: "", state: "stays" },
            { number: h2, place: "", state: "free" },
          ],
          goes: 1,
        },
        {
          customer: { name: "Mali", ...none },
          pallets: [{ number: m1, place: "", state: "free" }],
          goes: 1,
        },
        {
          customer: {
            name: "Siam",
            colour: 8,
            company: { code: "TG", name: "Top Gold" },
          },
          pallets: [
            { number: s1, place: "A01", state: "free" },
            // On hold or on another truck: they look the same, without a word.
            { number: s2, place: "", state: "stays" },
            { number: s3, place: "", state: "free" },
          ],
          goes: 2,
        },
      ],
      more: false,
    });
    expect(JSON.stringify(await own.look(code))).not.toMatch(
      /DAMAGED|FO-|Film|pcs|Fixture|2026-|"[a-z0-9]{20,}"/,
    );
  });

  it("is the stops of a planned truck, the first stop first", async () => {
    const own = await driverWorld();
    const { hana, siam, mali, s, h } = own;
    const truck = await own.plan([[hana], [[siam, 2]], [mali]]);
    await own.scan(truck, h[0]!);
    const code = await own.make(truck);
    const [h1, h2, s1, s2, s3, m1] = await own.numbers([
      ...[...h, ...s, own.m[0]!],
    ]);
    expect(await shown(own, code)).toEqual([
      ["Hana 1", `${h1} on`, `${h2} free`],
      // Two of them go, and nobody here knows yet which.
      ["Siam 2", `${s1} free`, `${s2} free`, `${s3} free`],
      ["Mali 1", `${m1} free`],
    ]);
  });
});

/** "Siam 2": so many of its pallets go. Then all that are listed. */
const shown = async (own: DriverWorld, code: string) =>
  (await own.look(code))!.customers.map(({ customer, pallets, goes }) => [
    `${customer.name} ${goes}`,
    ...pallets.map(({ number, state }) => `${number} ${state}`),
  ]);

describe("Fewer go with a planned truck than are here", () => {
  it("lists all of its jobs that are here and on no other truck", async () => {
    const own = await driverWorld();
    const { world, siam, hana, s, h, store, hold } = own;
    const extra = await own.newJob("FO-7", "Siam", {
      customerId: (await world.get(siam))!.customerId,
    });
    await own.pack(extra, 400);
    await world.t.run((ctx) => ctx.db.patch(siam, { ordered: 2_000 }));
    const last = await own.pack(siam, 400);
    const truck = await own.plan([[[siam, 1]]]);
    const other = await own.plan([[hana], [[siam, 1]]]);
    await store([s[0]!]);
    await hold([s[1]!]);
    await own.scan(other, s[2]!);
    await own.scan(other, h[0]!);
    const code = await own.make(truck);
    const [s1, s2, s4] = await own.numbers([s[0]!, s[1]!, last]);
    // Not the one on the other truck, no other job, and no other customer.
    const all = [["Siam 1", `${s1} free`, `${s2} stays`, `${s4} free`]];
    expect(await shown(own, code)).toEqual(all);
    // What waits in another building is not at this door.
    await world.t.run((ctx) =>
      ctx.db.patch(last, { waitingBuildingId: world.otherBuildingId }),
    );
    expect(await shown(own, code)).toEqual([all[0]!.slice(0, 3)]);
  });

  it("leaves with the one the driver named, not with the first", async () => {
    const own = await driverWorld();
    await own.store([own.s[0]!]);
    const truck = await own.plan([[[own.siam, 1]]]);
    const code = await own.make(truck);
    expect(await own.says(code, [own.s[2]!])).toEqual({ said: true, rev: 1 });
    expectWritten(await own.yes());
    expect(await own.sendings()).toMatchObject([{ pallets: [own.s[2]] }]);
    expect(await own.world.get(own.s[0]!)).not.toHaveProperty("retiredAt");
  });

  it("offers no more of a job once all that go are on the truck", async () => {
    const own = await driverWorld();
    const truck = await own.plan([[[own.siam, 1]], [own.hana]]);
    const code = await own.make(truck);
    await own.scan(truck, own.s[1]!);
    const [s1, s2, s3, h1, h2] = await own.numbers([...own.s, ...own.h]);
    expect(await shown(own, code)).toEqual([
      ["Siam 0", `${s1} stays`, `${s2} on`, `${s3} stays`],
      ["Hana 2", `${h1} free`, `${h2} free`],
    ]);
    expect(await own.says(code, [own.s[0]!])).toEqual({
      ...{ said: false, why: "NOT_THESE" },
    });
  });

  it("counts each job of a customer by itself", async () => {
    const own = await driverWorld();
    const { customerId } = (await own.world.get(own.siam))!;
    // Of this one five go, and two of them are packed.
    const more = await own.newJob("FO-7", "Siam", {
      ...{ customerId, ordered: 2_000 },
    });
    await own.pack(more, 400);
    await own.pack(more, 400);
    const code = await own.make(await own.plan([[[own.siam, 1], more]]));
    const [seen] = (await own.look(code))!.customers;
    expect([seen!.goes, seen!.pallets.length]).toEqual([3, 5]);
  });

  for (const turned of [false, true])
    it(`counts one that two jobs share after those of ${turned ? "the second" : "the first"} job`, async () => {
      const own = await driverWorld();
      const { customerId } = (await own.world.get(own.siam))!;
      const job = (number: string) =>
        own.newJob(number, "Siam", { customerId, ordered: 4_000 });
      const [one, two] = [await job("FO-71"), await job("FO-72")];
      const first = await own.pack(one, 400);
      await own.done(packing.full, {
        ...{ jobId: one, buildingId: own.buildingId, pieces: 200 },
        also: [{ jobId: two, pieces: 200 }],
      });
      const second = await own.pack(two, 400);
      const jobs: [JobId, number][] = [
        [one, 1],
        [two, 1],
      ];
      const code = await own.make(
        await own.plan([turned ? jobs.reverse() : jobs]),
      );
      // The shared one would take the place of both, and no yes does that.
      const [seen] = (await own.look(code))!.customers;
      expect([seen!.goes, seen!.pallets.length]).toEqual([2, 3]);
      await own.says(code, [first, second]);
      expectWritten(await own.yes());
    });

  it("takes one that two jobs share after the others, whatever was said first", async () => {
    const own = await driverWorld();
    const { customerId } = (await own.world.get(own.siam))!;
    const job = (number: string) =>
      own.newJob(number, "Siam", { customerId, ordered: 4_000 });
    const [one, two] = [await job("FO-71"), await job("FO-72")];
    const { palletIds } = await own.done(packing.full, {
      ...{ jobId: one, buildingId: own.buildingId, pieces: 200 },
      also: [{ jobId: two, pieces: 200 }],
    });
    const [shared] = palletIds as [PalletId];
    const second = await own.pack(two, 400);
    const code = await own.make(
      await own.plan([
        [
          [one, 1],
          [two, 1],
        ],
      ]),
    );
    expect((await own.look(code))!.customers[0]!.goes).toBe(2);
    await own.says(code, [shared, second]);
    expectWritten(await own.yes());
  });

  it("takes one that two jobs share after one below it", async () => {
    const own = await driverWorld();
    const { customerId } = (await own.world.get(own.siam))!;
    const job = (number: string) =>
      own.newJob(number, "Siam", { customerId, ordered: 4_000 });
    const [one, two] = [await job("FO-71"), await job("FO-72")];
    const single = await own.pack(two, 400);
    const { palletIds } = await own.done(packing.full, {
      ...{ jobId: one, buildingId: own.buildingId, pieces: 200 },
      also: [{ jobId: two, pieces: 200 }],
    });
    const [shared] = palletIds as [PalletId];
    // The shared one on top: it comes down first, and is counted last.
    await own.store([single], "A02");
    await own.store([shared], "A02");
    const code = await own.make(
      await own.plan([
        [
          [one, 1],
          [two, 1],
        ],
      ]),
    );
    expect((await own.look(code))!.customers[0]!.goes).toBe(2);
    await own.says(code, [shared, single]);
    expectWritten(await own.yes());
  });

  it("stays while it has to be fetched to the waiting area first", async () => {
    const own = await driverWorld({ plan: "skip", fetch: "must" });
    const [a, b] = await own.numbers([own.s[0]!, own.s[1]!]);
    await own.store([own.s[0]!], "A01");
    const code = await own.make();
    const seen = (await own.look(code))!.customers.flatMap(
      ({ pallets }) => pallets,
    );
    const stateOf = (number: string) =>
      seen.find((pallet) => pallet.number === number);
    // Where it stands is nothing for whoever cannot take it.
    expect(stateOf(a!)).toEqual({ number: a, place: "", state: "stays" });
    expect(stateOf(b!)).toMatchObject({ state: "free" });
    expect(await own.says(code, [own.s[0]!])).toEqual({
      said: false,
      why: "NOT_THESE",
    });
  });

  it("stays while its place is being counted, and goes after it", async () => {
    const own = await driverWorld();
    const { A01 } = own.world.places;
    await own.store([own.s[0]!], "A01");
    const code = await own.make(await own.plan([[own.siam]]));
    const states = async () => {
      const [seen] = (await own.look(code))!.customers;
      return [seen!.goes, ...seen!.pallets.map(({ state }) => state)];
    };
    expect(await states()).toEqual([3, "free", "free", "free"]);
    const { documentId: countId } = await own.done(counts.start, {
      ...{ buildingId: own.buildingId, locationIds: [A01.id] },
      ...{ scope: { kind: "PICKED" }, blind: false, still: true },
    });
    expect(await states()).toEqual([2, "stays", "free", "free"]);
    expect(await own.says(code, [own.s[0]!])).toMatchObject({
      why: "NOT_THESE",
    });
    await own.done(counts.mark, {
      ...{ countId, locationId: A01.id, missing: [], found: [] },
    });
    expect(await states()).toEqual([3, "free", "free", "free"]);
  });

  it("says yes to no more than go, and a no and a new note put it right", async () => {
    const own = await driverWorld();
    const truck = await own.plan([[[own.siam, 1]], [own.hana]]);
    const code = await own.make(truck);
    // The phone waits with it, but the server takes it as it is said.
    expect(await own.says(code, [own.s[0]!, own.s[2]!])).toMatchObject({
      said: true,
    });
    const [, , third] = await own.numbers(own.s);
    for (const more of [{}, { anyway: ["ON_A_PLAN", "TOO_EARLY"] }])
      expect(await refusal(own.yes(more))).toEqual({
        code: "JOB_IS_ON",
        values: { pallet: third, job: "FO-1", pallets: 1 },
      });
    expect(await own.sendings()).toEqual([]);
    expect(await own.world.get(truck)).toMatchObject({ status: "PLANNED" });
    expectWritten(await own.no());
    await own.says(code, [own.s[2]!, own.h[1]!]);
    expectWritten(await own.yes());
    expect((await own.sendings()).map(({ pallets }) => pallets)).toEqual([
      [own.s[2]],
      [own.h[1]],
    ]);
  });
});

/** This customer wants every pallet scanned. */
const wantsScans = async (own: DriverWorld, jobId: JobId) =>
  own.done(settings.saveCustomer, {
    customerId: (await own.world.get(jobId))!.customerId,
    set: { scan: true },
  });
const statesOf = async (own: DriverWorld, code: string) =>
  new Map(
    (await own.look(code))!.customers.flatMap(({ pallets }) =>
      pallets.map(({ number, state }) => [number, state] as const),
    ),
  );

describe("What somebody here has to scan", () => {
  it("cannot be said by a driver, and the rest goes as ever", async () => {
    const own = await driverWorld();
    await wantsScans(own, own.siam);
    await own.hold([own.s[1]!]);
    const code = await own.make();
    const [s1, s2, h1] = await own.numbers([own.s[0]!, own.s[1]!, own.h[0]!]);
    const states = await statesOf(own, code);
    expect([s1, s2, h1].map((number) => states.get(number!))).toEqual([
      "scan",
      // Nothing says why this one stays.
      "stays",
      "free",
    ]);
    expect(await own.say(code, [h1!, s1!], 0)).toEqual({
      said: false,
      why: "NOT_THESE",
    });
    await own.says(code, [own.h[0]!]);
    expectWritten(await own.yes());
    expect((await own.sendings()).map(({ to }) => to)).toEqual(["Hana"]);
  });

  it("is on the truck once it was scanned onto it", async () => {
    const own = await driverWorld();
    await wantsScans(own, own.siam);
    const truck = await own.plan([[own.hana], [own.siam]]);
    const code = await own.make(truck);
    await own.scan(truck, own.s[0]!);
    // Tapped, not scanned: the truck cannot leave with it like this.
    await own.put([own.s[1]!], { shipmentId: truck });
    const numbers = await own.numbers(own.s);
    const seen = async () => {
      const states = await statesOf(own, code);
      return numbers.map((number) => states.get(number));
    };
    expect(await seen()).toEqual(["on", "scan", "scan"]);
    await own.says(code, [own.h[0]!]);
    expect(await refusal(own.yes())).toMatchObject({
      code: "SCAN_THE_TRUCK",
      values: { pallets: 1 },
    });
    await own.scan(truck, own.s[1]!);
    expect(await seen()).toEqual(["on", "on", "scan"]);
    expectWritten(await own.yes());
    expect((await own.sendings()).map(({ to }) => to)).toEqual([
      "Hana",
      "Siam",
    ]);
  });

  it("is nothing for a driver where everything is scanned", async () => {
    const own = await driverWorld();
    await own.steps({ scan: "must" });
    expect(await own.offers()).toEqual({ on: false, codes: [] });
    expect((await own.making()).value.error).toMatchObject({
      code: "DRIVER_CODES_SCAN",
    });
  });
});

describe("What the driver says", () => {
  it("is a note on the code, and nothing of the stock moves", async () => {
    const own = await driverWorld();
    const code = await own.make();
    const before = await stockOf(own);
    expect(await own.says(code, [own.s[0]!, own.h[0]!])).toEqual({
      said: true,
      rev: 1,
    });
    expect(await stockOf(own)).toBe(before);
    const [row] = await own.world.rows("stockDriverCodes");
    const { palletIds, numbers } = row!.note!;
    expect([...palletIds].sort()).toEqual([own.s[0]!, own.h[0]!].sort());
    // The numbers stand beside it, so the same note again reads no pallet.
    expect(numbers).toEqual(await own.numbers(palletIds));
    // It can be changed, and taken back.
    await own.says(code, [own.s[1]!]);
    expect((await own.look(code))!.said).toEqual(
      await own.numbers([own.s[1]!]),
    );
    await own.says(code, []);
    expect(await own.look(code)).toMatchObject({ rev: 3, said: null });
    expect(await stockOf(own)).toBe(before);
  });

  it("takes only pallets that are offered, by their number", async () => {
    const own = await driverWorld();
    await own.hold([own.s[1]!]);
    const code = await own.make();
    const [free, held] = await own.numbers([own.s[0]!, own.s[1]!]);
    const NOT_THESE = { said: false, why: "NOT_THESE" };
    for (const pallets of [
      [free!, held!],
      [free!, "P-999999"],
      [own.s[0]! as string],
      ["x".repeat(DRIVER_LIMITS.number + 1)],
      Array.from({ length: DRIVER_LIMITS.pallets + 1 }, (_, i) => `P-${i}`),
    ])
      expect(await own.say(code, pallets, 0)).toEqual(NOT_THESE);
    expect((await own.look(code))!.said).toBeNull();
    // Twice the same is one pallet.
    expect(await own.say(code, [free!, free!], 0)).toEqual({
      said: true,
      rev: 1,
    });
    expect((await own.codes())[0]!.note!.pallets).toBe(1);
  });

  it("is the same on two phones, and none overwrites what it has not seen", async () => {
    const own = await driverWorld();
    const code = await own.make();
    const [a, b] = await own.numbers([own.s[0]!, own.h[0]!]);
    expect(await own.say(code, [a!], 0)).toEqual({ said: true, rev: 1 });
    // The other phone still showed an empty note.
    expect(await own.say(code, [b!], 0)).toEqual({
      said: false,
      why: "CHANGED",
    });
    expect((await own.look(code))!.said).toEqual([a]);
    // Now it has seen it, so the last one counts.
    expect(await own.say(code, [b!], 1)).toEqual({ said: true, rev: 2 });
    expect((await own.look(code))!.said).toEqual([b]);
    // An answer that got lost: the same again is not a change.
    expect(await own.say(code, [b!], 1)).toEqual({ said: true, rev: 2 });
  });

  it("counts whatever is asked with a code, also the same note again", async () => {
    const own = await driverWorld();
    const code = await own.make();
    const [a] = await own.numbers([own.s[0]!]);
    const asked = async () =>
      (await own.world.rows("stockDriverCodes"))[0]!.wrote?.count;
    await own.say(code, [a!], 0);
    expect(await asked()).toBe(1);
    // Its answer was lost.
    expect(await own.say(code, [a!], 0)).toEqual({ said: true, rev: 1 });
    expect(await asked()).toBe(2);
    // The same note is not right for every number: only for the one before.
    // And a note that was never there is wrong with any.
    for (const [note, rev] of [
      [[a!], -1],
      [[a!], 0.5],
      [[], 99],
      [[], 0],
      [[], -1],
      [[], 1e300],
    ] as const)
      expect(await own.say(code, note, rev)).toEqual({
        said: false,
        why: "CHANGED",
      });
    expect(await asked()).toBe(8);
    const { limit } = DRIVER_LIMITS.say;
    for (let i = 8; i < limit; i += 1) await own.say(code, [a!], 0);
    // Used up: neither a wrong note nor a right one is looked up any more,
    // nor the truck and the building of the code.
    for (const rev of [99, 1, 0])
      expect(await own.say(code, rev ? [] : [a!], rev)).toEqual({
        said: false,
        why: "TOO_OFTEN",
      });
    expect(await asked()).toBe(limit);
    expect((await own.look(code))!.said).toEqual([a]);
  });

  it("is not a lost answer when nothing was said before", async () => {
    const own = await driverWorld();
    const code = await own.make();
    expect(await own.say(code, [], -1)).toEqual({
      said: false,
      why: "CHANGED",
    });
    expect((await own.look(code))!.rev).toBe(0);
  });

  it("is written so often at most", async () => {
    const own = await driverWorld();
    const code = await own.make();
    const [a, b] = await own.numbers([own.s[0]!, own.h[0]!]);
    const { limit, windowMs } = DRIVER_LIMITS.say;
    let rev = 0;
    for (let i = 0; i < limit; i += 1)
      // One that is refused was looked up as well, so it counts.
      if (i % 2) await own.say(code, ["P-999999"], rev);
      else {
        await own.say(code, [i % 4 ? a! : b!], rev);
        rev += 1;
      }
    expect(await own.say(code, [], rev)).toEqual({
      said: false,
      why: "TOO_OFTEN",
    });
    expect((await own.look(code))!.rev).toBe(rev);
    // Over is over, also for a code that asked too often.
    const { world } = own;
    const building = (status: "ACTIVE" | "ARCHIVED") =>
      world.t.run((ctx) => ctx.db.patch(world.buildingId, { status }));
    await building("ARCHIVED");
    expect(await own.say(code, [], rev)).toEqual({ said: false, why: "OVER" });
    await building("ACTIVE");
    vi.setSystemTime(Date.now() + windowMs);
    expect(await own.say(code, [], rev)).toEqual({ said: true, rev: rev + 1 });
  });
});

describe("A code", () => {
  it("is long, random and only kept as its hash", async () => {
    const own = await driverWorld();
    const { value } = await own.making();
    expect(value).toMatchObject({ time: "07:20", written: true });
    expect(value.code).toMatch(/^[\w-]{43}$/);
    const other = await own.make();
    expect(other).not.toBe(value.code);
    const [codes, routes] = await Promise.all([
      own.world.rows("stockDriverCodes"),
      own.world.rows("stockDriverRoutes"),
    ]);
    for (const text of [value.code, other])
      expect(JSON.stringify([codes, routes])).not.toContain(text);
    expect(routes.map(({ codeHash }) => codeHash)).toEqual([
      expect.stringMatching(/^[0-9a-f]{64}$/),
      expect.stringMatching(/^[0-9a-f]{64}$/),
    ]);
    // Nobody who is signed in can read it again either.
    expect(JSON.stringify(await own.codes())).not.toContain(other);
  });

  it("that is wrong, cut or longer is like one that never was", async () => {
    const own = await driverWorld();
    const code = await own.make();
    for (const wrong of [
      "",
      code.slice(0, -1),
      `${code}A`,
      `${code} `,
      code.toLowerCase(),
      "A".repeat(43),
      "x".repeat(100_000),
    ]) {
      expect(await own.look(wrong)).toBeNull();
      expect(await own.say(wrong, [], 0)).toEqual(OVER);
    }
  });

  const ENDS: Record<
    string,
    (own: DriverWorld, truck: LoadId) => Promise<unknown>
  > = {
    "its truck leaves": async ({ goes, scan, s }, truck) => {
      await scan(truck, s[0]!);
      await goes(truck);
    },
    "its truck is said to have left in the evening": async (own, truck) => {
      await own.scan(truck, own.s[0]!);
      at("18:00");
      await own.done(dayChecks.answer, {
        buildingId: own.buildingId,
        day: today,
        truckIds: [truck],
        palletIds: [],
      });
    },
    "a new one is made for it": ({ make }, truck) => make(truck),
    "the day is over in Bangkok": async () => at("00:00", "2026-12-29"),
    "the rule is switched off": ({ rule }) => rule(false),
  };
  for (const [when, ends] of Object.entries(ENDS))
    it(`is over when ${when}`, async () => {
      const own = await driverWorld();
      const truck = await own.plan([[own.siam]]);
      const code = await own.make(truck);
      await own.says(code, [own.s[1]!]);
      const [before] = await own.codes();
      await ends(own, truck);
      expect(await own.look(code)).toBeNull();
      expect(await own.say(code, [], 1)).toEqual(OVER);
      expect(await refusal(own.yes({}, undefined, before!))).toMatchObject({
        code: "DRIVER_NOTE_OVER",
      });
    });

  it("lives until midnight in Bangkok, and its hash goes then", async () => {
    const own = await driverWorld();
    at("23:59");
    const code = await own.make();
    expect(await own.look(code)).not.toBeNull();
    const [job] = await own.world.t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(new Date(job!.scheduledTime).toISOString()).toBe(
      "2026-12-28T17:00:00.000Z",
    );
    const [route] = await own.world.rows("stockDriverRoutes");
    await own.world.t.mutation(internal.stock.driverCodes.end, {
      routeId: route!._id,
    });
    expect(await own.world.rows("stockDriverRoutes")).toEqual([]);
    expect(await own.world.rows("stockDriverCodes")).toEqual([]);
    // Once more does nothing.
    await own.world.t.mutation(internal.stock.driverCodes.end, {
      routeId: route!._id,
    });
  });

  it("never opens again, whatever is taken back", async () => {
    const own = await driverWorld();
    const truck = await own.plan([[own.siam]]);
    const [first, second] = [await own.make(truck), await own.make()];
    await own.scan(truck, own.s[0]!);
    await own.goes(truck);
    expectWritten(await own.back(truck));
    expect(await own.look(first)).toBeNull();
    // Off, and that is undone: on again, and still over.
    const off = await own.rule(false);
    await own.undo(off);
    expect((await own.world.rows("stockSettings"))[0]!.trucks!.driver).toBe(
      true,
    );
    expect(await own.look(second)).toBeNull();
    // On, and that is undone: off at once, and the next "on" opens nothing.
    await own.rule(false);
    const on = await own.rule(true);
    const third = await own.make();
    await own.undo(on);
    expect(await own.look(third)).toBeNull();
    await own.rule(true);
    expect(await own.look(third)).toBeNull();
  });

  it("opens one truck: each planned one has its own", async () => {
    const own = await driverWorld();
    const first = await own.plan([[own.siam]]);
    const second = await own.plan([[own.hana]]);
    const [one, two] = [await own.make(first), await own.make(second)];
    const names = async (code: string) =>
      (await own.look(code))?.customers.map(({ customer }) => customer.name);
    expect(await names(one)).toEqual(["Siam"]);
    expect(await names(two)).toEqual(["Hana"]);
    expect(await own.says(one, [own.h[0]!])).toEqual({
      said: false,
      why: "NOT_THESE",
    });
    await own.says(one, own.s);
    expectWritten(await own.yes());
    expect(await names(one)).toBeUndefined();
    expect(await names(two)).toEqual(["Hana"]);
  });

  it("for the next truck is over with that truck, and not with another", async () => {
    const own = await driverWorld();
    const standing = await own.put([own.s[0]!]);
    at("07:30");
    const code = await own.make();
    // It stood there before the code was made.
    await own.goes(standing);
    expect(await own.look(code)).not.toBeNull();
    // The driver said others, so this one is not theirs.
    await own.says(code, [own.h[0]!]);
    await own.goes(await own.put([own.s[1]!]));
    expect((await own.look(code))!.said).toHaveLength(1);
    // Somebody loaded it by hand after all.
    await own.goes(await own.put([own.h[0]!]));
    expect(await own.look(code)).toBeNull();
    // Nothing said: the next truck that leaves is the one.
    const next = await own.make();
    await own.goes(await own.put([own.h[1]!]));
    expect(await own.look(next)).toBeNull();
  });

  it("is made by somebody who may load, and only with the rule", async () => {
    const own = await driverWorld();
    const { world, warehouseId, buildingId } = own;
    const args = { warehouseId, buildingId };
    await expect(
      world.t.action(api.stock.driverCodes.make, args),
    ).rejects.toMatchObject({ data: { kind: "TENANT_CONTEXT_DENIED" } });
    await expect(
      world.t
        .withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_b" })
        .action(api.stock.driverCodes.make, args),
    ).rejects.toMatchObject({ data: { kind: "TENANT_CONTEXT_DENIED" } });
    const gone = await own.put([own.s[0]!]);
    await own.goes(gone);
    expect((await own.making(gone)).value.error).toMatchObject({
      code: "TRUCK_HAS_LEFT",
    });
    // One that is filled without a plan has no code: it is not the next one.
    const filling = await own.put([own.s[1]!]);
    expect((await own.making(filling)).value.error).toMatchObject({
      code: "LOAD_NOT_FOUND",
    });
    await own.steps({ plan: "must" });
    expect((await own.making()).value.error).toMatchObject({
      code: "PLAN_FIRST",
    });
    await own.rule(false);
    expect((await own.making()).value.error).toMatchObject({
      code: "DRIVER_CODES_OFF",
    });
    expect(await world.rows("stockDriverCodes")).toEqual([]);
    expect(await world.rows("stockDriverRoutes")).toEqual([]);
  });

  it("is one of so many", async () => {
    const own = await driverWorld();
    const { world, warehouseId, buildingId } = own;
    const { ofPerson, ofWarehouse, make } = DRIVER_LIMITS;
    const { customerId } = (await world.get(own.siam))!;
    const stops = [{ customerId, jobs: [{ jobId: own.siam, day: today }] }];
    const others = (count: number, createdByUserId = world.userA) =>
      world.t.run(async (ctx) => {
        for (let i = 0; i < count; i += 1) {
          const shipmentId = await ctx.db.insert("stockShipments", {
            ...{ orgId: world.orgA, warehouseId, buildingId },
            ...{ number: `X-${createdByUserId}-${i}`, status: "PLANNED" },
            ...{ leavesOn: today, lines: [], createdAt: 1, updatedAt: 1 },
            ...{ createdByUserId, updatedByUserId: createdByUserId, stops },
          } as never);
          await ctx.db.insert("stockDriverCodes", {
            ...{ orgId: world.orgA, warehouseId, buildingId, shipmentId },
            ...{ day: today, createdAt: Date.now(), createdByUserId, rev: 0 },
            leavesOn: today,
          } as never);
        }
      });
    await others(ofPerson - 1);
    await own.make();
    // The same truck again is not one more.
    await own.make();
    const truck = await own.plan([[own.siam]]);
    expect((await own.making(truck)).value.error).toEqual({
      code: "DRIVER_CODES_OWN",
      values: { most: ofPerson },
    });
    const other = await world.t.run((ctx) =>
      ctx.db.insert("users", {
        clerkUserId: "user_other",
        displayName: "Other",
        status: "ACTIVE",
      }),
    );
    await others(ofWarehouse - ofPerson, other);
    expect((await own.making(truck)).value.error).toEqual({
      code: "DRIVER_CODES_MANY",
      values: { most: ofWarehouse },
    });
    for (let i = 2; i < make.limit; i += 1) await own.make();
    expect((await own.making()).value.error).toEqual({
      code: "DRIVER_CODES_OFTEN",
      values: { minutes: 10 },
    });
  });

  it("of a building that was closed takes nobody's place", async () => {
    const own = await driverWorld();
    const { world, warehouseId } = own;
    const { otherBuildingId } = world;
    await world.t.run(async (ctx) => {
      for (let i = 0; i < DRIVER_LIMITS.ofPerson; i += 1)
        await ctx.db.insert("stockDriverCodes", {
          ...{ orgId: world.orgA, warehouseId, buildingId: otherBuildingId },
          ...{ day: today, createdAt: Date.now(), rev: 0 },
          createdByUserId: world.userA,
        } as never);
    });
    expect((await own.making()).value.error).toMatchObject({
      code: "DRIVER_CODES_OWN",
    });
    await world.t.run((ctx) =>
      ctx.db.patch(otherBuildingId, { status: "ARCHIVED" }),
    );
    await own.make();
    expect(await world.rows("stockDriverCodes")).toHaveLength(1);
  });

  it("of another business is of nobody here", async () => {
    const own = await driverWorld();
    const { world } = own;
    const code = await own.make();
    await own.says(code, [own.s[0]!]);
    const [view] = await own.codes();
    const [row] = await world.rows("stockDriverCodes");
    // The same row, but of the other business.
    const foreign = await world.t.run(async (ctx) => {
      const { _id, _creationTime, ...fields } = row!;
      return ctx.db.insert("stockDriverCodes", {
        ...fields,
        orgId: world.orgB,
      });
    });
    expect(
      await refusal(own.yes({}, undefined, { id: foreign, rev: view!.rev })),
    ).toMatchObject({ code: "DRIVER_NOTE_OVER" });
    // A route never leads into another business.
    await world.t.run(async (ctx) => {
      const route = (await ctx.db.query("stockDriverRoutes").collect())[0]!;
      await ctx.db.patch(route._id, { codeId: foreign });
    });
    expect(await own.look(code)).toBeNull();
    expect(await own.say(code, [], 1)).toEqual(OVER);
  });

  it("is over with its business, warehouse or building", async () => {
    const own = await driverWorld();
    const { world } = own;
    const code = await own.make();
    const off = async (id: Parameters<typeof world.get>[0], status: string) => {
      await world.t.run((ctx) => ctx.db.patch(id, { status } as never));
      const seen = await own.look(code);
      await world.t.run((ctx) =>
        ctx.db.patch(id, { status: "ACTIVE" } as never),
      );
      return seen;
    };
    expect(await off(world.orgA, "SUSPENDED")).toBeNull();
    expect(await off(own.warehouseId, "INACTIVE")).toBeNull();
    expect(await off(own.buildingId, "ARCHIVED")).toBeNull();
    expect(await own.look(code)).not.toBeNull();
  });
});

describe("Yes", () => {
  it("puts them on the truck and lets it leave, in the name of who said it", async () => {
    const own = await driverWorld();
    const { world, s, h } = own;
    await own.store([s[0]!]);
    const code = await own.make();
    await own.says(code, [s[0]!, s[1]!, h[0]!]);
    at("08:05");
    const [view] = await own.codes();
    expect(view).toMatchObject({
      time: "07:20",
      truckId: null,
      by: { name: "Fixture A" },
      note: {
        pallets: 3,
        besides: 0,
        customers: [
          { customer: { name: "Hana" }, pallets: [{ id: h[0] }] },
          {
            customer: { name: "Siam" },
            pallets: [{ id: s[0], place: "A01" }, { id: s[1] }],
          },
        ],
      },
    });
    const before = (await world.rows("stockHistory")).length;
    const answer = await own.yes();
    const truck = expectWritten(answer) as LoadId;
    expect(await world.get(truck)).toMatchObject({ status: "SENT" });
    expect(
      (await own.sendings()).map(({ to, pallets }) => [to, pallets]),
    ).toEqual(
      expect.arrayContaining([
        ["Siam", expect.arrayContaining([s[0], s[1]])],
        ["Hana", [h[0]]],
      ]),
    );
    const book = (await world.rows("stockHistory")).slice(before);
    expect(book).toHaveLength(1);
    expect(book[0]).toMatchObject({
      kind: "SHIPPED",
      byUserId: world.userA,
      text: {
        key: "flows.truckLeftByDriver",
        values: { pallets: 3, customers: 2, time: "07:20" },
      },
    });
    expect(await own.look(code)).toBeNull();
    expect(await own.codes()).toEqual([]);

    // It has not left after all: a truck like any other, with all on it.
    expectWritten(await own.back(truck));
    expect(await world.get(truck)).toMatchObject({ status: "LOADING" });
    expect((await own.screen(truck)).load!.status).toBe("LOADING");
    expectWritten(await own.leave(truck));
  });

  it("takes along what is on a planned truck already", async () => {
    const own = await driverWorld();
    const truck = await own.plan([[own.siam], [own.hana]]);
    await own.scan(truck, own.h[0]!);
    const code = await own.make(truck);
    await own.says(code, [own.h[1]!, ...own.s]);
    expect((await own.codes())[0]).toMatchObject({
      truckId: truck,
      no: 1,
      note: { pallets: 4, besides: 1 },
    });
    expect(expectWritten(await own.yes())).toBe(truck);
    expect((await own.sendings()).map(({ to }) => to)).toEqual([
      "Siam",
      "Hana",
    ]);
  });

  it("counts once, however often it is said", async () => {
    const own = await driverWorld();
    await own.says(await own.make(), [own.s[0]!]);
    const [view] = await own.codes();
    const first = await own.yes({}, "the same tap", view);
    expect(
      expectAllowed(await own.yes({}, "the same tap", view)),
    ).toMatchObject({ ...expectAllowed(first), replayed: true });
    expect(await refusal(own.yes({}, undefined, view))).toMatchObject({
      code: "DRIVER_NOTE_OVER",
    });
    expect(await own.sendings()).toHaveLength(1);
  });

  const STOPS: Record<
    string,
    readonly [code: string, (own: DriverWorld) => Promise<unknown>]
  > = {
    "one is on hold": ["PALLET_ON_HOLD", ({ hold, s }) => hold([s[1]!])],
    "somebody loads one meanwhile": [
      "PALLET_ON_OTHER_TRUCK",
      ({ put, s }) => put([s[1]!]),
    ],
    "one is not here any more": [
      "PALLET_GONE",
      ({ done, buildingId, s }) =>
        done(handling.takeOut, {
          ...{ buildingId, palletIds: [s[1]!], reason: "LOST" },
        }),
    ],
    "their customer wants them scanned since": [
      "SCAN_THE_TRUCK",
      (own) => wantsScans(own, own.siam),
    ],
    "it has to stand in a spot": [
      "PALLET_NOT_IN_A_SPOT",
      ({ steps }) => steps({ plan: "skip", store: "must" }),
    ],
    "something stands on it": [
      "PALLET_ON_TOP",
      ({ store, s }) => store([s[0]!, s[2]!], "A02"),
    ],
  };
  for (const [why, [stop, happens]] of Object.entries(STOPS))
    it(`is refused, and nothing has happened, when ${why}`, async () => {
      const own = await driverWorld();
      const code = await own.make();
      await own.says(code, [own.s[0]!, own.s[1]!]);
      await happens(own);
      const [before, sent] = [await stockOf(own), await own.sendings()];
      const [view] = await own.codes();
      const problem = await refusal(own.yes({}, undefined, view));
      expect(problem).toMatchObject({ code: stop });
      if (stop.startsWith("PALLET_"))
        expect((problem as { values?: Values }).values!.pallet).toMatch(/^P-/);
      expect(await own.sendings()).toEqual(sent);
      const after = JSON.parse(await stockOf(own)) as unknown[][];
      // A refusal may leave its line in the audit, and nothing else.
      expect(after.slice(0, -1)).toEqual(
        (JSON.parse(before) as unknown[][]).slice(0, -1),
      );
      // The note is still there, for a no or another try.
      expect((await own.codes())[0]!.note!.pallets).toBe(2);
    });

  describe("asks about goods of a later day, as nobody here has read it", () => {
    const later = "2027-01-08";
    const move = ({ changeJob, siam }: DriverWorld) =>
      changeJob(siam, { deliveryOn: later });

    it("on the next truck", async () => {
      const own = await driverWorld();
      await own.says(await own.make(), [own.s[0]!, own.h[0]!]);
      const days = async () =>
        (await own.codes())[0]!.note!.customers.map(({ customer, pallets }) => [
          customer!.name,
          ...pallets.map(({ day }) => day),
        ]);
      // Today, as nearly all are, is not said.
      expect(await days()).toEqual([
        ["Hana", null],
        ["Siam", null],
      ]);
      await move(own);
      expect(await days()).toEqual([
        ["Hana", null],
        ["Siam", later],
      ]);
      expect(await refusal(own.yes())).toMatchObject({
        code: "OTHER_DAY",
        values: { customer: "Siam", day: later },
      });
      expect(await own.sendings()).toEqual([]);
      expectWritten(await own.yes({ anyway: ["OTHER_DAY"] }));
    });

    it("on a truck of which the office planned that", async () => {
      const own = await driverWorld();
      await move(own);
      const truck = await own.plan([[own.siam]]);
      // Goods of that day are on it already, which says nothing about these.
      await own.scan(truck, own.s[0]!);
      await own.says(await own.make(truck), [own.s[1]!]);
      expect(await refusal(own.yes())).toMatchObject({
        code: "OTHER_DAY",
        values: { day: later },
      });
      expectWritten(await own.yes({ anyway: ["OTHER_DAY"] }));
    });

    it("and not about late goods, but it says their day", async () => {
      const own = await driverWorld();
      const late = await own.newJob("FO-8", "Adam", {
        deliveryOn: "2026-12-20",
      });
      await own.says(await own.make(), [await own.pack(late, 400)]);
      expect((await own.codes())[0]!.note!.customers[0]!.pallets[0]!.day).toBe(
        "2026-12-20",
      );
      expectWritten(await own.yes());
    });
  });

  it("does not ask about colours on a planned truck", async () => {
    const own = await driverWorld();
    for (const id of [own.siam, own.hana]) {
      const { customerId } = (await own.world.get(id))!;
      await own.world.t.run((ctx) =>
        ctx.db.patch(customerId, { signColour: 3 }),
      );
    }
    const truck = await own.plan([[own.siam], [own.hana]]);
    await own.says(await own.make(truck), [own.s[0]!, own.h[0]!]);
    expectWritten(await own.yes());
  });

  it("is never taken when the loading order is a must", async () => {
    const own = await driverWorld({ plan: "skip", order: "must" });
    // Siam is the last stop, so it goes in first.
    const truck = await own.plan([[own.hana], [own.siam]]);
    await own.says(await own.make(truck), [own.h[0]!]);
    for (const more of [{}, { anyway: ["TOO_EARLY"] }])
      expect(await refusal(own.yes(more))).toMatchObject({
        code: "TOO_EARLY",
        values: { must: 1 },
      });
    expect(await own.sendings()).toEqual([]);
  });

  it("can be undone with what it answers", async () => {
    const own = await driverWorld();
    await own.says(await own.make(), own.h);
    const answer = expectAllowed(await own.yes()) as Values;
    expect(answer).toEqual({
      ...{ written: true, replayed: false },
      documentId: expect.any(String) as string,
      historyId: expect.any(String) as string,
    });
    expect(await own.sums(own.hana)).toMatchObject({ here: 0, left: 800 });
    expectWritten(await own.undo(answer));
    expect(await own.sums(own.hana)).toMatchObject({ here: 800, left: 0 });
  });

  it("asks once what the loading page asks, and goes on with the answer", async () => {
    const own = await driverWorld();
    const { world, siam, hana } = own;
    for (const id of [siam, hana]) {
      const { customerId } = (await world.get(id))!;
      await world.t.run((ctx) => ctx.db.patch(customerId, { signColour: 3 }));
    }
    await own.says(await own.make(), [own.s[0]!, own.h[0]!]);
    expect(await refusal(own.yes())).toMatchObject({ code: "SAME_COLOUR" });
    expect(await own.sendings()).toEqual([]);
    expectWritten(await own.yes({ anyway: ["SAME_COLOUR"] }));
  });

  it("means the note that was read, not what the driver says meanwhile", async () => {
    const own = await driverWorld();
    const code = await own.make();
    await own.says(code, [own.s[0]!]);
    const [read] = await own.codes();
    await own.says(code, [own.s[0]!, own.s[1]!]);
    expect(await refusal(own.yes({}, undefined, read))).toMatchObject({
      code: "DRIVER_NOTE_CHANGED",
    });
    expect(await own.sendings()).toEqual([]);
    expectWritten(await own.yes());
    // And the driver who changes it after that hears that it is over.
    expect(await own.say(code, [], 2)).toEqual(OVER);
  });

  it("means the truck that was read, not what was put on it meanwhile", async () => {
    const own = await driverWorld();
    const { s: siam, h: hana } = own;
    const truck = await own.plan([[[own.siam, 2]], [[own.hana, 2]]]);
    const code = await own.make(truck);
    await own.says(code, [siam[0]!]);
    const view = async () => (await own.codes())[0]!;
    const changed = async (read: Awaited<ReturnType<typeof view>>) =>
      expect(await refusal(own.yes({}, undefined, read))).toEqual({
        code: "DRIVER_TRUCK_CHANGED",
      });
    let read = await view();
    expect(read.note).toMatchObject({ pallets: 1, besides: 0 });
    // Somebody fills it meanwhile. The driver's note is the same.
    const first = await own.put([hana[0]!], { shipmentId: truck });
    expect(first).toBe(truck);
    expect((await view()).rev).toBe(read.rev);
    await changed(read);

    // Only a part of the pallet that the driver named: the note says so.
    read = await view();
    expect(read.note).toMatchObject({ pallets: 1, besides: 1 });
    await own.put([siam[0]!], { shipmentId: truck, pieces: 100 });
    await changed(read);
    expect(await own.sendings()).toEqual([]);
    read = await view();
    expect(
      read.note!.customers.flatMap(({ pallets }) => pallets),
    ).toMatchObject([{ id: siam[0], part: 100 }]);

    // It is taken off again: that is another truck as well.
    await own.done(loads.takeOff, { shipmentId: truck, palletIds: [hana[0]!] });
    await changed(read);
    expectWritten(await own.yes());
    expect(await own.sums(own.siam)).toMatchObject({ left: 100 });
  });

  it("needs a login, the right to load, and a note", async () => {
    const own = await driverWorld();
    const { world, warehouseId } = own;
    const code = await own.make();
    expect(await refusal(own.yes())).toMatchObject({
      code: "DRIVER_NOTE_OVER",
    });
    await own.says(code, [own.s[0]!]);
    const [{ id: codeId, rev } = { id: "", rev: 0 }] = await own.codes();
    const args = { warehouseId, requestId: "stranger", codeId, rev } as never;
    const { yes, no } = api.stock.driverCodes;
    for (const asked of [
      world.t.mutation(yes, { ...(args as object), truck: "" } as never),
      world.t.mutation(no, args),
    ])
      await expect(asked).rejects.toMatchObject({
        data: { kind: "TENANT_CONTEXT_DENIED" },
      });
    await expect(
      world.t.query(api.stock.driverCodes.open, {
        warehouseId,
        buildingId: own.buildingId,
      }),
    ).rejects.toMatchObject({ data: { kind: "TENANT_CONTEXT_DENIED" } });
    expect(await own.sendings()).toEqual([]);
  });
});

describe("No", () => {
  it("throws the note away, and the driver can say it again", async () => {
    const own = await driverWorld();
    const code = await own.make();
    await own.says(code, [own.s[0]!]);
    const before = JSON.parse(await stockOf(own)) as unknown[][];
    expectWritten(await own.no());
    expect(await own.look(code)).toMatchObject({ rev: 2, said: null });
    // The phone showed the note that is gone, and hears of it.
    expect(await own.say(code, await own.numbers([own.s[1]!]), 1)).toEqual({
      said: false,
      why: "CHANGED",
    });
    expect(
      (JSON.parse(await stockOf(own)) as unknown[][]).slice(0, -1),
    ).toEqual(before.slice(0, -1));
    await own.says(code, [own.s[1]!]);
    expect((await own.codes())[0]!.note!.pallets).toBe(1);
  });

  it("does not throw away what it has not read", async () => {
    const own = await driverWorld();
    const code = await own.make();
    await own.says(code, [own.s[0]!]);
    const [read] = await own.codes();
    await own.says(code, [own.s[1]!]);
    expectRefused(await own.no(read), "DRIVER_NOTE_CHANGED");
    expect((await own.look(code))!.said).toHaveLength(1);
  });
});

describe("With the rule off", () => {
  it("everything answers as if there were no code", async () => {
    const own = await driverWorld();
    const code = await own.make();
    await own.says(code, [own.s[0]!]);
    // Not through the page that switches it off, which deletes the codes.
    await own.world.t.run(async (ctx) => {
      const [row] = await ctx.db.query("stockSettings").collect();
      await ctx.db.patch(row!._id, { trucks: {} });
    });
    expect(await own.look(code)).toBeNull();
    expect(await own.say(code, [], 1)).toEqual(OVER);
    expect(
      await own.read(driverCodes.open, { buildingId: own.buildingId }),
    ).toEqual({ on: false, codes: [] });
    const [row] = await own.world.rows("stockDriverCodes");
    const view = { id: row!._id, rev: row!.rev };
    expectRefused(await own.yes({}, undefined, view), "DRIVER_NOTE_OVER");
    expectRefused(await own.no(view), "DRIVER_NOTE_OVER");
  });

  it("is off for whoever chose nothing", async () => {
    const own = await driverWorld();
    await own.world.t.run(async (ctx) => {
      const [row] = await ctx.db.query("stockSettings").collect();
      await ctx.db.delete(row!._id);
    });
    expect(await own.read<Values>(dayChecks.settings)).toMatchObject({
      driver: false,
    });
  });
});
