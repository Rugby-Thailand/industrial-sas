/** A pallet carries the sign of its next machine until that is done. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { presetChoice } from "../../convex/model/stock/flow";
import * as dayChecks from "../../convex/stock/dayChecks";
import * as floor from "../../convex/stock/floor";
import * as counts from "../../convex/stock/counts";
import * as handling from "../../convex/stock/handling";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
import * as settings from "../../convex/stock/settings";
import * as shipments from "../../convex/stock/shipments";
import { expectRefused } from "@tests/fixtures/domain-results";
import { expectAllowed, expectWritten } from "@tests/fixtures/stock-world";
import {
  day,
  truckWorld,
  type PalletId,
  type Values,
} from "@tests/fixtures/truck-world";

async function signWorld() {
  const at = await truckWorld();
  const { world, ask, done, read, buildingId } = at;
  // The two jobs of the truck world are packed to the end.
  const siam = await at.newJob("FO-3", "Nok");
  const pack = async (next?: string, args: object = {}) => {
    const answer = await done(packing.full, {
      ...{ jobId: siam, buildingId, pieces: 100 },
      ...(next ? { next } : {}),
      ...args,
    });
    return (answer.palletIds as PalletId[])[0]!;
  };
  const rule = async (set: object) =>
    expectWritten(await ask(settings.save, { set }));
  const row = async (id: PalletId) => (await world.get(id))!;
  const machine = async (id: PalletId, next: string, more: object = {}) =>
    ask(packing.machineDone, {
      palletId: id,
      next,
      rev: (await row(id)).updatedAt,
      ...more,
    });
  const put = (palletIds: PalletId[], args: object = {}) =>
    ask(loads.put, { buildingId, palletIds, ...args });
  const shown = async (palletId: PalletId) =>
    (
      await read<{ pallets: Values[] }>(packing.stickers, {
        palletIds: [palletId],
        today: undefined,
      })
    ).pallets[0]!;
  return { ...at, siam, pack, rule, row, machine, put, shown };
}

describe("the sign at Full", () => {
  it("is nothing for a pallet that is ready", async () => {
    const { pack, row, shown } = await signWorld();
    for (const id of [await pack(), await pack("READY")]) {
      expect((await row(id)).next).toBeUndefined();
      expect(await shown(id)).toMatchObject({ next: "READY" });
    }
  });

  it("is asked where it is a must, and never where it is off", async () => {
    const { ask, pack, rule, row, shown, siam, buildingId } = await signWorld();
    const full = () =>
      ask(packing.full, { jobId: siam, buildingId, pieces: 100 });
    await rule({ flow: { next: "must" } });
    expectRefused(await full(), "SAY_WHAT_NEXT");
    expect(await row(await pack("CUT"))).toMatchObject({ next: "CUT" });
    await pack("READY");
    // Without a machine there is nothing to ask.
    await rule({ signs: { print: false, cut: false, mix: false } });
    expectWritten(await full());
    await rule({ flow: { next: "off" }, signs: { cut: true } });
    const id = await pack("CUT");
    expect((await row(id)).next).toBeUndefined();
    expect(await shown(id)).toMatchObject({ next: null });
  });
});

describe("a pallet that is not finished", () => {
  it("stays off the truck, tapped or scanned, and goes after the machine", async () => {
    const { pack, put, machine, row, shown } = await signWorld();
    const id = await pack("CUT");
    for (const args of [{}, { scanned: true }])
      expectRefused(await put([id], args), "PALLET_NOT_FINISHED");
    const { code } = await row(id);
    expectWritten(await machine(id, "READY"));
    expect(await row(id)).toMatchObject({ code });
    expect(await shown(id)).toMatchObject({ next: "READY" });
    expectWritten(await put([id]));
  });

  it("is left behind when others of its customer go on", async () => {
    const { pack, put, world } = await signWorld();
    const [ready, not] = [await pack(), await pack("PRINT")];
    const answer = await put([ready, not]);
    expectWritten(answer);
    expect(expectAllowed(answer)).toMatchObject({ skipped: 1 });
    expect((await world.get(not))!.shipmentId).toBeUndefined();
  });

  it("is listed with its sign on the loading page", async () => {
    const { pack, read, buildingId } = await signWorld();
    await pack("MIX");
    const page = await read<{ rows: { pallets: Values[] }[] }>(loads.screen, {
      buildingId,
    });
    expect(
      page.rows.flatMap((r) => r.pallets).filter((p) => p.state === "machine"),
    ).toEqual([expect.objectContaining({ next: "MIX" })]);
  });

  it("holds a truck back when the rule comes on while it is being filled", async () => {
    const { pack, rule, ask, read, done, buildingId } = await signWorld();
    const id = await pack("CUT");
    await rule({ flow: { next: "off" } });
    const { documentId } = await done(loads.put, {
      buildingId,
      palletIds: [id],
    });
    await rule({ flow: { next: "skip" } });
    expectRefused(
      await ask(loads.leave, { shipmentId: documentId }),
      "PALLET_NOT_FINISHED",
    );
    const page = await read<{ stopped: Values[] }>(loads.screen, {
      buildingId,
      shipmentId: documentId,
    });
    expect(page.stopped).toEqual([
      expect.objectContaining({ id, next: "CUT", reason: "" }),
    ]);
  });

  it("counts as ready once its machine's sign is switched off", async () => {
    const { pack, put, rule, shown } = await signWorld();
    const id = await pack("CUT");
    await rule({ signs: { cut: false } });
    expect(await shown(id)).toMatchObject({ next: "READY" });
    expectWritten(await put([id]));
  });

  it("is not loaded onto a planned truck to a customer, but moves to another building", async () => {
    const { pack, ask, done, world, buildingId, siam, machine } =
      await signWorld();
    const { customerId } = (await world.get(siam))!;
    const id = await pack();
    await done(handling.putAway, {
      ...{ buildingId, palletIds: [id], how: "PLACE" },
      locationId: world.places.A01.id,
    });
    const planned = await done(shipments.save, {
      buildingId,
      leavesOn: day(),
      to: { kind: "CUSTOMER", customerId, name: "Siam" },
      lines: [{ productId: world.products.film, unit: "PALLETS", quantity: 1 }],
      byHand: [id],
      acceptShort: true,
    });
    expectWritten(await machine(id, "CUT"));
    expectRefused(
      await ask(shipments.tick, {
        shipmentId: planned.documentId,
        palletId: id,
        on: true,
      }),
      "PALLET_NOT_FINISHED",
    );
  });
});

describe("at the machine", () => {
  it("shows the second phone the new sign", async () => {
    const { ask, pack, row, machine } = await signWorld();
    const id = await pack("PRINT");
    const { updatedAt: rev } = await row(id);
    expectWritten(await machine(id, "CUT"));
    expectRefused(
      await ask(packing.machineDone, { palletId: id, next: "READY", rev }),
      "CHANGED_MEANWHILE",
    );
    expectRefused(await machine(id, "CUT"), "NOTHING_CHANGED");
  });

  it("takes fewer pieces with it, as one entry that one Undo takes back", async () => {
    const { pack, row, machine, world, siam, undo } = await signWorld();
    const id = await pack("CUT");
    const before = (await world.rows("stockHistory")).length;
    const answer = await machine(id, "READY", { pieces: 90 });
    expectWritten(answer);
    expect(await row(id)).toMatchObject({ quantity: 90 });
    expect((await world.get(siam))!.here).toBe(90);
    expect((await world.rows("stockHistory")).length).toBe(before + 1);
    expectWritten(await undo(expectAllowed(answer) as Values));
    expect(await row(id)).toMatchObject({ quantity: 100, next: "CUT" });
    expect((await world.get(siam))!.here).toBe(100);
  });

  it("refuses a sign that is switched off", async () => {
    const { pack, rule, machine } = await signWorld();
    const id = await pack("PRINT");
    await rule({ signs: { cut: false } });
    expectRefused(await machine(id, "CUT"), "SIGN_IS_OFF");
  });
});

describe("the parts of a pallet", () => {
  it("keep its sign, and two signs are not put together", async () => {
    const { pack, row, ask, world, buildingId } = await signWorld();
    const [cut, ready] = [await pack("CUT"), await pack()];
    for (const [id, place] of [
      [cut, "A01"],
      [ready, "A02"],
    ] as const)
      expectWritten(
        await ask(handling.putAway, {
          ...{ buildingId, palletIds: [id], how: "PLACE" },
          locationId: world.places[place].id,
        }),
      );
    expectRefused(
      await ask(handling.takePieces, {
        ...{ buildingId, palletId: cut, pieces: 10 },
        to: { kind: "PALLET", palletId: ready },
      }),
      "OTHER_NEXT",
    );
    expectWritten(
      await ask(handling.takePieces, {
        ...{ buildingId, palletId: cut, pieces: 10 },
        to: { kind: "NEW" },
      }),
    );
    const made = (await world.rows("finishedGoodsPallets")).at(-1)!;
    expect(made).toMatchObject({ quantity: 10, next: "CUT" });
    expect(await row(cut)).toMatchObject({ quantity: 90, next: "CUT" });
  });
});

describe("the rest of the floor", () => {
  afterEach(() => void vi.useRealTimers());

  it("says on a scan that the pallet goes to its machine first", async () => {
    const { pack, row, machine, read } = await signWorld();
    const id = await pack("CUT");
    const { code } = await row(id);
    const seen = () => read<Values>(floor.seen, { code });
    expect(await seen()).toMatchObject({
      ...{ next: "machine", sign: "CUT", stored: false },
    });
    expectWritten(await machine(id, "READY"));
    expect(await seen()).toMatchObject({ next: "store", sign: "READY" });
  });

  it("does not let the evening question send it", async () => {
    // It is asked from 17:00, whatever time these tests run.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-28T18:00:00+07:00"));
    const { pack, read, rule, buildingId } = await signWorld();
    const id = await pack("CUT");
    const question = () =>
      read<{ customers: { palletIds: string[]; blocked: unknown[] }[] }>(
        dayChecks.question,
        { buildingId, at: "x" },
      );
    const blocked = async () =>
      (await question()).customers.flatMap((one) => one.blocked);
    expect(await blocked()).toContainEqual({
      code: "PALLET_NOT_FINISHED",
      count: 1,
    });
    expect(
      (await question()).customers.flatMap((one) => one.palletIds),
    ).not.toContain(id);
    await rule({ flow: { next: "off" } });
    expect(await blocked()).toEqual([]);
  });
});

/** Takes one right away from every role. */
const without = (
  world: Awaited<ReturnType<typeof signWorld>>["world"],
  code: string,
) =>
  world.t.run(async (ctx) => {
    for (const row of await ctx.db.query("rolePermissions").collect())
      if (row.permissionCode === code) await ctx.db.delete(row._id);
  });

