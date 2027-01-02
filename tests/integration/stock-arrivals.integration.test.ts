/**
 * What arrived at the customer, and goods that come back: the pieces of the
 * jobs, the number on the pallet, and the days in the reports.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as arrivals from "../../convex/stock/arrivals";
import * as dayChecks from "../../convex/stock/dayChecks";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as jobs from "../../convex/stock/jobs";
import * as loads from "../../convex/stock/loads";
import * as shipments from "../../convex/stock/shipments";
import { arrivalWorld } from "@tests/fixtures/arrival-world";
import { expectDenied, expectRefused } from "@tests/fixtures/domain-results";
import { written } from "@tests/fixtures/shared-world";
import {
  call,
  DAY,
  expectAllowed,
  expectWritten,
} from "@tests/fixtures/stock-world";
import type { Values } from "@tests/fixtures/truck-world";

const HOUR = 60 * 60 * 1_000;
/** In the morning in Thailand, so that hours later are the same day. */
const START = Date.parse("2026-12-01T01:00:00Z");
const [DAY_1, DAY_2, DAY_3] = [
  "2026-12-01",
  "2026-12-02",
  "2026-12-03",
] as const;

afterEach(() => void vi.useRealTimers());

const at = (time: number) => vi.setSystemTime(START + time);
const clock = () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at(0);
};
type World = Awaited<ReturnType<typeof arrivalWorld>>;
type PalletId = Id<"finishedGoodsPallets">;

const pallet = ({ world }: World, id: PalletId) => world.get(id);

