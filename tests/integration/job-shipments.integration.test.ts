import type { GenericMutationCtx } from "convex/server";
import { describe, expect, it } from "vitest";
import { internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { DataModel } from "../../convex/schema";
import * as jobScans from "../../convex/finishedGoods/jobScans";
import * as jobShipments from "../../convex/finishedGoods/jobShipments";
import { RETURN_TO_STOCK_WINDOW_MS } from "../../convex/model/finishedGoods/jobShipments";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

type RuntimeFunction = {
  _handler: (
    ctx: GenericMutationCtx<DataModel>,
    args: unknown,
  ) => Promise<unknown>;
};
type ScanId = Id<"finishedGoodsJobScans">;
type Row = { id: ScanId; factoryOrder: string; shippedAt?: number };
const identity = { subject: "user_fixture_a", org_id: "org_fixture_a" };

async function call(
  world: ConvexTenantWorld,
  fn: unknown,
  args: unknown,
): Promise<Record<string, unknown>> {
  return (await world.t
    .withIdentity(identity)
    .run((ctx) =>
      (fn as RuntimeFunction)._handler(
        ctx as GenericMutationCtx<DataModel>,
        args,
      ),
    )) as Record<string, unknown>;
}
function value(result: Record<string, unknown>) {
  expect(result["ok"], JSON.stringify(result)).toBe(true);
  return result["value"] as Record<string, unknown>;
}
function refused(result: Record<string, unknown>, code: string) {
  expect(value(result)).toMatchObject({ written: false, error: { code } });
}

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
    const customerId = await ctx.db.insert("customers", {
      orgId: world.orgA,
      name: "Ship Buyer",
      code: "SHIP-BUYER",
      normalizedName: "ship buyer",
      status: "ACTIVE",
      version: 1,
      createdAt: 1,
      createdByUserId: world.userA,
      updatedAt: 1,
      updatedByUserId: world.userA,
    });
    const ids: ScanId[] = [];
    for (const n of [1, 2, 3])
      ids.push(
        await ctx.db.insert("finishedGoodsJobScans", {
          orgId: world.orgA,
          warehouseId,
          factoryOrder: `FO-SHIP-${n}`,
          productBarcodeText: `SHIP-PRODUCT-${n}`,
          quantity: 10 * n,
          customerId,
          customerLinkSource: "MANUAL",
          locationText: "DOCK-SHIP",
          mapped: false,
          source: "MANUAL",
          version: 1,
          createdAt: n * 1000,
          createdByUserId: world.userA,
          updatedAt: n * 1000,
          updatedByUserId: world.userA,
        }),
      );
    return { ids, customerId };
  });
  return { world, warehouseId, ids, customerId };
}