describe("taking a machine step back", () => {
  it("needs no more than making it did", async () => {
    const { pack, row, machine, world, undo } = await signWorld();
    const [plain, counted] = [await pack("CUT"), await pack("CUT")];
    await without(world, "stock.approve");
    const answers = [
      await machine(plain, "READY"),
      await machine(counted, "READY", { pieces: 90 }),
    ];
    for (const answer of answers)
      expectWritten(await undo(expectAllowed(answer) as Values));
    expect(await row(plain)).toMatchObject({ next: "CUT" });
    expect(await row(counted)).toMatchObject({ next: "CUT", quantity: 100 });
  });

  /** Counted at the machine, then stored. */
  async function countedAndStored() {
    const at = await signWorld();
    const id = await at.pack("CUT");
    const answer = await at.machine(id, "READY", { pieces: 90 });
    await at.done(handling.putAway, {
      ...{ buildingId: at.buildingId, palletIds: [id], how: "PLACE" },
      locationId: at.world.places.A01.id,
    });
    return { ...at, id, entry: expectAllowed(answer) as Values };
  }

  it("is a recount: not while the place is being counted", async () => {
    const { ask, world, buildingId, undo, row, id, entry } =
      await countedAndStored();
    expectWritten(
      await ask(counts.start, {
        buildingId,
        scope: { kind: "PICKED" },
        locationIds: [world.places.A01.id],
      }),
    );
    await expect(undo(entry)).rejects.toThrow("PLACE_BEING_COUNTED");
    expect(await row(id)).toMatchObject({ quantity: 90 });
  });

  it("is a recount: on a stored pallet only with approval", async () => {
    const { world, undo, row, id, entry } = await countedAndStored();
    await without(world, "stock.approve");
    expectRefused(await undo(entry), "NOT_ALLOWED");
    expect(await row(id)).toMatchObject({ quantity: 90 });
  });

  it("is not part of taking Full back, or the sign would go with it", async () => {
    const { pack, machine, shown } = await signWorld();
    const id = await pack("CUT");
    expectWritten(await machine(id, "MIX", { pieces: 90 }));
    expect((await shown(id)) as unknown as Values).toMatchObject({
      next: "MIX",
      pieces: 90,
    });
  });
});

