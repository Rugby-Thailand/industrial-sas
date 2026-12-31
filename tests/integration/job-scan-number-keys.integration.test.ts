/** Sheets from before they had a `numberKey`: they get one, and count until then. */
import { afterEach, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id, TableNames } from "../../convex/_generated/dataModel";
import schema from "../../convex/schema";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "../fixtures/convex-tenant-world";
import { jobScan } from "../fixtures/dashboard-world";
import { expectAllowed, expectWritten } from "../fixtures/domain-results";
import { insertPackJob } from "../fixtures/pack-jobs";

const { fill } = internal.finishedGoods.jobScanNumberKeys;
type Scan = Partial<ReturnType<typeof jobScan>> & { orgId?: string };

async function setup() {
  const world = await createConvexTenantWorld(
    {
      "../convex/finishedGoods/jobScans.ts": () =>
        import("../../convex/finishedGoods/jobScans"),
      "../convex/finishedGoods/jobScanNumberKeys.ts": () =>
        import("../../convex/finishedGoods/jobScanNumberKeys"),
      "../convex/finishedGoods/jobShipments.ts": () =>
        import("../../convex/finishedGoods/jobShipments"),
      "../convex/stock/jobs.ts": () => import("../../convex/stock/jobs"),
    },
    { transactionLimits: true },
  );
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  const warehouseId = world.warehouses.alphaA;
  const person = world.t.withIdentity({
    subject: "user_fixture_a",
    org_id: "org_fixture_a",
  });
  /** Sheets as they were saved before this, straight into the table. */
  const old = (numbers: readonly string[], fields: Scan = {}) =>
    world.t.run(async (ctx) => {
      for (const number of numbers)
        await ctx.db.insert("finishedGoodsJobScans", {
          orgId: world.orgA,
          ...jobScan(world, number, 1, fields),
        } as never);
    });
  const sheets = () =>
    world.t.run((ctx) => ctx.db.query("finishedGoodsJobScans").collect());
  const model = await insertPackJob(world, "FO-MODEL");
  const { customerId, productId, deliveryOn } = (await world.t.run((ctx) =>
    ctx.db.get(model),
  ))!;
  let requests = 0;
  const addJob = async (number: string) => {
    const answer = await person.mutation(api.stock.jobs.create, {
      warehouseId,
      requestId: `job-${++requests}`,
      number,
      customerId,
      productId: productId!,
      ordered: 2310,
      perPallet: 1000,
      deliveryOn: deliveryOn!,
    });
    return expectAllowed(answer);
  };
  return { world, warehouseId, person, old, sheets, addJob };
}

afterEach(() => {
  vi.useRealTimers();
});

it("gives every sheet its key in pages and changes nothing else", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(new Date("2026-12-28T03:00:00Z"));
  const { world, warehouseId, person, old, sheets } = await setup();
  // Two real ones, one of which has left: they have search rows and daily numbers.
  const save = (factoryOrder: string) =>
    person.mutation(api.finishedGoods.jobScans.saveJobScans, {
      warehouseId,
      requestId: factoryOrder,
      locationText: "Dock",
      items: [{ factoryOrder, productBarcodeText: "BOX", source: "MANUAL" }],
    });
  await save("Fo 6912 0145");
  const left = expectWritten(
    await save("FO69120146"),
  ) as Id<"finishedGoodsJobScans">;
  await person.mutation(api.finishedGoods.jobShipments.shipJobScans, {
    warehouseId,
    requestId: "ship",
    ids: [left],
    expectedVersions: [{ id: left, version: 1 }],
  });
  expect((await sheets()).map((sheet) => sheet.numberKey)).toEqual([
    "FO69120145",
    "FO69120146",
  ]);
  await world.t.run(async (ctx) => {
    for (const { _id } of await ctx.db.query("finishedGoodsJobScans").collect())
      await ctx.db.patch(_id, { numberKey: undefined });
  });
  await old(Array.from({ length: 210 }, (_, i) => `fo ${i}`));
  await old(["fo deleted"], { voided: true });
  await old(["fo b"], {
    orgId: world.orgB,
    warehouseId: world.warehouses.alphaB,
  });

  const everything = () =>
    world.t.run(async (ctx) => {
      const tables: Record<string, unknown[]> = {};
      for (const table of Object.keys(schema.tables) as TableNames[])
        tables[table] = await ctx.db.query(table).collect();
      return tables;
    });
  const before = await everything();
  expect(before["finishedGoodsJobScanSearchRows"]).not.toEqual([]);
  expect(before["finishedGoodsDailyStats"]).not.toEqual([]);

  vi.advanceTimersByTime(60_000);
  expect(await world.t.mutation(fill, { chain: true })).toMatchObject({
    sheets: 100,
    filled: 100,
    isDone: false,
  });
  await world.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await everything()).toEqual({
    ...before,
    finishedGoodsJobScans: (
      before["finishedGoodsJobScans"] as { factoryOrder: string }[]
    ).map((sheet) => ({
      ...sheet,
      numberKey: sheet.factoryOrder.replaceAll(" ", "").toUpperCase(),
    })),
  });

  // Again: every page is read, and none is written.
  let page = await world.t.mutation(fill, {});
  let read = 0;
  for (;;) {
    read += page.sheets;
    expect(page.filled).toBe(0);
    if (page.isDone) break;
    page = await world.t.mutation(fill, { cursor: page.continueCursor });
  }
  expect(read).toBe(214);
});

it("counts old sheets until then, and adds no job while they are too many to compare", async () => {
  const { world, old, addJob } = await setup();
  await old(["Fo69120146", "fo 69120147"]);
  await old(["fo 69120148"], { shippedAt: 2 });
  const hasSheets = {
    written: false,
    error: { code: "JOB_HAS_SHEETS", field: "number" },
  };
  expect(await addJob("FO69120146")).toMatchObject(hasSheets);
  expect(await addJob("FO 69120147")).toMatchObject(hasSheets);
  expect(await addJob("FO69120148")).toMatchObject({ written: true });

  for (let part = 0; part < 4; part++)
    await old(Array.from({ length: 500 }, (_, i) => `FO-${part}-${i}`));
  await old(["fo 69120149"]);
  // One that is found is said; of any other nobody can tell.
  expect(await addJob("FO69120147")).toMatchObject(hasSheets);
  for (const number of ["FO69120149", "FO69120150"])
    expect(await addJob(number)).toMatchObject({
      written: false,
      error: { code: "JOB_SHEETS_NOT_READY", field: "number" },
    });

  vi.useFakeTimers();
  await world.t.mutation(fill, { chain: true });
  await world.t.finishAllScheduledFunctions(vi.runAllTimers);
  vi.useRealTimers();
  expect(await addJob("FO69120149")).toMatchObject(hasSheets);
  expect(await addJob("FO69120150")).toMatchObject({ written: true });
});
