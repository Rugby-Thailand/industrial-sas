/** The steps of the floor: what old rows do, saving a choice, and undoing. */
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import {
  BUILT,
  FLOW_RULES,
  PRESET_IDS,
  PRESETS,
  presetChoice,
  type Flow,
} from "../../convex/model/stock/flow";
import { DEFAULT_STOCK_SETTINGS } from "../../convex/model/stock/settings";
import * as board from "../../convex/stock/board";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
import * as settings from "../../convex/stock/settings";
import { insertPackJob, usualPallet } from "../fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  expectAllowed,
  expectWritten,
} from "../fixtures/stock-world";

type PalletId = Id<"finishedGoodsPallets">;
type Values = Record<string, unknown>;

let requests = 0;
async function flowWorld() {
  const world = await createStockWorld();
  const { warehouseId, buildingId, products } = world;
  await usualPallet(world, products.film);
  const ask = (fn: unknown, args: object = {}) =>
    call(world, fn as Parameters<typeof call>[1], {
      warehouseId,
      requestId: `flow-${++requests}`,
      ...args,
    });
  const read = async () =>
    expectAllowed(
      await call(world, settings.get, { warehouseId }),
    ) as unknown as {
      rules: { flow: Flow; scanLabels: boolean };
      version: number;
    };
  const save = (set: object, more: object = {}) =>
    ask(settings.save, { set, ...more });
  const saved = async (set: object) => {
    const answer = await save(set);
    expectWritten(answer);
    return (expectAllowed(answer) as Values).historyId as string;
  };
  const row = async () => (await world.rows("stockSettings"))[0];
  /** A row as it was written before there were steps. */
  const oldRow = (scanLabels: boolean) =>
    world.t.run((ctx) =>
      ctx.db.insert("stockSettings", {
        ...DEFAULT_STOCK_SETTINGS,
        scanLabels,
        orgId: world.orgA,
        warehouseId,
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      } as never),
    );
  /** A truck with one pallet that was tapped, not scanned. */
  const tapped = async () => {
    const jobId = await insertPackJob(world, `FO-${++requests}`, {
      productId: products.film,
      ordered: 1_000,
      perPallet: 400,
    });
    const packed = await ask(packing.full, { jobId, buildingId, pieces: 400 });
    const palletId = (expectAllowed(packed) as { palletIds: PalletId[] })
      .palletIds[0]!;
    const truck = expectWritten(
      await ask(loads.put, { buildingId, palletIds: [palletId] }),
    ) as string;
    return { truck, palletId };
  };
  const leave = async (shipmentId: string) =>
    (expectAllowed(await ask(loads.leave, { shipmentId })) as Values).error;
  const shownScan = async () =>
    (
      expectAllowed(
        await call(world, loads.screen, {
          warehouseId,
          buildingId,
          today: "2027-01-10",
        }),
      ) as Values
    ).scan;
  return {
    ...{ world, ask, read, save, saved, row, oldRow, tapped, leave, shownScan },
  };
}

describe("a row from before the steps", () => {
  for (const scanLabels of [true, false])
    it(`works as it did with scanLabels ${scanLabels}`, async () => {
      const { world, read, oldRow, tapped, leave, shownScan, ask } =
        await flowWorld();
      await oldRow(scanLabels);
      const expected = scanLabels ? "must" : "skip";
      expect((await read()).rules.flow).toMatchObject({
        scan: expected,
        label: expected,
      });
      expect(await shownScan()).toBe(expected);
      // The truck: a tapped pallet stays only where scanning was asked.
      const { truck } = await tapped();
      const refusal = scanLabels
        ? { code: "SCAN_THE_TRUCK", values: { pallets: 1 } }
        : undefined;
      expect(await leave(truck)).toEqual(refusal);
      // The storage map: the spot's label first, as before.
      const jobless = await tapped();
      await ask(loads.takeOff, {
        shipmentId: jobless.truck,
        palletIds: [jobless.palletId],
      });
      const stored = await ask(handling.putAway, {
        buildingId: world.buildingId,
        locationId: world.places.A01.id,
        palletIds: [jobless.palletId],
        how: "PLACE",
      });
      expect(
        (expectAllowed(stored) as { error?: { code: string } }).error?.code,
      ).toBe(scanLabels ? "SCAN_FIRST" : undefined);
    });

  it("is not touched by saving another setting", async () => {
    const { read, oldRow, saved, row } = await flowWorld();
    await oldRow(true);
    await saved({ countEveryDays: 7 });
    expect(await row()).not.toHaveProperty("flow");
    expect((await read()).rules.flow.scan).toBe("must");
  });
});