describe("What arrived", () => {
  it("is one tap for each customer when all of it did", async () => {
    clock();
    const w = await arrivalWorld();
    const { s, h, siam, hana } = w;
    const truck = await w.sent([s[0]!, s[1]!, h[0]!]);
    expect(await w.waiting()).toMatchObject([
      { customer: { name: "Hana" }, pallets: 1 },
      { customer: { name: "Siam" }, pallets: 2 },
    ]);
    const before = [await w.job(), await w.job(hana)];

    at(HOUR);
    await w.arrived(await w.sendingOf(truck));
    expect(await w.waiting()).toMatchObject([
      { pallets: 1, customer: { name: "Hana" } },
    ]);
    await w.arrived(await w.sendingOf(truck, hana));
    expect(await w.waiting()).toEqual([]);
    // It keeps who said it and when, and changes nothing else.
    expect(await w.sendingOf(truck)).toMatchObject({
      arrival: { at: START + HOUR, byUserId: w.world.userA },
      pallets: [
        { pieces: 400, returned: 0 },
        { pieces: 400, returned: 0 },
      ],
    });
    expect([await w.job(siam), await w.job(hana)]).toEqual(before);
    expect(await w.page(truck)).toMatchObject({
      sendings: [
        { can: false, said: { pieces: 800, missing: 0, back: 0 } },
        { can: false, said: { pieces: 400, missing: 0, back: 0 } },
      ],
    });
    await w.addsUp();
  });

  it("is fewer pieces than left, and the job is open and due again", async () => {
    const w = await arrivalWorld();
    const { s, siam } = w;
    const truck = await w.sent(s);
    expect(await w.job()).toMatchObject({ left: 1_000, status: "CLOSED" });
    const dispatch = await w.sendingOf(truck);
    await w.arrived(dispatch, [{ palletId: s[0]!, arrived: 390 }]);
    expect(await w.job()).toMatchObject({
      ...{ left: 990, here: 0, missing: 10, status: "OPEN" },
    });
    expect(await w.sendingOf(truck)).toMatchObject({
      pallets: [
        { short: { pieces: 10, jobs: [{ jobId: siam, pieces: 10 }] } },
        {},
        {},
      ],
    });
    // The office sees it, and on the pallet's own page it stands too.
    expect(
      await w
        .read(jobs.list, {
          ...{ status: "OPEN", today: undefined },
          ...{ cursor: null, pageSize: 20 },
        })
        .then(JSON.stringify),
    ).toContain('"missing":10');
    expect(
      await w.read<Values>(handling.pallet, {
        ...{ palletId: s[0], today: undefined },
      }),
    ).toMatchObject({ sent: { arrival: { pieces: 390, missing: 10 } } });
    // Ten more are made, or the office says that it is done.
    const ten = await w.pack(siam, 10);
    expect(await w.job()).toMatchObject({ here: 10 });
    const second = await w.sent([ten]);
    expect(await w.job()).toMatchObject({ left: 1_000, status: "CLOSED" });
    await w.addsUp();
    expectWritten(await w.back(second));
    await w.addsUp();
  });

  it("lets the office end a job that stays short", async () => {
    const w = await arrivalWorld();
    const truck = await w.sent(w.s);
    await w.arrived(await w.sendingOf(truck), [
      { palletId: w.s[2]!, arrived: 150 },
    ]);
    const { rev } = await w.read<{ rev: number }>(jobs.get, {
      ...{ jobId: w.siam, today: undefined },
    });
    await w.done(jobs.finish, { jobId: w.siam, rev });
    expect(await w.job()).toMatchObject({ left: 950, status: "CLOSED" });
    await w.addsUp();
  });

  it("is said once, also when two people do it", async () => {
    const w = await arrivalWorld();
    const { s } = w;
    const truck = await w.sent([s[0]!]);
    const dispatch = await w.sendingOf(truck);
    await w.arrived(dispatch, [{ palletId: s[0]!, arrived: 390 }]);
    const said = await w.sendingOf(truck);
    expectRefused(await w.saying(dispatch), "ARRIVED_ALREADY");
    expect(await w.sendingOf(truck)).toEqual(said);
    // Two undos do no more than one.
    expectWritten(await w.unsaying(dispatch));
    const open = await w.sendingOf(truck);
    expect(open).not.toHaveProperty("arrival");
    expectAllowed(await w.unsaying(dispatch));
    expect(await w.sendingOf(truck)).toEqual(open);
    expect(await w.job()).toMatchObject({ left: 400 });
    expect(await w.waiting()).toHaveLength(1);
    await w.arrived(dispatch);
  });

  it("refuses what cannot be", async () => {
    const w = await arrivalWorld();
    const { s, h } = w;
    const truck = await w.sent([s[0]!, h[0]!]);
    const dispatch = await w.sendingOf(truck);
    const [palletId, other] = [s[0]!, h[0]!];
    for (const [notAll, code] of [
      [[{ palletId: other, arrived: 1 }], "PALLET_NOT_IN_SHIPMENT"],
      [[{ palletId, arrived: 401 }], "PIECES_INVALID"],
      [[{ palletId, arrived: -1 }], "PIECES_INVALID"],
      [[{ palletId, arrived: 1.5 }], "PIECES_INVALID"],
      [
        [
          { palletId, arrived: 1 },
          { palletId, arrived: 2 },
        ],
        "PIECES_INVALID",
      ],
      [[{ palletId, arrived: 0, back: "NICE" }], "REASON_NEEDED"],
    ] as const)
      expectRefused(await w.saying(dispatch, notAll), code);
    expectWritten(await w.returning(dispatch, [{ palletId, pieces: 100 }]));
    // What came back since had arrived there first.
    const now = await w.sendingOf(truck);
    expectRefused(
      await w.saying(now, [{ palletId, arrived: 50 }]),
      "MORE_CAME_BACK",
    );
    await w.arrived(now, [{ palletId, arrived: 390 }]);
  });
});