async function list(
  world: ConvexTenantWorld,
  warehouseId: Id<"warehouses">,
  filter: "ALL" | "UNMAPPED" | "SHIPPED",
  search?: string,
): Promise<Row[]> {
  const page = value(
    await call(world, jobScans.listJobScans, {
      warehouseId,
      filter,
      pageSize: 50,
      ...(search ? { search } : {}),
    }),
  );
  return page["items"] as Row[];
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
    const { world, warehouseId, ids, customerId } = await setup();
    const [first, second, third] = ids as [ScanId, ScanId, ScanId];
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
    expect(value(shipped)).toMatchObject({ written: true, replayed: false });

    expect((await list(world, warehouseId, "ALL")).map((r) => r.id)).toEqual([
      first,
    ]);
    expect(
      (await list(world, warehouseId, "UNMAPPED")).map((r) => r.id),
    ).toEqual([first]);
    const shippedRows = await list(world, warehouseId, "SHIPPED");
    expect(shippedRows.map((r) => r.id).sort()).toEqual([second, third].sort());
    expect(shippedRows[0]).toMatchObject({
      shippedAt: expect.any(Number),
      shipmentRef: "DN-0042",
    });
    // Text search hides shipped jobs too, unless Shipped is chosen.
    expect(await list(world, warehouseId, "ALL", "SHIP-PRODUCT-2")).toEqual([]);
    expect(
      (await list(world, warehouseId, "SHIPPED", "SHIP-PRODUCT-2")).map(
        (r) => r.id,
      ),
    ).toEqual([second]);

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
    const { world, warehouseId, ids } = await setup();
    const [first] = ids as [ScanId];
    const args = {
      warehouseId,
      requestId: "ship-replay",
      ids: [first],
      expectedVersions: [{ id: first, version: 1 }],
    };
    expect(
      value(await call(world, jobShipments.shipJobScans, args)),
    ).toMatchObject({ written: true, replayed: false });
    const after = await world.t.run((ctx) => ctx.db.get(first));
    expect(
      value(await call(world, jobShipments.shipJobScans, args)),
    ).toMatchObject({ written: true, replayed: true, documentId: first });
    expect(await world.t.run((ctx) => ctx.db.get(first))).toEqual(after);
    refused(
      await call(world, jobShipments.shipJobScans, {
        ...args,
        shipmentRef: "DN-OTHER",
      }),
      "REQUEST_ARGUMENT_CONFLICT",
    );
    refused(
      await call(world, jobShipments.shipJobScans, {
        ...args,
        requestId: "ship-again-stale",
      }),
      "STALE_REVISION",
    );
    refused(
      await call(world, jobShipments.shipJobScans, {
        ...args,
        requestId: "ship-again",
        expectedVersions: [{ id: first, version: 2 }],
      }),
      "ALREADY_SHIPPED",
    );
    refused(
      await call(world, jobShipments.shipJobScans, {
        ...args,
        requestId: "ship-long-ref",
        shipmentRef: "x".repeat(101),
      }),
      "FIELD_TOO_LONG",
    );
  });

  it("returns shipped jobs to stock for 24 hours, enforced on the server", async () => {
    const { world, warehouseId, ids } = await setup();
    const [first, second] = ids as [ScanId, ScanId];
    value(
      await call(world, jobShipments.shipJobScans, {
        warehouseId,
        requestId: "ship-for-return",
        ids: [first, second],
        expectedVersions: await versions(world, [first, second]),
      }),
    );
    refused(
      await call(world, jobShipments.returnJobScansToStock, {
        warehouseId,
        requestId: "return-in-stock",
        ids: [ids[2]],
        expectedVersions: await versions(world, [ids[2]!]),
      }),
      "NOT_SHIPPED",
    );
    // `second` left a moment over 24 hours ago.
    await world.t.run((ctx) =>
      ctx.db.patch(second, {
        shippedAt: Date.now() - RETURN_TO_STOCK_WINDOW_MS - 1,
      }),
    );
    refused(
      await call(world, jobShipments.returnJobScansToStock, {
        warehouseId,
        requestId: "return-late",
        ids: [first, second],
        expectedVersions: await versions(world, [first, second]),
      }),
      "RETURN_WINDOW_CLOSED",
    );
    expect(await world.t.run((ctx) => ctx.db.get(first))).toMatchObject({
      shippedAt: expect.any(Number),
    });

    expect(
      value(
        await call(world, jobShipments.returnJobScansToStock, {
          warehouseId,
          requestId: "return-in-time",
          ids: [first],
          expectedVersions: await versions(world, [first]),
        }),
      ),
    ).toMatchObject({ written: true });
    const returned = await world.t.run((ctx) => ctx.db.get(first));
    expect(returned).toMatchObject({ version: 3 });
    expect(returned).not.toHaveProperty("shippedAt");
    expect(returned).not.toHaveProperty("shippedByUserId");
    expect(
      (await list(world, warehouseId, "ALL")).map((r) => r.id).sort(),
    ).toEqual([first, ids[2]].sort());
    expect(
      (await list(world, warehouseId, "SHIPPED")).map((r) => r.id),
    ).toEqual([second]);
  });

  it("refuses to delete a shipped job until it returns to stock", async () => {
    const { world, warehouseId, ids } = await setup();
    const [first, second] = ids as [ScanId, ScanId];
    value(
      await call(world, jobShipments.shipJobScans, {
        warehouseId,
        requestId: "ship-before-delete",
        ids: [first],
        expectedVersions: [{ id: first, version: 1 }],
      }),
    );
    refused(
      await call(world, jobScans.deleteJobScans, {
        warehouseId,
        requestId: "delete-shipped",
        ids: [first, second],
        expectedVersions: await versions(world, [first, second]),
      }),
      "SHIPPED_RECORD",
    );
    expect(await world.t.run((ctx) => ctx.db.get(first))).not.toBeNull();
    expect(await world.t.run((ctx) => ctx.db.get(second))).not.toBeNull();
    value(
      await call(world, jobShipments.returnJobScansToStock, {
        warehouseId,
        requestId: "return-before-delete",
        ids: [first],
        expectedVersions: [{ id: first, version: 2 }],
      }),
    );
    expect(
      value(
        await call(world, jobScans.deleteJobScans, {
          warehouseId,
          requestId: "delete-returned",
          ids: [first],
          expectedVersions: [{ id: first, version: 3 }],
        }),
      ),
    ).toMatchObject({ written: true });
  });

  it("keeps search rows in step with shipped status", async () => {
    const { world, warehouseId, ids } = await setup();
    const [first] = ids as [ScanId];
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
    value(
      await call(world, jobShipments.shipJobScans, {
        warehouseId,
        requestId: "ship-indexed",
        ids: [first],
        expectedVersions: [{ id: first, version: 1 }],
      }),
    );
    expect(await searchRow()).toMatchObject({ shippedAt: expect.any(Number) });
    // The indexed search path proposes candidates from these rows.
    expect(await list(world, warehouseId, "ALL", "SHIP-PRODUCT-1")).toEqual([]);
    expect(
      (await list(world, warehouseId, "SHIPPED", "SHIP-PRODUCT-1")).map(
        (r) => r.id,
      ),
    ).toEqual([first]);
    value(
      await call(world, jobShipments.returnJobScansToStock, {
        warehouseId,
        requestId: "return-indexed",
        ids: [first],
        expectedVersions: [{ id: first, version: 2 }],
      }),
    );
    const after = await searchRow();
    expect(after).not.toHaveProperty("shippedAt");
    // In-stock digests are unchanged, so no backfill re-indexes them.
    expect(after?.sourceHash).toBe(before?.sourceHash);
    expect(
      (await list(world, warehouseId, "ALL", "SHIP-PRODUCT-1")).map(
        (r) => r.id,
      ),
    ).toEqual([first]);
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
    const [first] = ids as [ScanId];
    const args = {
      warehouseId,
      requestId: "ship-denied",
      ids: [first],
      expectedVersions: [{ id: first, version: 1 }],
    };
    expect(await call(world, jobShipments.shipJobScans, args)).toMatchObject({
      ok: false,
    });
    expect(
      await call(world, jobShipments.returnJobScansToStock, {
        ...args,
        requestId: "return-denied",
      }),
    ).toMatchObject({ ok: false });
    expect(await world.t.run((ctx) => ctx.db.get(first))).toMatchObject({
      version: 1,
    });
    expect(await world.t.run((ctx) => ctx.db.get(first))).not.toHaveProperty(
      "shippedAt",
    );
  });
});