describe("choosing the steps", () => {
  it("saves only what changes, and the floor label keeps following", async () => {
    const { read, oldRow, save, saved, row } = await flowWorld();
    await oldRow(true);
    expect(
      (expectAllowed(await save({ flow: { scan: "must" } })) as Values).error,
    ).toMatchObject({ code: "NOTHING_CHANGED" });
    await saved({ flow: { scan: "skip" } });
    expect((await row())?.flow).toEqual({ scan: "skip" });
    expect((await read()).rules.flow).toMatchObject({
      scan: "skip",
      label: "must",
    });
  });

  it("makes the row when there was none", async () => {
    const { saved, row, world } = await flowWorld();
    await saved({ flow: { scan: "off" } });
    expect(await row()).toMatchObject({
      flow: { scan: "off" },
      scanLabels: false,
    });
    expect(await world.rows("stockSettings")).toHaveLength(1);
  });

  it("takes each ready-made set", async () => {
    const { read, save } = await flowWorld();
    for (const preset of [...PRESET_IDS].reverse()) {
      await save({ flow: PRESETS[preset] });
      expect((await read()).rules.flow).toEqual(PRESETS[preset]);
    }
    expect(Object.keys(PRESETS.all)).toHaveLength(FLOW_RULES.length);
  });

  it("changes only what is built when the page takes a set", async () => {
    const { saved, row } = await flowWorld();
    await saved({ flow: presetChoice("careful", BUILT) });
    // Counting already was "can skip", so nothing is written about it.
    expect((await row())?.flow).toEqual({
      store: "must",
      label: "must",
      scan: "must",
    });
  });

  it("switches a rule off under a step that is off", async () => {
    const { saved, ask, world, tapped } = await flowWorld();
    await saved({ flow: { store: "off", label: "must" } });
    const { flow } = expectAllowed(
      await call(world, board.rules, { warehouseId: world.warehouseId }),
    ) as unknown as { flow: Flow };
    expect(flow).toMatchObject({ store: "off", label: "off", count: "off" });
    const { truck, palletId } = await tapped();
    await ask(loads.takeOff, { shipmentId: truck, palletIds: [palletId] });
    expectWritten(
      await ask(handling.putAway, {
        buildingId: world.buildingId,
        locationId: world.places.A01.id,
        palletIds: [palletId],
        how: "PLACE",
      }),
    );
  });

  it("takes the rule of the moment when an open truck leaves", async () => {
    const { saved, tapped, leave, shownScan } = await flowWorld();
    const { truck } = await tapped();
    await saved({ flow: { scan: "must" } });
    expect(await shownScan()).toBe("must");
    expect(await leave(truck)).toMatchObject({ code: "SCAN_THE_TRUCK" });
    await saved({ flow: { scan: "skip" } });
    expect(await leave(truck)).toBeUndefined();
  });

  it("refuses a version that somebody else has passed", async () => {
    const { read, save, saved } = await flowWorld();
    const { version } = await read();
    await saved({ flow: { scan: "must" } });
    const late = await save(
      { flow: { scan: "off" } },
      { expectedVersion: version },
    );
    expect((expectAllowed(late) as Values).error).toMatchObject({
      code: "SETTINGS_CHANGED_MEANWHILE",
    });
    expect((await read()).rules.flow.scan).toBe("must");
  });
});

describe("undo", () => {
  it("of an older change keeps the steps chosen since", async () => {
    const { saved, ask, row } = await flowWorld();
    await saved({ countEveryDays: 7 });
    const older = await saved({ countEveryDays: 9 });
    await saved({ flow: { scan: "must" } });
    expectWritten(await ask(history.undo, { historyId: older }));
    expect(await row()).toMatchObject({
      countEveryDays: 7,
      flow: { scan: "must" },
    });
  });

  it("does not take away a row that got steps since", async () => {
    const { saved, ask, row } = await flowWorld();
    const first = await saved({ countEveryDays: 7 });
    await saved({ flow: { scan: "must" } });
    const answer = await ask(history.undo, { historyId: first });
    expect((expectAllowed(answer) as Values).error).toMatchObject({
      code: "CHANGED_SINCE",
    });
    expect((await row())?.flow).toEqual({ scan: "must" });
  });

  it("of a choice of steps puts the old ones back", async () => {
    const { oldRow, saved, ask, row, read } = await flowWorld();
    await oldRow(true);
    const choice = await saved({ flow: { scan: "off" } });
    expectWritten(await ask(history.undo, { historyId: choice }));
    expect((await row())?.flow).toBeUndefined();
    expect((await read()).rules.flow.scan).toBe("must");
  });
});