describe("A pallet that the customer sends back", () => {
  it("keeps its number, is of its job again and waits on hold", async () => {
    clock();
    const w = await arrivalWorld();
    const { s, buildingId } = w;
    const [p, q] = [s[0]!, s[1]!];
    await w.store([p]);
    const { code } = (await pallet(w, p))!;
    const sticker = await w.sticker(p);
    const truck = await w.sent([p, q]);
    at(HOUR);
    const count = (await w.world.rows("finishedGoodsPallets")).length;
    await w.arrived(await w.sendingOf(truck), [
      { palletId: p, arrived: 0, back: "DAMAGED" },
    ]);
    // No new number was made.
    expect(await w.world.rows("finishedGoodsPallets")).toHaveLength(count);
    const back = (await pallet(w, p))!;
    expect(back).toMatchObject({
      ...{ code, quantity: 400, status: "AWAITING_PLACEMENT" },
      ...{ waitingBuildingId: buildingId, cameBackAt: START + HOUR },
    });
    expect(await w.parts(p)).toEqual(["FO-1 #1 400"]);
    expect(back.holdReason).toBeDefined();
    expect(back).not.toHaveProperty("retiredAt");
    expect(back).not.toHaveProperty("placementId");
    expect(await w.job()).toMatchObject({
      ...{ here: 600, left: 400, status: "OPEN" },
    });
    // The same sticker is right for it.
    expect(await w.sticker(p)).toMatchObject({
      code: sticker.code,
      job: { number: "FO-1", no: 1 },
    });
    await w.addsUp();
    // Nobody can load it before somebody released it.
    const next = await w.put([s[2]!]);
    expectRefused(await w.putting([p], { shipmentId: next }), "PALLET_ON_HOLD");
    expectWritten(await w.release([p]));
    expectWritten(await w.putting([p], { shipmentId: next }));
    await w.goes(next);
    expect(await w.job()).toMatchObject({ left: 1_000, status: "CLOSED" });
    await w.addsUp();
  });

  it("is out on the day it left and in on the day it came back", async () => {
    clock();
    const w = await arrivalWorld();
    const p = w.s[0]!;
    const first = await w.charts();
    const truck = await w.sent([p]);
    const gone = { in: first[DAY_1]!.in, out: 1 };
    expect((await w.charts())[DAY_1]).toEqual(gone);
    at(DAY);
    const answer = await w.arrived(await w.sendingOf(truck), [
      { palletId: p, arrived: 0, back: "REFUSED" },
    ]);
    const days = await w.charts();
    expect(days[DAY_1]).toEqual(gone);
    expect(days[DAY_2]).toEqual({ in: 1, out: 0 });
    expect(await w.flow()).toMatchObject({
      [DAY_1]: { SHIPPED: -400 },
      [DAY_2]: { CUSTOMER_RETURN: 400 },
    });
    // It leaves again on the third day.
    at(2 * DAY);
    expectWritten(await w.release([p]));
    const again = await w.sent([p]);
    expect((await w.charts())[DAY_3]).toEqual({ in: 0, out: 1 });
    expect((await w.charts())[DAY_1]).toEqual(gone);
    // An Undo is not a return: that day is as if nothing had happened.
    expectWritten(await w.back(again));
    expect((await w.charts())[DAY_3] ?? { in: 0, out: 0 }).toEqual({
      ...{ in: 0, out: 0 },
    });
    expectWritten(await w.hold([p]));
    expectRefused(await w.undo(answer), "CHANGED_SINCE");
  });

  it("is out again when somebody takes the arrival back", async () => {
    clock();
    const w = await arrivalWorld();
    const p = w.s[0]!;
    const truck = await w.sent([p, w.s[1]!]);
    const before = {
      pallet: await pallet(w, p),
      sending: await w.sendingOf(truck),
      job: await w.job(),
      charts: await w.charts(),
      flow: await w.flow(),
    };
    at(HOUR);
    await w.arrived(await w.sendingOf(truck), [
      { palletId: p, arrived: 0, back: "DAMAGED" },
      { palletId: w.s[1]!, arrived: 390 },
    ]);
    expectWritten(await w.unsaying(await w.sendingOf(truck)));
    const { updatedAt: _, ...now } = (await pallet(w, p))!;
    const { updatedAt: __, ...was } = before.pallet!;
    expect(now).toEqual(was);
    expect(await w.job()).toEqual(before.job);
    expect((await w.charts())[DAY_1]).toEqual(before.charts[DAY_1]);
    expect((await w.flow())[DAY_1]).toMatchObject({
      ...{ SHIPPED: before.flow[DAY_1]!.SHIPPED, CUSTOMER_RETURN: 0 },
    });
    expect(await w.sendingOf(truck)).toMatchObject({
      awaits: "must",
      pallets: before.sending.pallets,
    });
    await w.addsUp();
  });

  it("can only be out again while nobody did anything with it", async () => {
    const w = await arrivalWorld();
    const p = w.s[0]!;
    const truck = await w.sent([p]);
    await w.arrived(await w.sendingOf(truck), [
      { palletId: p, arrived: 0, back: "DAMAGED" },
    ]);
    expectWritten(await w.release([p]));
    expectRefused(
      await w.unsaying(await w.sendingOf(truck)),
      "ARRIVAL_CHANGED_SINCE",
    );
    expect(await pallet(w, p)).not.toHaveProperty("retiredAt");
  });

  it("leaves again and comes back again, each time on its own truck", async () => {
    clock();
    const w = await arrivalWorld();
    const { s, siam } = w;
    const p = s[0]!;
    const trucks = [];
    for (const turn of [1, 2, 3]) {
      at(turn * HOUR);
      const truck = await w.sent([p]);
      trucks.push(truck);
      expect(await w.job()).toMatchObject({ left: 400, here: 600 });
      expect((await w.world.get(siam))!.lastLeftAt).toBe(START + turn * HOUR);
      at(turn * HOUR + 60_000);
      await w.arrived(await w.sendingOf(truck), [
        { palletId: p, arrived: 0, back: "DAMAGED" },
      ]);
      expect(await w.job()).toMatchObject({ left: 0, here: 1_000 });
      expect((await w.world.get(siam))!.lastLeftAt).toBeUndefined();
      await w.addsUp();
      at(turn * HOUR + 120_000);
      expectWritten(await w.release([p]));
    }
    // Its page speaks of the last one only.
    expect(
      await w.read<Values>(handling.pallet, {
        ...{ palletId: p, today: undefined },
      }),
    ).toMatchObject({ sent: { truckId: trucks[2] } });
    at(4 * HOUR);
    const last = await w.sent([p]);
    expect(await w.job()).toMatchObject({ left: 400 });
    // The earlier trucks still say what happened to them.
    expect((await w.sendingOf(trucks[0]!)).pallets).toMatchObject([
      { returned: 400, short: { back: { palletId: p } } },
    ]);
    expectWritten(await w.back(last));
    expect(await w.job()).toMatchObject({ left: 0, here: 1_000 });
    await w.addsUp();
  });

  it("comes back whole beside a part of another pallet of the truck", async () => {
    const w = await arrivalWorld();
    const { s } = w;
    const [whole, some] = [s[0]!, s[1]!];
    const truck = await w.sent([whole, some]);
    const before = await w.world.rows("finishedGoodsPallets");
    await w.arrived(await w.sendingOf(truck), [
      { palletId: whole, arrived: 0, back: "DAMAGED" },
      { palletId: some, arrived: 250, back: "TOO_MANY" },
    ]);
    const rows = await w.world.rows("finishedGoodsPallets");
    expect(rows).toHaveLength(before.length + 1);
    const made = rows.at(-1)!;
    expect(made.quantity).toBe(150);
    expect(await w.parts(made._id)).toEqual(["FO-1 #4 150"]);
    expect(made.holdReason).toBeDefined();
    expect(await pallet(w, some)).toMatchObject({ retirementKind: "SHIPPED" });
    expect(await pallet(w, whole)).not.toHaveProperty("retiredAt");
    expect((await w.sendingOf(truck)).pallets).toMatchObject([
      { returned: 400, short: { pieces: 400, back: { palletId: whole } } },
      { returned: 150, short: { pieces: 150, back: { palletId: made._id } } },
    ]);
    expect(await w.job()).toMatchObject({ left: 250, here: 750 });
    await w.addsUp();
    expectWritten(await w.unsaying(await w.sendingOf(truck)));
    expect(await w.job()).toMatchObject({ left: 800, here: 200 });
    await w.addsUp();
  });

  it("gets a new number for a part that had left on its own", async () => {
    const w = await arrivalWorld();
    const p = w.s[0]!;
    const truck = await w.sent([p], { pieces: 150 });
    const before = (await w.world.rows("finishedGoodsPallets")).length;
    await w.arrived(await w.sendingOf(truck), [
      { palletId: p, arrived: 0, back: "DAMAGED" },
    ]);
    // The pallet itself never left, so its number is taken.
    const rows = await w.world.rows("finishedGoodsPallets");
    expect(rows).toHaveLength(before + 1);
    expect(rows.at(-1)).toMatchObject({ quantity: 150 });
    expect(await pallet(w, p)).toMatchObject({ quantity: 250 });
    expect(await w.job()).toMatchObject({ left: 0, here: 1_000 });
    await w.addsUp();
  });
});

