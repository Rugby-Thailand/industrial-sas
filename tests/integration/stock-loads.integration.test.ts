/** A truck that is filled without a plan: on, off, away, and back again. */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import { CANCELLED_BLOCK } from "../../convex/model/stock/reasons";
import * as counts from "../../convex/stock/counts";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as loads from "../../convex/stock/loads";
import * as lots from "../../convex/stock/lots";
import * as moves from "../../convex/stock/moves";
import * as packing from "../../convex/stock/packing";
import * as settings from "../../convex/stock/settings";
import * as shipments from "../../convex/stock/shipments";
import { expectDenied, expectRefused } from "../fixtures/domain-results";
import { insertPackJob, usualPallet } from "../fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  DAY,
  expectAllowed,
  expectWritten,
  type PlaceCode,
} from "../fixtures/stock-world";

type PalletId = Id<"finishedGoodsPallets">;
type LoadId = Id<"stockShipments">;
type Values = Record<string, unknown>;
interface Row {
  readonly customer: { readonly name: string } | null;
  readonly day: string | null;
  readonly late: boolean;
  readonly pallets: readonly {
    readonly id: PalletId;
    readonly state: string;
    readonly pieces: number;
    readonly scanned: boolean;
    readonly place: string;
  }[];
}

afterEach(() => void vi.useRealTimers());
const day = (days = 0) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(
    Date.now() + days * DAY,
  );

let requests = 0;
/** Two customers with a job each: three pallets for Siam, two for Hana. */
async function truckWorld() {
  const world = await createStockWorld();
  const { warehouseId, buildingId, places, products } = world;
  await usualPallet(world, products.film);
  const ask = (fn: unknown, args: object, requestId = `load-${++requests}`) =>
    call(world, fn, { warehouseId, requestId, ...args });
  const done = async (fn: unknown, args: object, requestId?: string) => {
    const answer = await ask(fn, args, requestId);
    expectWritten(answer);
    return expectAllowed(answer) as Values;
  };
  const read = async <T>(fn: unknown, args: object = {}) =>
    expectAllowed(
      await call(world, fn, { warehouseId, today: day(), ...args }),
    ) as unknown as T;
  const newJob = async (
    number: string,
    name: string,
    fields: Parameters<typeof insertPackJob>[2] = {},
  ) => {
    const jobId = await insertPackJob(world, number, {
      productId: products.film,
      ordered: 1_000,
      perPallet: 400,
      deliveryOn: day(),
      ...fields,
    });
    const { customerId } = (await world.get(jobId))!;
    await world.t.run((ctx) => ctx.db.patch(customerId, { name }));
    return jobId;
  };
  const siam = await newJob("FO-1", "Siam");
  const hana = await newJob("FO-2", "Hana");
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
  const store = (palletIds: readonly PalletId[], place: PlaceCode = "A01") =>
    done(handling.putAway, {
      buildingId,
      locationId: places[place].id,
      palletIds,
      how: "PLACE",
    });
  const putting = (palletIds: readonly PalletId[], more: object = {}) =>
    ask(loads.put, { buildingId, palletIds, ...more });
  /** Puts them on, on a new truck unless one is given. */
  const put = async (palletIds: readonly PalletId[], more: object = {}) =>
    expectWritten(await putting(palletIds, more)) as LoadId;
  const leave = (shipmentId: string, requestId?: string) =>
    ask(loads.leave, { shipmentId }, requestId);
  const goes = async (shipmentId: string) =>
    expectWritten(await leave(shipmentId));
  const back = (shipmentId: string) => ask(loads.takeBack, { shipmentId });
  const hold = (palletIds: readonly PalletId[], more: object = {}) =>
    ask(handling.hold, {
      ...{ buildingId, palletIds, on: true, reason: "DAMAGED" },
      ...more,
    });
  const screen = (shipmentId?: string, args: object = {}) =>
    read<{
      readonly load: { readonly status: string } | null;
      readonly rows: readonly Row[];
      readonly stopped: readonly { readonly id: PalletId; reason: string }[];
    }>(loads.screen, {
      buildingId,
      ...(shipmentId ? { shipmentId } : {}),
      ...args,
    });
  const sendings = async () =>
    (await world.rows("stockDispatches"))
      .filter(({ undoneAt }) => undoneAt === undefined)
      .map(({ number, to, pallets }) => ({
        number,
        to: to?.name,
        pallets: pallets.map(({ palletId }) => palletId),
      }));
  const sums = async (jobId: Id<"stockPackJobs">) => {
    const { here, left, status } = (await world.get(jobId))!;
    return { here, left, status };
  };
  return {
    ...{ world, warehouseId, buildingId, places, products, s, h, siam, hana },
    ...{ ask, done, read, newJob, pack, store, putting, put, leave, goes },
    ...{ back, hold, screen, sendings, sums },
  };
}
const codeOf = (work: Promise<unknown>) =>
  work.then(
    (answer) =>
      (expectAllowed(answer as never) as { error?: { code: string } }).error
        ?.code ?? "WRITTEN",
    (error: { data: { code: string } }) => error.data.code,
  );

