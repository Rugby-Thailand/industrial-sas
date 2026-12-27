/** Photo reading off: one warehouse stops taking new paper sheets. */
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as jobScans from "../../convex/finishedGoods/jobScans";
import * as settings from "../../convex/stock/settings";
import * as workspace from "../../convex/workspace/current";
import { jobScan } from "../fixtures/dashboard-world";
import { expectDenied, expectRefused } from "../fixtures/domain-results";
import {
  call,
  createStockWorld,
  expectAllowed,
  expectWritten,
  type StockWorld,
} from "../fixtures/stock-world";

const ticket = {
  factoryOrder: "FO69070073",
  productBarcodeText: "FBN-BXVMI004",
  source: "MANUAL" as const,
};

let requests = 0;

async function setup(options?: Parameters<typeof createStockWorld>[0]) {
  const world = await createStockWorld(options);
  const set = (sheets: boolean, warehouseId: Id<"warehouses">) =>
    call(world, settings.save, {
      warehouseId,
      requestId: `sheets-${++requests}`,
      set: { sheets },
    });
  const scan = (
    warehouseId = world.warehouseId,
    requestId = `scan-${++requests}`,
    factoryOrder = ticket.factoryOrder,
  ) =>
    call(world, jobScans.saveJobScans, {
      warehouseId,
      requestId,
      locationText: "Dock",
      items: [{ ...ticket, factoryOrder }],
    });
  const rules = async (warehouseId = world.warehouseId) =>
    (
      expectAllowed(await call(world, settings.get, { warehouseId })) as {
        rules: { sheets: boolean };
      }
    ).rules.sheets;
  const listed = async () =>
    (
      expectAllowed(
        await call(world, workspace.readCurrent, {}),
      ) as unknown as {
        warehouses: { id: string; sheetsOff?: true }[];
      }
    ).warehouses;
  return { world, set, scan, rules, listed };
}

/** The other warehouse needs a building, which keeps the history of a change. */
const buildingIn = (world: StockWorld, warehouseId: Id<"warehouses">) =>
  world.t.run(async (ctx) => {
    const building = (await ctx.db.get(world.buildingId))!;
    const { _id, _creationTime, ...fields } = building;
    await ctx.db.insert("storageBuildings", { ...fields, warehouseId });
    // The same person works in both.
    const scope = (await ctx.db.query("membershipWarehouses").first())!;
    await ctx.db.insert("membershipWarehouses", {
      orgId: scope.orgId,
      membershipId: scope.membershipId,
      warehouseId,
    });
  });

/** Sheets straight into the table, as they stand after months of work. */
const oldSheets = (
  world: StockWorld,
  count: number,
  fields: Parameters<typeof jobScan>[3] = {},
) =>
  world.t.run(async (ctx) => {
    for (let n = 0; n < count; n++)
      await ctx.db.insert("finishedGoodsJobScans", {
        orgId: world.orgA,
        ...jobScan(world, `FO-OLD-${n}`, 1, fields),
      } as never);
  });

describe("the switch for paper sheets", () => {
  it("is on until somebody switches it off", async () => {
    const { scan, rules, listed, world } = await setup();
    expect(await rules()).toBe(true);
    expectWritten(await scan());
    expect((await listed()).every((w) => !("sheetsOff" in w))).toBe(true);
    // Saving another setting does not choose it.
    expectWritten(
      await call(world, settings.save, {
        warehouseId: world.warehouseId,
        requestId: "other-setting",
        set: { countEveryDays: 14 },
      }),
    );
    expect((await world.rows("stockSettings"))[0]).not.toHaveProperty("sheets");
    expect(await rules()).toBe(true);
  });

  it("refuses a new sheet while off, and takes them again when on", async () => {
    const { set, scan, rules, listed, world } = await setup();
    expectWritten(await set(false, world.warehouseId));
    expect(await rules()).toBe(false);
    expectRefused(await scan(), "SHEETS_ARE_OFF");
    expect(await world.rows("finishedGoodsJobScans")).toHaveLength(0);
    expect(
      (await listed()).find((w) => w.id === world.warehouseId),
    ).toMatchObject({ sheetsOff: true });
    expectWritten(await set(true, world.warehouseId));
    expectWritten(await scan());
  });

  it("answers for each warehouse on its own", async () => {
    const { set, scan, listed, world } = await setup();
    const other = world.warehouses.bravoA;
    await buildingIn(world, other);
    expectWritten(await set(false, other));
    expectWritten(await scan(world.warehouseId));
    expectRefused(await scan(other), "SHEETS_ARE_OFF");
    const off = (await listed()).filter((w) => w.sheetsOff).map((w) => w.id);
    expect(off).toEqual([other]);
  });

  it("answers a save that was started before the switch", async () => {
    const { set, scan, world } = await setup();
    // Saved, but the answer was lost: the same request gets the same answer.
    const first = expectWritten(await scan(world.warehouseId, "lost-answer"));
    // Sheets still in stock: ship it, so that the switch may go.
    await world.t.run((ctx) =>
      ctx.db.patch(first as Id<"finishedGoodsJobScans">, {
        shippedAt: Date.now(),
      }),
    );
    expectWritten(await set(false, world.warehouseId));
    expect(expectWritten(await scan(world.warehouseId, "lost-answer"))).toBe(
      first,
    );
    // Typed before the switch and sent after it: refused, and nothing kept, so
    // the same request goes through once it is on again.
    expectRefused(
      await scan(world.warehouseId, "typed-before", "FO-2"),
      "SHEETS_ARE_OFF",
    );
    expectWritten(await set(true, world.warehouseId));
    expectWritten(await scan(world.warehouseId, "typed-before", "FO-2"));
  });

  it("lets only one of a save and a switch in the same moment through", async () => {
    const { set, scan, world } = await setup();
    const [saved, switched] = await Promise.all([
      scan(),
      set(false, world.warehouseId),
    ]);
    const written = [saved, switched].map(
      (answer) => (expectAllowed(answer) as { written: boolean }).written,
    );
    expect(written.filter(Boolean)).toHaveLength(1);
  });

  it("stays on while sheets are in stock, and says how many", async () => {
    const { set, rules, world } = await setup();
    await oldSheets(world, 3);
    // Shipped and deleted ones are not in stock.
    await oldSheets(world, 2, { shippedAt: 5 });
    await oldSheets(world, 2, { voided: true });
    expect(expectAllowed(await set(false, world.warehouseId))).toMatchObject({
      written: false,
      error: { code: "SHEETS_IN_STOCK", values: { sheets: 3 } },
    });
    expect(await rules()).toBe(true);
    expect(await world.rows("stockSettings")).toHaveLength(0);
  });

  it("stops counting at a number it can read in one look", async () => {
    const { set, world } = await setup();
    await oldSheets(world, settings.MAX_SHEETS_COUNTED + 1);
    expect(expectAllowed(await set(false, world.warehouseId))).toMatchObject({
      written: false,
      error: {
        code: "MORE_SHEETS_IN_STOCK",
        values: { sheets: settings.MAX_SHEETS_COUNTED },
      },
    });
  });

  it("is changed only by somebody who may change the places", async () => {
    const { set, world } = await setup({ role: "SUPERVISOR" });
    expectDenied(await set(false, world.warehouseId));
    expect(await world.rows("stockSettings")).toHaveLength(0);
  });
});