describe("A pallet that several jobs share", () => {
  it("asks of which job something is missing, only when it matters", async () => {
    const w = await arrivalWorld();
    const { small, large } = w;
    const { pallet: p } = await w.share();
    const truck = await w.sent([p]);
    const dispatch = await w.sendingOf(truck);
    expectRefused(
      await w.saying(dispatch, [{ palletId: p, arrived: 390 }]),
      "SAY_WHICH_JOB",
    );
    await w.arrived(dispatch, [
      {
        ...{ palletId: p, arrived: 390 },
        jobs: [
          { jobId: small, pieces: 300 },
          { jobId: large, pieces: 90 },
        ],
      },
    ]);
    expect(await w.job(small)).toMatchObject({ left: 300, status: "CLOSED" });
    expect(await w.job(large)).toMatchObject({ left: 90, missing: 10 });
    await w.addsUp();
    expectWritten(await w.unsaying(await w.sendingOf(truck)));
    expect(await w.job(large)).toMatchObject({ left: 100 });
    // Nothing arrived: it is all of both, so nobody has to say it.
    await w.arrived(dispatch, [{ palletId: p, arrived: 0, back: "DAMAGED" }]);
    expect(await w.job(small)).toMatchObject({ left: 0, here: 300 });
    expect(await w.job(large)).toMatchObject({ left: 0, here: 100 });
    expect(await w.parts(p)).toEqual(["FO-11 #1 300", "FO-12 #1 100"]);
    await w.addsUp();
  });
});