describe("Filling a truck", () => {
  it("opens with the first pallet and leaves with a sending for each customer", async () => {
    const { world, s, h, siam, hana, store, put, goes, sendings, sums } =
      await truckWorld();
    // Two wait in the building, one stands on a spot.
    await store([s[2]!]);
    const truck = await put(s);
    expect(await put([h[0]!], { shipmentId: truck })).toBe(truck);
    expect(await world.get(truck)).toMatchObject({
      ...{ status: "LOADING", unplanned: true, lines: [], number: "S-000001" },
    });
    // Nothing is in the book before it leaves.
    const before = (await world.rows("stockHistory")).length;

    await goes(truck);
    expect(await sendings()).toEqual([
      {
        number: "S-000001",
        to: "Siam",
        pallets: expect.arrayContaining(s) as PalletId[],
      },
      { number: "S-000001-2", to: "Hana", pallets: [h[0]] },
    ]);
    expect(await sums(siam)).toEqual({
      here: 0,
      left: 1_000,
      status: "CLOSED",
    });
    expect(await sums(hana)).toEqual({ here: 400, left: 400, status: "OPEN" });
    const book = (await world.rows("stockHistory")).slice(before);
    expect(book).toHaveLength(1);
    expect(book[0]).toMatchObject({
      kind: "SHIPPED",
      party: "Siam, Hana",
      text: {
        key: "flows.truckLeft",
        values: { number: "S-000001", pallets: 4, pieces: 1_400, customers: 2 },
      },
    });
    const gone = await world.get(s[0]!);
    expect(gone).toMatchObject({ retirementKind: "SHIPPED" });
    expect(gone).not.toHaveProperty("waitingBuildingId");
  });

  it("is over once it is empty, and goes on with a new number", async () => {
    const { world, s, put, done, leave } = await truckWorld();
    const truck = await put([s[0]!]);
    const takeOff = { shipmentId: truck, palletIds: [s[0]] };
    await done(loads.takeOff, takeOff);
    expect((await world.get(truck))!.status).toBe("CANCELLED");
    expect((await world.get(s[0]!))!.shipmentId).toBeUndefined();
    // A second tap changes nothing.
    await done(loads.takeOff, takeOff);
    expectRefused(await leave(truck), "NOTHING_ON_TRUCK");
    const next = await put([s[0]!], { shipmentId: truck });
    expect(next).not.toBe(truck);
    expect((await world.get(next))!.number).toBe("S-000002");
  });

  it("keeps a truck of a phone that is gone, for any other phone", async () => {
    const { s, h, put, read, screen, goes, sendings } = await truckWorld();
    const truck = await put(s);
    const open = await read<{ filling: Values[]; left: Values[] }>(loads.open);
    expect(open.filling).toMatchObject([
      { id: truck, pallets: 3, customers: [{ name: "Siam" }] },
    ]);
    expect(open.left).toEqual([]);
    const { rows } = await screen(truck);
    expect(rows[1]!.pallets.map(({ state }) => state)).toEqual(
      s.map(() => "on"),
    );
    await put(h, { shipmentId: truck });
    await goes(truck);
    expect(await sendings()).toHaveLength(2);
    const after = await read<{ filling: Values[]; left: Values[] }>(loads.open);
    expect(after.filling).toEqual([]);
    expect(after.left).toMatchObject([{ id: truck, pallets: 5 }]);
  });

  it("sends once, however often it is asked", async () => {
    const { s, put, leave, sendings, putting } = await truckWorld();
    const truck = await put(s);
    const first = await leave(truck, "the same tap");
    const again = await leave(truck, "the same tap");
    expectWritten(first);
    expect(expectAllowed(again)).toMatchObject({
      ...expectAllowed(first),
      replayed: true,
    });
    expectRefused(await leave(truck), "TRUCK_HAS_LEFT");
    expectRefused(
      await putting([s[0]!], { shipmentId: truck }),
      "TRUCK_HAS_LEFT",
    );
    expect(await sendings()).toHaveLength(1);
  });

  it("puts on the same pallet twice without harm", async () => {
    const { world, s, put, done } = await truckWorld();
    const truck = await put([s[0]!]);
    await put([s[0]!], { shipmentId: truck, scanned: true });
    const booked = (await world.rows("stockShipmentPallets")).filter(
      ({ active }) => active,
    );
    expect(booked).toHaveLength(1);
    expect(booked[0]!.scannedAt).toBeTypeOf("number");
    await done(loads.takeOff, { shipmentId: truck, palletIds: [s[0]] });
    const [row] = await world.rows("stockShipmentPallets");
    expect(row).not.toHaveProperty("scannedAt");
    expect(row).not.toHaveProperty("loadedAt");
  });

  it("takes a part, and the rest stays on its spot under the same number", async () => {
    const { world, s, siam, put, putting, goes, back, sums, store } =
      await truckWorld();
    await store([s[0]!]);
    expectRefused(await putting([s[0]!], { pieces: 500 }), "NOT_ENOUGH_PIECES");
    expectRefused(await putting([s[0]!], { pieces: 0.5 }), "PIECES_INVALID");
    expectRefused(await putting(s, { pieces: 100 }), "PIECES_INVALID");
    const truck = await put([s[0]!], { pieces: 100 });
    // All of it after all, and then a part again.
    await put([s[0]!], { shipmentId: truck, pieces: 400 });
    const [row] = await world.rows("stockShipmentPallets");
    expect(row).not.toHaveProperty("pieces");
    await put([s[0]!], { shipmentId: truck, pieces: 100 });
    await goes(truck);
    expect(await world.get(s[0]!)).toMatchObject({
      quantity: 300,
      status: "STORED",
    });
    expect((await world.get(s[0]!))!.shipmentId).toBeUndefined();
    expect(await sums(siam)).toEqual({ here: 900, left: 100, status: "OPEN" });
    expectWritten(await back(truck));
    expect((await world.get(s[0]!))!.quantity).toBe(400);
    expect(await sums(siam)).toEqual({ here: 1_000, left: 0, status: "OPEN" });
  });

  it("takes pallets without a job, as a sending without a customer", async () => {
    const { world, buildingId, s, put, goes, sendings, screen } =
      await truckWorld();
    const old = await world.pallet({ at: ["A02", 0, 0] });
    const older = await world.pallet();
    await world.t.run((ctx) =>
      ctx.db.patch(older, { waitingBuildingId: undefined }),
    );
    const truck = await put([old]);
    await put([older, s[0]!], { shipmentId: truck });
    // It is here, whatever nobody wrote down about it.
    expect((await world.get(older))!.waitingBuildingId).toBe(buildingId);
    const { rows } = await screen(truck);
    expect(rows.at(-1)).toMatchObject({
      customer: null,
      pallets: [
        { id: old, state: "on", place: "A02" },
        { id: older, state: "on" },
      ],
    });
    await goes(truck);
    expect(await sendings()).toEqual([
      { number: "S-000001", to: undefined, pallets: [old, older] },
      { number: "S-000001-2", to: "Siam", pallets: [s[0]] },
    ]);
  });
});

