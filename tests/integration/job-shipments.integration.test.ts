import { describe, expect, it } from "vitest";
import { internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import * as jobScans from "../../convex/finishedGoods/jobScans";
import * as jobShipments from "../../convex/finishedGoods/jobShipments";
import { RETURN_TO_STOCK_WINDOW_MS } from "../../convex/model/finishedGoods/jobShipments";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

import {
  call,
  expectAllowed,
  expectWritten,
  expectRefused,
  expectDenied,
} from "../fixtures/domain-results";
import { dashboardRows, jobScan } from "../fixtures/dashboard-world";
import { insertPackJob } from "../fixtures/pack-jobs";

type ScanId = Id<"finishedGoodsJobScans">;
type Row = { id: ScanId; factoryOrder: string; shippedAt?: number };
async function setup(
  roleA = "ORG_ADMIN",
  extraRoles: { key: string; permissionCodes: string[] }[] = [],
) {
  const world = await createConvexTenantWorld({
    "../convex/finishedGoods/searchIndexBackfill.ts": () =>
      import("../../convex/finishedGoods/searchIndexBackfill"),
  });
  await seedConvexAuthorization(world, { roleA, extraRoles });
  const warehouseId = world.warehouses.alphaA;
  // FO-SHIP-1..3, oldest first, linked to one customer.
  const { ids, customerId } = await world.t.run(async (ctx) => {
    const customerId = await dashboardRows(ctx, world).customer(
      "SHIP-BUYER",
      "Ship Buyer",
    );
    const insert = (n: number) =>
      ctx.db.insert("finishedGoodsJobScans", {
        orgId: world.orgA,
        ...jobScan(world, `FO-SHIP-${n}`, n * 1000, {
          productBarcodeText: `SHIP-PRODUCT-${n}`,
          quantity: 10 * n,
          version: 1,
          customerId,
          customerLinkSource: "MANUAL",
          locationText: "DOCK-SHIP",
        }),
      });

    const ids = [await insert(1), await insert(2), await insert(3)] as const;
    return { ids, customerId };
  });

  const command = async (
    fn:
      | typeof jobShipments.shipJobScans
      | typeof jobShipments.returnJobScansToStock
      | typeof jobScans.deleteJobScans,
    requestId: string,
    selected: ScanId[],
    version?: number,
  ) =>
    call(world, fn, {
      warehouseId,
      requestId,
      ids: selected,
      expectedVersions:
        version === undefined
          ? await versions(world, selected)
          : selected.map((id) => ({ id, version })),
    });
  async function list(
    filter: "ALL" | "UNMAPPED" | "SHIPPED",
    search?: string,
  ): Promise<Row[]> {
    const page = expectAllowed(
      await call(world, jobScans.listJobScans, {
        warehouseId,
        filter,
        pageSize: 50,
        ...(search ? { search } : {}),
      }),
    );
    return page["items"] as Row[];
  }
  return { world, warehouseId, ids, customerId, command, list };
}

async function versions(world: ConvexTenantWorld, ids: readonly ScanId[]) {
  return world.t.run(async (ctx) =>
    Promise.all(
      ids.map(async (id) => ({
        id,
        version: (await ctx.db.get(id))!.version!,
      })),
    ),
  );
}

async function latestJob(world: ConvexTenantWorld) {
  return world.t.run(async (ctx) => {
    const row = await ctx.db.query("customerWarehouseActivity").first();
    return row?.latestJobScanId;
  });
}

describe("shipping job scans out", () => {
  it("ships reviewed jobs out of every in-stock list and records who and when", async () => {
    const {
      world,
      warehouseId,
      ids: [first, second, third],
      customerId,
      list,
    } = await setup();
    await world.t.run(async (ctx) => {
      await ctx.db.insert("customerWarehouseActivity", {
        orgId: world.orgA,
        warehouseId,
        customerId,
        linkedProductCount: 0,
        latestJobScanId: third,
        latestJobFactoryOrder: "FO-SHIP-3",
        latestJobCreatedAt: 3000,
      });
    });

    const shipped = await call(world, jobShipments.shipJobScans, {
      warehouseId,
      requestId: "ship-two",
      ids: [second, third],
      expectedVersions: await versions(world, [second, third]),
      shipmentRef: "  DN-0042  ",
    });
    expect(expectAllowed(shipped)).toMatchObject({
      written: true,
      replayed: false,
    });

    expect((await list("ALL")).map((r) => r.id)).toEqual([first]);
    expect((await list("UNMAPPED")).map((r) => r.id)).toEqual([first]);
    const shippedRows = await list("SHIPPED");
    expect(shippedRows.map((r) => r.id).sort()).toEqual([second, third].sort());
    expect(shippedRows[0]).toMatchObject({
      shippedAt: expect.any(Number),
      shipmentRef: "DN-0042",
    });
    // Text search hides shipped jobs too, unless Shipped is chosen.
    expect(await list("ALL", "SHIP-PRODUCT-2")).toEqual([]);
    expect((await list("SHIPPED", "SHIP-PRODUCT-2")).map((r) => r.id)).toEqual([
      second,
    ]);

    const stored = await world.t.run(async (ctx) => ({
      scan: await ctx.db.get(second),
      audits: (await ctx.db.query("auditEvents").collect()).filter(
        (event) => event.action === "finishedGoods.jobScan.ship",
      ),
    }));
    expect(stored.scan).toMatchObject({
      shippedAt: expect.any(Number),
      shippedByUserId: world.userA,
      shipmentRef: "DN-0042",
      version: 2,
    });
    expect(stored.audits.map((event) => event.entityId).sort()).toEqual(
      [second, third].sort(),
    );
    // Customer activity: the newest job still in stock is now the latest one.
    expect(await latestJob(world)).toBe(first);
  });

  it("replays an identical request without writing and refuses a changed or repeated one", async () => {
    const {
      world,
      warehouseId,
      ids: [first],
    } = await setup();
    const args = {
      warehouseId,
      requestId: "ship-replay",
      ids: [first],
      expectedVersions: [{ id: first, version: 1 }],
    };
    const ship = (changes: object = {}) =>
      call(world, jobShipments.shipJobScans, { ...args, ...changes });
    expect(expectAllowed(await ship())).toMatchObject({
      written: true,
      replayed: false,
    });
    const after = await world.t.run((ctx) => ctx.db.get(first));
    expect(expectAllowed(await ship())).toMatchObject({
      written: true,
      replayed: true,
      documentId: first,
    });
    expect(await world.t.run((ctx) => ctx.db.get(first))).toEqual(after);
    expectRefused(
      await ship({ shipmentRef: "DN-OTHER" }),
      "REQUEST_ARGUMENT_CONFLICT",
    );
    expectRefused(
      await ship({ requestId: "ship-again-stale" }),
      "STALE_REVISION",
    );
    expectRefused(
      await ship({
        requestId: "ship-again",
        expectedVersions: [{ id: first, version: 2 }],
      }),
      "ALREADY_SHIPPED",
    );
    expectRefused(
      await ship({ requestId: "ship-long-ref", shipmentRef: "x".repeat(101) }),
      "FIELD_TOO_LONG",
    );
  });

  it("returns shipped jobs to stock for 24 hours, enforced on the server", async () => {
    const {
      world,
      command,
      list,
      ids: [first, second, third],
    } = await setup();
    const { shipJobScans, returnJobScansToStock } = jobShipments;
    expectWritten(
      await command(shipJobScans, "ship-for-return", [first, second]),
    );
    expectRefused(
      await command(returnJobScansToStock, "return-in-stock", [third]),
      "NOT_SHIPPED",
    );
    // `second` left a moment over 24 hours ago.
    await world.t.run((ctx) =>
      ctx.db.patch(second, {
        shippedAt: Date.now() - RETURN_TO_STOCK_WINDOW_MS - 1,
      }),
    );
    expectRefused(
      await command(returnJobScansToStock, "return-late", [first, second]),
      "RETURN_WINDOW_CLOSED",
    );
    expect(await world.t.run((ctx) => ctx.db.get(first))).toMatchObject({
      shippedAt: expect.any(Number),
    });

    expectWritten(
      await command(returnJobScansToStock, "return-in-time", [first]),
    );
    const returned = await world.t.run((ctx) => ctx.db.get(first));
    expect(returned).toMatchObject({ version: 3 });
    expect(returned).not.toHaveProperty("shippedAt");
    expect(returned).not.toHaveProperty("shippedByUserId");
    expect((await list("ALL")).map((r) => r.id).sort()).toEqual(
      [first, third].sort(),
    );
    expect((await list("SHIPPED")).map((r) => r.id)).toEqual([second]);
  });

  it("does not bring a ticket back whose job is on pallets now", async () => {
    const {
      world,
      command,
      ids: [first, second],
    } = await setup();
    expectWritten(
      await command(jobShipments.shipJobScans, "ship", [first, second]),
    );
    await insertPackJob(world, "FO-SHIP-2");
    const bring = (requestId: string, ids: ScanId[]) =>
      command(jobShipments.returnJobScansToStock, requestId, ids);
    expectRefused(await bring("both", [first, second]), "JOB_ON_PALLETS");
    expect(await world.t.run((ctx) => ctx.db.get(first))).toMatchObject({
      shippedAt: expect.any(Number),
    });
    expectWritten(await bring("one", [first]));
  });

  it("refuses to delete a shipped job until it returns to stock", async () => {
    const {
      world,
      command,
      ids: [first, second],
    } = await setup();
    expectWritten(
      await command(
        jobShipments.shipJobScans,
        "ship-before-delete",
        [first],
        1,
      ),
    );
    expectRefused(
      await command(jobScans.deleteJobScans, "delete-shipped", [first, second]),
      "SHIPPED_RECORD",
    );
    expect(await world.t.run((ctx) => ctx.db.get(first))).not.toBeNull();
    expect(await world.t.run((ctx) => ctx.db.get(second))).not.toBeNull();
    expectWritten(
      await command(
        jobShipments.returnJobScansToStock,
        "return-before-delete",
        [first],
        2,
      ),
    );
    expectWritten(
      await command(jobScans.deleteJobScans, "delete-returned", [first], 3),
    );
  });

  it("keeps search rows in step with shipped status", async () => {
    const {
      world,
      warehouseId,
      command,
      list,
      ids: [first],
    } = await setup();
    let backfill = await world.t.mutation(
      internal.finishedGoods.searchIndexBackfill.run,
      { warehouseId, kind: "jobScans", restart: true, batchSize: 10 },
    );
    while (!backfill.isDone)
      backfill = await world.t.mutation(
        internal.finishedGoods.searchIndexBackfill.run,
        {
          warehouseId,
          kind: "jobScans",
          cursor: backfill.continueCursor,
          runId: backfill.runId,
          batchSize: 10,
        },
      );
    expect(backfill.ready).toBe(true);
    const searchRow = () =>
      world.t.run((ctx) =>
        ctx.db
          .query("finishedGoodsJobScanSearchRows")
          .withIndex("by_orgId_scanId", (q) =>
            q.eq("orgId", world.orgA).eq("scanId", first),
          )
          .unique(),
      );
    const before = await searchRow();
    expect(before).not.toHaveProperty("shippedAt");
    expectWritten(
      await command(jobShipments.shipJobScans, "ship-indexed", [first], 1),
    );
    expect(await searchRow()).toMatchObject({ shippedAt: expect.any(Number) });
    // The indexed search path proposes candidates from these rows.
    expect(await list("ALL", "SHIP-PRODUCT-1")).toEqual([]);
    expect((await list("SHIPPED", "SHIP-PRODUCT-1")).map((r) => r.id)).toEqual([
      first,
    ]);
    expectWritten(
      await command(
        jobShipments.returnJobScansToStock,
        "return-indexed",
        [first],
        2,
      ),
    );
    const after = await searchRow();
    expect(after).not.toHaveProperty("shippedAt");
    // In-stock digests are unchanged, so no backfill re-indexes them.
    expect(after?.sourceHash).toBe(before?.sourceHash);
    expect((await list("ALL", "SHIP-PRODUCT-1")).map((r) => r.id)).toEqual([
      first,
    ]);
  });

  it("requires Scan records Update to ship or return", async () => {
    const { world, warehouseId, ids } = await setup("SCAN_CLEANER", [
      {
        key: "SCAN_CLEANER",
        permissionCodes: [
          "finishedGoods.scanRecords.read",
          "finishedGoods.scanRecords.delete",
        ],
      },
    ]);
    const [first] = ids;
    const args = {
      warehouseId,
      requestId: "ship-denied",
      ids: [first],
      expectedVersions: [{ id: first, version: 1 }],
    };

    expectDenied(await call(world, jobShipments.shipJobScans, args));
    expectDenied(
      await call(world, jobShipments.returnJobScansToStock, {
        ...args,
        requestId: "return-denied",
      }),
    );
    expect(await world.t.run((ctx) => ctx.db.get(first))).toMatchObject({
      version: 1,
    });
    expect(await world.t.run((ctx) => ctx.db.get(first))).not.toHaveProperty(
      "shippedAt",
    );
  });
});