describe("Goods that come back weeks later", () => {
  it("keep the number, and are of no job any more", async () => {
    clock();
    const w = await arrivalWorld("off");
    const { s, siam } = w;
    const p = s[0]!;
    const truck = await w.sent(s);
    const closed = await w.job();
    expect(closed).toMatchObject({ left: 1_000, status: "CLOSED" });
    at(20 * DAY);
    const answer = written(
      await w.returning(await w.sendingOf(truck), [
        { palletId: p, pieces: 400 },
      ]),
    );
    expect(answer.palletIds).toEqual([p]);
    const back = (await pallet(w, p))!;
    expect(back).toMatchObject({ quantity: 400, noJob: true });
    expect(back.holdReason).toBeDefined();
    expect(back).not.toHaveProperty("jobs");
    // The job is as it was: it was delivered.
    expect(await w.job()).toEqual(closed);
    expect(
      await w.read<Values>(handling.pallet, {
        ...{ palletId: p, today: undefined },
      }),
    ).toMatchObject({
      madeFor: [{ id: siam, number: "FO-1", no: 1 }],
      sent: { cameBackAt: START + 20 * DAY },
    });
    expect((await w.charts())["2026-12-21"]).toEqual({ in: 1, out: 0 });
    // It goes to somebody else, and the job hears nothing of it.
    expectWritten(await w.release([p]));
    at(21 * DAY);
    const again = await w.sent([p]);
    expect(await w.job()).toEqual(closed);
    const [dispatch] = await w.sendingsOf(again);
    expect(dispatch!.pallets).toMatchObject([{ palletId: p, pieces: 400 }]);
    expect((await w.charts())["2026-12-22"]).toEqual({ in: 0, out: 1 });
    // And back once more, and undone.
    at(22 * DAY);
    const second = written(
      await w.returning(dispatch!, [{ palletId: p, pieces: 400 }]),
    );
    expect(await w.job()).toEqual(closed);
    expectWritten(await w.undo(second));
    expect(await pallet(w, p)).toMatchObject({ retirementKind: "SHIPPED" });
    expect(await w.job()).toEqual(closed);
  });

  it("are the pallet itself with all that arrived of it, else a new one", async () => {
    const w = await arrivalWorld();
    const [p, q] = [w.s[0]!, w.s[1]!];
    const truck = await w.sent([p, q]);
    await w.arrived(await w.sendingOf(truck), [{ palletId: p, arrived: 390 }]);
    const missing = await w.job();
    const answer = written(
      await w.returning(await w.sendingOf(truck), [
        { palletId: p, pieces: 390 },
        { palletId: q, pieces: 100 },
      ]),
    );
    const [first, second] = answer.palletIds as PalletId[];
    expect(first).toBe(p);
    expect(second).not.toBe(q);
    expect(await pallet(w, p)).toMatchObject({ quantity: 390, noJob: true });
    expect(await w.job()).toEqual(missing);
    // The arrival stands, so the truck cannot come back by an Undo.
    expectRefused(
      await w.unsaying(await w.sendingOf(truck)),
      "ARRIVAL_CHANGED_SINCE",
    );
    expectWritten(await w.undo(answer));
    expectWritten(await w.unsaying(await w.sendingOf(truck)));
    expect(await w.job()).toMatchObject({ left: 800 });
    await w.addsUp();
  });
});