describe("What does not go", () => {
  it("refuses a pallet with a reason, and leaves it out of several", async () => {
    const { world, s, h, hold, store, put, putting, ask, buildingId, places } =
      await truckWorld();
    const [free, held, expired, below, top] = [
      s[0]!,
      s[1]!,
      s[2]!,
      h[0]!,
      h[1]!,
    ];
    expectWritten(await hold([held], { reason: "WRONG_LABEL" }));
    await world.t.run((ctx) => ctx.db.patch(expired, { expiresOn: day(-1) }));
    await store([below, top], "A02");
    const codes = [];
    for (const one of [held, expired, below])
      codes.push(expectAllowed(await putting([one])));
    expect(codes).toMatchObject([
      { error: { code: "PALLET_ON_HOLD", values: { reason: "WRONG_LABEL" } } },
      { error: { code: "PALLET_EXPIRED" } },
      { error: { code: "PALLET_ON_TOP" } },
    ]);
    // With the one on top of it, it can go.
    const answer = expectAllowed(
      await putting([held, expired, below, free, top]),
    );
    expect(answer).toMatchObject({ written: true, skipped: 2, left: 0 });
    expectRefused(await putting([held, expired]), "PALLET_ON_HOLD");

    const moving = await world.pallet({ at: ["A01", 0, 0] });
    await world.pallet({ at: ["A01", 1, 0] });
    const at = { buildingId, palletIds: [moving] };
    expectWritten(
      await ask(moves.plan, {
        buildingId,
        moves: [{ palletId: moving, locationId: places.SH1.id }],
      }),
    );
    expectWritten(await ask(moves.pickUp, at));
    expectRefused(await putting([moving]), "PALLET_IN_HAND");
    expectWritten(await ask(moves.putBack, at));
    expectWritten(
      await ask(counts.start, {
        buildingId,
        scope: { kind: "PICKED" },
        locationIds: [places.A01.id],
        blind: false,
        still: true,
      }),
    );
    expectRefused(await putting([moving]), "PLACE_BEING_COUNTED");
    const there = await world.pallet({ at: ["B01", 0, 0] });
    expectRefused(await putting([there]), "PALLET_ELSEWHERE");
    // A place that is counted since keeps the truck here as well.
    const truck = (answer as Values).documentId as string;
    expect((await world.get(truck as LoadId))!.status).toBe("LOADING");
    await put([await world.pallet()], { shipmentId: truck });
  });

  it("does not take what is on another truck or in a plan", async () => {
    const { world, s, h, put, putting, screen, ask, buildingId, store } =
      await truckWorld();
    const first = await put([s[0]!, s[1]!]);
    const { error } = expectAllowed(await putting([s[0]!])) as never as {
      error: Values;
    };
    expect(error).toMatchObject({
      code: "PALLET_ON_OTHER_TRUCK",
      values: { since: expect.stringMatching(/^\d\d:\d\d$/) as string },
    });
    // A tap on the customer takes what is free.
    const answer = expectAllowed(await putting(s)) as Values;
    expect(answer).toMatchObject({ written: true, skipped: 2 });
    expect(answer.documentId).not.toBe(first);
    const { rows } = await screen(answer.documentId as string);
    expect(
      rows
        .find(({ customer }) => customer?.name === "Siam")!
        .pallets.map(({ state }) => state),
    ).toEqual(["other", "other", "on"]);

    await store([h[0]!]);
    expectWritten(
      await ask(shipments.save, {
        buildingId,
        to: { kind: "CUSTOMER", name: "Hana" },
        leavesOn: day(1),
        lines: [],
        byHand: [h[0]],
      }),
    );
    expectRefused(await putting([h[0]!]), "PALLET_IS_PLANNED");
    expect(
      (await screen()).rows.flatMap(({ pallets }) =>
        pallets.filter(({ id }) => id === h[0]).map(({ state }) => state),
      ),
    ).toEqual(["planned"]);
    expect((await world.get(h[0]!))!.shipmentId).toBeDefined();
  });

  it("asks once about the same colour and about another day", async () => {
    const { world, s, h, hana, siam, newJob, pack, put, putting } =
      await truckWorld();
    const paint = async (jobId: Id<"stockPackJobs">, signColour: number) => {
      const { customerId } = (await world.get(jobId))!;
      await world.t.run((ctx) => ctx.db.patch(customerId, { signColour }));
    };
    await paint(siam, 8);
    await paint(hana, 8);
    const truck = await put([s[0]!]);
    const on = { shipmentId: truck };
    expect(expectAllowed(await putting([h[0]!], on))).toMatchObject({
      error: {
        code: "SAME_COLOUR",
        values: { customer: "Hana", other: "Siam" },
      },
    });
    await put([h[0]!], { ...on, anyway: ["SAME_COLOUR"] });
    // Now both are on it, so nobody is asked again.
    await put([h[1]!], on);

    const later = await newJob("FO-3", "Proterial", { deliveryOn: day(2) });
    const [one, two] = [await pack(later, 400), await pack(later, 400)];
    expect(expectAllowed(await putting([one], on))).toMatchObject({
      error: {
        code: "OTHER_DAY",
        values: { customer: "Proterial", day: day(2) },
      },
    });
    await put([one], { ...on, anyway: ["OTHER_DAY"] });
    await put([two], on);
    // On an empty truck it is asked for a scan, not for a tap on that day.
    const third = await pack(later, 200);
    expectRefused(await putting([third], { scanned: true }), "OTHER_DAY");
    await put([third]);
  });

  it("holds the truck for a pallet that was put on hold on it", async () => {
    const { world, s, h, put, hold, leave, screen, done, goes, sendings } =
      await truckWorld();
    const truck = await put([s[0]!, h[0]!]);
    expectWritten(await hold([h[0]!]));
    expect((await world.get(h[0]!))!.shipmentId).toBeUndefined();
    expect((await screen(truck)).stopped).toEqual([
      expect.objectContaining({ id: h[0], reason: "DAMAGED" }),
    ]);
    expectRefused(await leave(truck), "PALLET_ON_HOLD");
    // Somebody takes it off for real.
    await done(loads.takeOff, { shipmentId: truck, palletIds: [h[0]] });
    expect((await screen(truck)).stopped).toEqual([]);
    await goes(truck);
    expect(await sendings()).toEqual([
      { number: "S-000001", to: "Siam", pallets: [s[0]] },
    ]);
  });

  it("stays open for the last pallet when that one is put on hold", async () => {
    const { world, s, put, hold, done, read } = await truckWorld();
    const truck = await put([s[0]!]);
    expectWritten(await hold([s[0]!]));
    expect((await world.get(truck))!.status).toBe("LOADING");
    expect(
      (await read<{ filling: Values[] }>(loads.open)).filling,
    ).toMatchObject([{ pallets: 0, stopped: 1 }]);
    await done(loads.takeOff, { shipmentId: truck, palletIds: [s[0]] });
    expect((await world.get(truck))!.status).toBe("CANCELLED");
  });

  it("has a pallet on it again once a lead releases it", async () => {
    const { world, s, h, put, hold, goes, sendings, screen, done, store } =
      await truckWorld();
    const truck = await put([s[0]!, h[0]!], { pieces: undefined });
    await put([s[1]!], { shipmentId: truck, pieces: 150 });
    const release = (palletIds: PalletId[]) =>
      hold(palletIds, { on: false, reason: "Asked the office" });
    expectWritten(await hold([s[0]!, s[1]!], { reason: CANCELLED_BLOCK }));
    expectWritten(await release([s[0]!, s[1]!]));
    // Nobody took them off, so they are on it, also the part of one.
    expect((await screen(truck)).stopped).toEqual([]);
    expect((await world.get(s[0]!))!.shipmentId).toBe(truck);

    // This one was taken off, and that one was put away: they stay here.
    expectWritten(await hold([h[0]!]));
    await done(loads.takeOff, { shipmentId: truck, palletIds: [h[0]] });
    expectWritten(await release([h[0]!]));
    expect(await world.get(h[0]!)).not.toHaveProperty("shipmentId");
    expectWritten(await hold([s[0]!]));
    await new Promise((resolve) => setTimeout(resolve, 3));
    await store([s[0]!]);
    expectWritten(await release([s[0]!]));
    expect(await world.get(s[0]!)).not.toHaveProperty("shipmentId");
    await goes(truck);
    expect(await sendings()).toMatchObject([{ pallets: [s[1]] }]);
    expect(await world.get(s[1]!)).toMatchObject({ quantity: 250 });
  });

  it("is over when its last pallet is taken out of the stock on hold", async () => {
    const { world, ask, s, put, hold, buildingId } = await truckWorld();
    const truck = await put([s[0]!]);
    expectWritten(await hold([s[0]!]));
    expect((await world.get(truck))!.status).toBe("LOADING");
    expectWritten(
      await ask(handling.takeOut, {
        ...{ buildingId, palletIds: [s[0]], reason: "DAMAGED" },
      }),
    );
    expect((await world.get(truck))!.status).toBe("CANCELLED");
  });

  it("has a stopped pallet on it again when what took it off is undone", async () => {
    const { world, ask, s, put, hold, buildingId, store, done, screen } =
      await truckWorld();
    const truck = await put([s[0]!], { scanned: true });
    const [row] = await world.rows("stockShipmentPallets");
    expectWritten(await hold([s[0]!]));
    const undone = async (answer: Awaited<ReturnType<typeof ask>>) => {
      expect(answer).toMatchObject({ value: { written: true } });
      expect((await world.get(truck))!.status).toBe("CANCELLED");
      const { historyId } = expectAllowed(answer) as Values;
      await done(history.undo, { historyId });
      expect((await world.get(truck))!.status).toBe("LOADING");
      expect((await screen(truck)).stopped).toMatchObject([{ id: s[0] }]);
      expect(await world.rows("stockShipmentPallets")).toEqual([
        { ...row!, active: false },
      ]);
    };
    await undone(
      await ask(handling.takeOut, {
        ...{ buildingId, palletIds: [s[0]], reason: "DAMAGED" },
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 3));
    await store([s[0]!]);
    await undone(await hold([s[0]!], { on: false }));
    await done(loads.takeOff, { shipmentId: truck, palletIds: [s[0]] });
    expect((await world.get(truck))!.status).toBe("CANCELLED");
  });

  it("brings a pallet back onto the truck when its hold is undone", async () => {
    const { world, ask, s, h, put, hold, goes, sendings, done } =
      await truckWorld();
    const truck = await put([s[0]!]);
    await put([h[0]!], { shipmentId: truck });
    const held = expectAllowed(await hold([s[0]!])) as Values;
    // Others were put on it since: a truck asks for nothing.
    await put([h[1]!], { shipmentId: truck });
    await done(history.undo, { historyId: held.historyId });
    expect((await world.get(s[0]!))!.shipmentId).toBe(truck);
    // Not once it was taken off for real.
    const again = expectAllowed(await hold([s[0]!])) as Values;
    await done(loads.takeOff, { shipmentId: truck, palletIds: [s[0]] });
    expectRefused(
      await ask(history.undo, { historyId: again.historyId }),
      "CHANGED_SINCE",
    );
    await goes(truck);
    expect(await sendings()).toMatchObject([{ pallets: h }]);
  });

  it("takes fifty pallets, also with a stopped one among them", async () => {
    const { world, put, putting, hold, goes } = await truckWorld();
    const all: PalletId[] = [];
    for (let i = 0; i < 53; i++) all.push(await world.pallet());
    const truck = await put(all.slice(0, 48));
    const on = { shipmentId: truck };
    expectWritten(await hold([all[0]!]));
    expect(expectAllowed(await putting(all.slice(48), on))).toMatchObject({
      ...{ written: true, skipped: 0, left: 3 },
    });
    expectRefused(await putting([all[52]!], on), "TRUCK_IS_FULL");
    // What is on it can still be tapped again.
    await put([all[1]!], on);
    expectWritten(await hold([all[0]!], { on: false }));
    await goes(truck);
    const [sent] = await world.rows("stockDispatches");
    expect(sent!.pallets).toHaveLength(50);
  });

  it("wants every sticker read when the building asks for it", async () => {
    const { s, put, leave, done, goes } = await truckWorld();
    await done(settings.save, { set: { scanLabels: true } });
    const truck = await put([s[0]!, s[1]!]);
    expect(expectAllowed(await leave(truck))).toMatchObject({
      error: { code: "SCAN_THE_TRUCK", values: { pallets: 2 } },
    });
    for (const one of s.slice(0, 2))
      await put([one], { shipmentId: truck, scanned: true });
    await goes(truck);
  });

  it("does not send what was put away since", async () => {
    const { world, s, put, leave, store, goes } = await truckWorld();
    const truck = await put([s[0]!, s[1]!]);
    await new Promise((resolve) => setTimeout(resolve, 3));
    await store([s[0]!]);
    expectRefused(await leave(truck), "PALLET_PUT_AWAY");
    await new Promise((resolve) => setTimeout(resolve, 3));
    // It is on the truck after all.
    await put([s[0]!], { shipmentId: truck });
    await goes(truck);
    expect((await world.get(s[0]!))!.retirementKind).toBe("SHIPPED");
  });

  it("lets nobody load who may not handle goods", async () => {
    const { world, s, put, putting, leave, back } = await truckWorld();
    const truck = await put(s);
    await world.t.run(async (ctx) => {
      for (const given of await ctx.db.query("rolePermissions").collect())
        if (given.permissionCode === "stock.goods.handle")
          await ctx.db.delete(given._id);
    });
    for (const answer of [
      await putting([s[0]!], { shipmentId: truck }),
      await leave(truck),
      await back(truck),
    ])
      expectDenied(answer);
  });
});

describe("It has not left", () => {
  it("brings back exactly its pallets, on their spots and waiting", async () => {
    const { world, s, h, siam, hana, store, put, goes, back, sums, sendings } =
      await truckWorld();
    await store([s[0]!, h[0]!]);
    const shown = async () => {
      const rows = await world.rows("finishedGoodsPallets");
      const places = await world.rows("finishedGoodsPlacements");
      return rows.map((pallet) => {
        const place = places.find(({ _id }) => _id === pallet.placementId) as
          (Doc<"finishedGoodsPlacements"> & { slot?: object }) | undefined;
        return {
          ...{ code: pallet.code, status: pallet.status },
          ...{ pieces: pallet.quantity, waits: pallet.waitingBuildingId },
          ...{ place: place?.locationId, slot: place?.slot },
          ...{ held: place?.status, truck: pallet.shipmentId },
        };
      });
    };
    const truck = await put([s[0]!, s[1]!, h[0]!]);
    const other = await put([h[1]!]);
    const before = await shown();
    await goes(truck);
    await goes(other);
    expect(await sums(siam)).toMatchObject({ here: 200, left: 800 });

    expectWritten(await back(truck));
    expect((await world.get(truck))!.status).toBe("LOADING");
    expect((await shown()).filter((_, i) => i !== 4)).toEqual(
      before.filter((_, i) => i !== 4),
    );
    expect((await world.get(h[1]!))!.retirementKind).toBe("SHIPPED");
    expect(await sums(siam)).toMatchObject({ here: 1_000, left: 0 });
    expect(await sums(hana)).toMatchObject({ here: 400, left: 400 });
    // A second tap finds it done.
    expectWritten(await back(truck));

    // It can go on, and leave again. A number that was used stays used.
    await put([s[2]!], { shipmentId: truck });
    await goes(truck);
    expect((await sendings()).map(({ number, to }) => [number, to])).toEqual([
      ["S-000002", "Hana"],
      ["S-000001-3", "Siam"],
      ["S-000001-4", "Hana"],
    ]);
  });

  it("is refused after its day, and stays possible on the storage map", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-12-28T23:30:00+07:00"));
    const { world, s, put, goes, back, read, done } = await truckWorld();
    const truck = await put(s);
    await goes(truck);
    vi.setSystemTime(Date.parse("2026-12-29T00:10:00+07:00"));
    expect(expectAllowed(await back(truck))).toMatchObject({
      error: { code: "TRUCK_LEFT_EARLIER", values: { day: "2026-12-28" } },
    });
    expect(await read(loads.left, { shipmentId: truck })).toMatchObject({
      earlier: true,
    });
    const entry = (await world.rows("stockHistory")).at(-1)!;
    await done(history.undo, { historyId: entry._id });
    expect((await world.get(truck))!.status).toBe("LOADING");
    expect((await world.get(s[0]!))!.shipmentId).toBe(truck);
  });

  it("says what stands in the way when its spot is taken", async () => {
    const { world, s, h, store, put, goes, back } = await truckWorld();
    await store([s[0]!], "A02");
    const truck = await put([s[0]!]);
    await goes(truck);
    await store([h[0]!], "A02");
    expect(await codeOf(back(truck))).toBe("UNDO_TAKEN");
    expect((await world.get(truck))!.status).toBe("SENT");
  });

  it("knows what is still here for each customer", async () => {
    const { s, h, put, goes, read } = await truckWorld();
    const truck = await put([...s, h[0]!]);
    await goes(truck);
    expect(await read(loads.left, { shipmentId: truck })).toMatchObject({
      status: "SENT",
      earlier: false,
      sendings: [
        { customer: { name: "Siam" }, pallets: 3, here: 0, closed: true },
        {
          customer: { name: "Hana" },
          ...{ pallets: 1, here: 1, toMake: 200, closed: false },
        },
      ],
    });
    expect(await read(loads.left, { shipmentId: "nonsense" })).toBeNull();
  });
});