describe("a planned truck", () => {
  async function planWorld() {
    const at = await signWorld();
    const { pack, done, world, buildingId, siam, read } = at;
    const { customerId } = (await world.get(siam))!;
    const id = await pack("CUT");
    await done(handling.putAway, {
      ...{ buildingId, palletIds: [id], how: "PLACE" },
      locationId: world.places.A01.id,
    });
    const customer = { kind: "CUSTOMER", customerId, name: "Siam" };
    const plan = (to: object, byHand: PalletId[] = [], quantity = 1) => ({
      ...{ buildingId, leavesOn: day(), to, byHand, acceptShort: true },
      lines: [{ productId: world.products.film, unit: "PALLETS", quantity }],
    });
    const picked = async () =>
      (await world.rows("stockShipmentPallets"))
        .filter(({ active }) => active)
        .map(({ palletId }) => palletId);
    return { ...at, id, customer, plan, picked, read };
  }

  it("does not pick an unfinished pallet for a customer", async () => {
    const { done, plan, customer, picked, id } = await planWorld();
    await done(shipments.save, plan(customer));
    expect(await picked()).not.toContain(id);
  });

  it("refuses one that is chosen by hand", async () => {
    const { ask, plan, customer, id } = await planWorld();
    expectRefused(
      await ask(shipments.save, plan(customer, [id])),
      "PALLET_NOT_FINISHED",
    );
  });

  it("picks it for one of our own buildings", async () => {
    const { done, plan, picked, id, world } = await planWorld();
    await done(
      shipments.save,
      plan({ kind: "BUILDING", buildingId: world.otherBuildingId, name: "" }),
    );
    expect(await picked()).toContain(id);
  });

  it("keeps one that got its sign after it was planned, also when changed", async () => {
    const { done, plan, customer, picked, machine, id } = await planWorld();
    expectWritten(await machine(id, "READY"));
    const { documentId } = await done(shipments.save, plan(customer, [id]));
    expectWritten(await machine(id, "CUT"));
    await done(shipments.save, {
      ...plan(customer, [id], 2),
      shipmentId: documentId,
    });
    expect(await picked()).toContain(id);
  });
});