describe("A truck that somebody takes back", () => {
  it("is refused once an arrival was said, with the way out", async () => {
    clock();
    const w = await arrivalWorld();
    const { s, h, hana } = w;
    const truck = await w.sent([s[0]!, h[0]!]);
    await w.arrived(await w.sendingOf(truck, hana));
    // On the loading page, in the history, and in the answer of the evening.
    expectRefused(await w.back(truck), "ARRIVAL_SAID");
    const left = (await w.world.rows("stockHistory")).find(
      ({ kind }) => kind === "SHIPPED",
    )!;
    expectRefused(
      await w.ask(history.undo, { historyId: left._id }),
      "ARRIVAL_SAID",
    );
    expect(await pallet(w, s[0]!)).toMatchObject({ retirementKind: "SHIPPED" });
    // The arrival first, then the truck.
    expectWritten(await w.unsaying(await w.sendingOf(truck, hana)));
    expectWritten(await w.back(truck));
    expect(await w.waiting()).toEqual([]);
    expect(await pallet(w, s[0]!)).not.toHaveProperty("retiredAt");
    await w.addsUp();
  });

  it("is refused for a truck that was said in the evening as well", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // Six in the evening in Thailand.
    vi.setSystemTime(Date.parse("2026-12-01T11:00:00Z"));
    const w = await arrivalWorld();
    const { s, buildingId } = w;
    await w.done(dayChecks.answer, {
      ...{ buildingId, day: DAY_1, truckIds: [], palletIds: [s[0]] },
    });
    const [dispatch] = await w.world.rows("stockDispatches");
    await w.arrived(dispatch!);
    expectRefused(
      await w.ask(dayChecks.reopen, { buildingId, day: DAY_1 }),
      "ARRIVAL_SAID",
    );
  });
});