describe("Cancelled block", () => {
  it("stops at the truck and only ends with a reason", async () => {
    const { world, s, hold, putting } = await truckWorld();
    expectWritten(await hold([s[0]!], { reason: CANCELLED_BLOCK }));
    expect(expectAllowed(await putting([s[0]!]))).toMatchObject({
      error: { code: "PALLET_ON_HOLD", values: { reason: CANCELLED_BLOCK } },
    });
    // The red sign stays when somebody finds another reason.
    expectRefused(
      await hold([s[0]!], { reason: "DAMAGED" }),
      "CANCELLED_BLOCK_STAYS",
    );
    expectRefused(
      await hold([s[0]!], { reason: CANCELLED_BLOCK }),
      "ALREADY_ON_HOLD",
    );
    expectWritten(await hold([s[0]!, s[1]!], { reason: "DAMAGED" }));
    expect((await world.get(s[0]!))!.holdReason).toBe(CANCELLED_BLOCK);

    const release = { on: false, reason: "" };
    expectRefused(await hold([s[0]!], release), "REASON_NEEDED");
    expectWritten(await hold([s[1]!], release));
    expectWritten(
      await hold([s[0]!], { on: false, reason: "The new one is here" }),
    );
    expect((await world.rows("stockHistory")).at(-1)).toMatchObject({
      reason: "The new one is here",
      byUserId: world.userA,
      text: { key: "pallets.unheld" },
    });
    expectWritten(await putting([s[0]!]));
  });

  it("is the same for a whole lot", async () => {
    const { ask, world, buildingId, products } = await truckWorld();
    expectWritten(
      await ask(handling.addPallets, {
        ...{ buildingId, productId: products.film, lot: { code: "F1" } },
        ...{ pieces: 100, piecesPerPallet: 50 },
      }),
    );
    const [lot] = await world.rows("stockLots");
    const hold = (on: boolean, reason: string) =>
      ask(lots.hold, { lotId: lot!._id, buildingId, on, reason });
    expectWritten(await hold(true, CANCELLED_BLOCK));
    expectRefused(await hold(false, ""), "REASON_NEEDED");
    expectWritten(await hold(false, "Checked"));
  });
});