describe("the list of trucks", () => {
  it("counts an unfinished pallet on a truck as stopped", async () => {
    const { pack, rule, done, read, buildingId } = await signWorld();
    const [ready, not] = [await pack(), await pack("CUT")];
    await rule({ flow: { next: "off" } });
    await done(loads.put, { buildingId, palletIds: [ready, not] });
    await rule({ flow: { next: "skip" } });
    const { filling } = await read<{ filling: Values[] }>(loads.open);
    expect(filling).toEqual([
      expect.objectContaining({ pallets: 1, stopped: 1 }),
    ]);
  });
});

describe("putting pallets together", () => {
  it.each(["takes", "gives"] as const)(
    "drops a switched-off sign when the one that %s the goods had it",
    async (which) => {
      const { pack, rule, row, ask, world, buildingId } = await signWorld();
      const [signed, ready] = [await pack("CUT"), await pack()];
      for (const [id, place] of [
        [signed, "A01"],
        [ready, "A02"],
      ] as const)
        expectWritten(
          await ask(handling.putAway, {
            ...{ buildingId, palletIds: [id], how: "PLACE" },
            locationId: world.places[place].id,
          }),
        );
      await rule({ signs: { cut: false } });
      const [from, to] = which === "takes" ? [ready, signed] : [signed, ready];
      expectWritten(
        await ask(handling.takePieces, {
          ...{ buildingId, palletId: from, pieces: 10 },
          to: { kind: "PALLET", palletId: to },
        }),
      );
      await rule({ signs: { cut: true } });
      expect((await row(to)).next).toBeUndefined();
    },
  );
});

describe("the parts said at the machine", () => {
  it("are checked also when the total is the same, or left out", async () => {
    const { pack, machine, row, hana } = await signWorld();
    const id = await pack("CUT");
    const strange = [{ jobId: hana, pieces: 0 }];
    for (const more of [
      { pieces: 100, jobs: strange },
      { jobs: [{ jobId: hana, pieces: 5 }] },
    ])
      expectRefused(await machine(id, "READY", more), "PIECES_INVALID");
    expect(await row(id)).toMatchObject({ next: "CUT", quantity: 100 });
  });
});

it("is part of the ready-made sets", () => {
  expect(presetChoice("all")).toMatchObject({ next: "must" });
});