describe("Whether it is asked", () => {
  it("is not asked, and nothing is different, while the step is off", async () => {
    clock();
    const w = await arrivalWorld("off");
    const { s, h } = w;
    const truck = await w.sent([s[0]!, h[0]!]);
    const dispatch = await w.sendingOf(truck);
    // Not even a field on what left.
    for (const row of await w.world.rows("stockDispatches")) {
      expect(row).not.toHaveProperty("awaits");
      expect(row).not.toHaveProperty("arrival");
    }
    expect(await w.waiting()).toEqual([]);
    expectRefused(await w.saying(dispatch), "ARRIVAL_NOT_ASKED");
    expect(await w.read(loads.left, { shipmentId: truck })).toMatchObject({
      sendings: [
        { arrival: { said: null, can: false } },
        { arrival: { said: null, can: false } },
      ],
    });
    expect(await w.page(truck)).toMatchObject({
      sendings: [{ can: false }, { can: false }],
    });
    // The truck comes back as it always did.
    expectWritten(await w.back(truck));
  });

  it("asks one customer only, on a truck with others", async () => {
    clock();
    const w = await arrivalWorld("off");
    const { s, h, siam, hana } = w;
    expectWritten(await w.only(hana, { arrive: true }));
    const truck = await w.sent([s[0]!, h[0]!]);
    expect(await w.waiting()).toMatchObject([{ customer: { name: "Hana" } }]);
    expectRefused(
      await w.saying(await w.sendingOf(truck, siam)),
      "ARRIVAL_NOT_ASKED",
    );
    // Many days later it is still asked.
    at(30 * DAY);
    expect(await w.waiting()).toHaveLength(1);
    await w.arrived(await w.sendingOf(truck, hana));
    expect(await w.waiting()).toEqual([]);
    // Switched off again, nobody is asked for the next one.
    expectWritten(await w.only(hana, { arrive: false }));
    await w.sent([h[1]!]);
    expect(await w.waiting()).toEqual([]);
  });

  it("offers it for some days when it can be skipped, and always when it is a must", async () => {
    clock();
    const w = await arrivalWorld("skip");
    const first = await w.sent([w.s[0]!]);
    expect(await w.waiting()).toMatchObject([
      { id: (await w.sendingOf(first))._id },
    ]);
    at(3 * DAY);
    expect(await w.waiting()).toEqual([]);
    // It can still be said from its own page.
    expect(await w.page(first)).toMatchObject({ sendings: [{ can: true }] });
    await w.rule({ arrive: "must" });
    // What left before was only offered, so nobody has to go through it now.
    expect(await w.waiting()).toEqual([]);
    const second = await w.sent([w.s[1]!]);
    at(9 * DAY);
    expect(await w.waiting()).toMatchObject([
      { id: (await w.sendingOf(second))._id },
    ]);
    await w.rule({ arrive: "off" });
    expect(await w.waiting()).toEqual([]);
  });

  it("does not list a truck from before this step, and lets it be said", async () => {
    clock();
    const w = await arrivalWorld("off");
    const truck = await w.sent([w.s[0]!, w.s[1]!]);
    // As it was written then: without the jobs of the pieces either.
    await w.world.t.run(async (ctx) => {
      const [row] = await ctx.db.query("stockDispatches").collect();
      await ctx.db.patch(row!._id, {
        pallets: row!.pallets.map(({ jobs: _, ...rest }) => rest),
      });
    });
    await w.rule({ arrive: "must" });
    expect(await w.waiting()).toEqual([]);
    await w.arrived(await w.sendingOf(truck), [
      { palletId: w.s[0]!, arrived: 390 },
      { palletId: w.s[1]!, arrived: 0, back: "DAMAGED" },
    ]);
    expect(await w.job()).toMatchObject({ left: 390, here: 600, missing: 10 });
    await w.addsUp();
    expectWritten(await w.unsaying(await w.sendingOf(truck)));
    expect(await w.job()).toMatchObject({ left: 800, here: 200 });
    await w.addsUp();
  });

  it("is not asked for goods that go to an own building", async () => {
    const w = await arrivalWorld();
    const palletId = await w.world.pallet({ at: ["A02", 0, 0] });
    const plan = await w.done(shipments.save, {
      ...{ buildingId: w.buildingId, leavesOn: w.day(), lines: [] },
      to: {
        ...{ kind: "BUILDING", name: "" },
        buildingId: w.world.otherBuildingId,
      },
      byHand: [palletId],
    });
    const { dispatchId } = await w.done(shipments.send, {
      ...{ shipmentId: plan.documentId, palletIds: [], rest: "KEEP" },
    });
    expect(await w.waiting()).toEqual([]);
    expectRefused(
      await w.ask(arrivals.confirm, { dispatchId, notAll: [] }),
      "DISPATCH_NOT_FOUND",
    );
  });
});

describe("Who may say it", () => {
  it("is nobody without the right, and nobody of another warehouse", async () => {
    const w = await arrivalWorld();
    const { world, s } = w;
    const truck = await w.sent([s[0]!]);
    const { _id: dispatchId } = await w.sendingOf(truck);
    // The same person also works in another warehouse.
    await world.t.run(async (ctx) => {
      for (const { _id } of await ctx.db.query("memberships").collect())
        await ctx.db.patch(_id, { scopeMode: "ORG_WIDE" });
    });
    const elsewhere = { warehouseId: world.warehouses.bravoA, dispatchId };
    let request = 0;
    for (const [fn, more] of [
      [arrivals.confirm, { notAll: [] }],
      [arrivals.takeBack, {}],
    ] as const)
      expectRefused(
        await call(world, fn, {
          ...{ ...elsewhere, ...more, requestId: `elsewhere-${++request}` },
        }),
        "DISPATCH_NOT_FOUND",
      );
    expect(
      expectAllowed(
        await call(world, arrivals.truck, {
          ...{ warehouseId: world.warehouses.bravoA, shipmentId: truck },
        }),
      ),
    ).toBeNull();
    await world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("rolePermissions").collect())
        if (row.permissionCode === "stock.goods.handle")
          await ctx.db.delete(row._id);
    });
    expectDenied(await w.saying(await w.sendingOf(truck)));
    expectDenied(await w.unsaying(await w.sendingOf(truck)));
    // Looking is allowed.
    expect(await w.page(truck)).toMatchObject({ sendings: [{ can: true }] });
  });
});
