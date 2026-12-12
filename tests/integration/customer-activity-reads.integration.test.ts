import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { listCustomerActivitySummaries } from "../../convex/customers/linking";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTestModuleMap,
} from "../fixtures/convex-tenant-world";
import { measured } from "../fixtures/query-read-stats";

const MODULES: ConvexTestModuleMap = {
  "../convex/customers/linking.ts": () =>
    import("../../convex/customers/linking"),
  "../convex/customers/writes.ts": () =>
    import("../../convex/customers/writes"),
  "../convex/finishedGoods/jobScans.ts": () =>
    import("../../convex/finishedGoods/jobScans"),
};

type Outcome<T> = { ok: true; value: T } | { ok: false };
function allowed<T>(outcome: Outcome<T>): T {
  if (!outcome.ok)
    throw new Error(
      `Expected allowed tenant outcome: ${JSON.stringify(outcome)}`,
    );
  return outcome.value;
}
type Summaries = {
  canViewWarehouseData: boolean;
  summaries: {
    customerId: Id<"customers">;
    linkedProductCount: number;
    latestJob?: { factoryOrder: string; createdAt: number };
  }[];
};

async function setup() {
  const world = await createConvexTenantWorld(MODULES);
  await seedConvexAuthorization(world, {
    roleA: "ORG_ADMIN",
    roleB: "ORG_ADMIN",
  });
  const actorA = world.t.withIdentity({
    subject: "user_fixture_a",
    org_id: "org_fixture_a",
  });
  const { t, orgA, userA } = world;

  const createCustomer = async (name: string, requestId: string) => {
    const res = allowed(
      await actorA.mutation(api.customers.writes.createCustomer, {
        requestId,
        name,
      }),
    ) as { ok: boolean; customerId?: string; code?: string };
    if (!res.ok) throw new Error(res.code);
    return res.customerId as Id<"customers">;
  };

  const insertWarehouses = (count: number, status: "ACTIVE" | "INACTIVE") =>
    t.run(async (ctx) => {
      const ids: Id<"warehouses">[] = [];
      for (let i = 0; i < count; i += 1) {
        ids.push(
          await ctx.db.insert("warehouses", {
            orgId: orgA,
            code: `${status}-${String(i).padStart(4, "0")}`,
            name: `Warehouse ${status} ${i}`,
            status,
          }),
        );
      }
      return ids;
    });

  const insertScans = (
    rows: readonly {
      warehouseId: Id<"warehouses">;
      customerId: Id<"customers">;
      factoryOrder: string;
      createdAt: number;
      voided?: true;
    }[],
  ) =>
    t.run(async (ctx) => {
      const ids: Id<"finishedGoodsJobScans">[] = [];
      for (const row of rows) {
        ids.push(
          await ctx.db.insert("finishedGoodsJobScans", {
            orgId: orgA,
            warehouseId: row.warehouseId,
            factoryOrder: row.factoryOrder,
            productBarcodeText: `BC-${row.factoryOrder}`,
            customer: "Activity Buyer",
            customerId: row.customerId,
            customerLinkSource: "MANUAL",
            locationText: "DOCK-1",
            mapped: false,
            source: "AI",
            version: 1,
            ...(row.voided ? { voided: true as const } : {}),
            createdAt: row.createdAt,
            createdByUserId: userA,
            updatedAt: row.createdAt,
            updatedByUserId: userA,
          }),
        );
      }
      return ids;
    });

  /** Extend the fixture actor's orgA warehouse scope (it starts at alpha). */
  const grantActorWarehouses = (warehouseIds: readonly Id<"warehouses">[]) =>
    t.run(async (ctx) => {
      const memberships = await ctx.db
        .query("memberships")
        .filter((q) =>
          q.and(q.eq(q.field("orgId"), orgA), q.eq(q.field("userId"), userA)),
        )
        .collect();
      for (const membership of memberships) {
        if (membership.scopeMode !== "WAREHOUSE_SCOPED") continue;
        for (const warehouseId of warehouseIds) {
          await ctx.db.insert("membershipWarehouses", {
            orgId: orgA,
            membershipId: membership._id,
            warehouseId,
          });
        }
      }
    });

  return {
    ...world,
    actorA,
    createCustomer,
    insertWarehouses,
    insertScans,
    grantActorWarehouses,
  };
}

describe("customer activity reads stay truthful at high cardinality", () => {
  it("counts an in-scope warehouse that sorts after 100+ out-of-scope activity rows", async () => {
    const world = await setup();
    const { t, orgA, warehouses } = world;
    const customerId = await world.createCustomer("Wide Buyer", "wide-1");
    const inactive = await world.insertWarehouses(150, "INACTIVE");
    const [scanId] = await world.insertScans([
      {
        warehouseId: warehouses.alphaA,
        customerId,
        factoryOrder: "FO-WIDE",
        createdAt: 5_000,
      },
    ]);

    // Make the LAST activity row in index order the only in-scope one, so a
    // read that stops at 100 rows before applying scope would report zero.
    const lastWarehouseId = await t.run(async (ctx) => {
      for (const warehouseId of inactive) {
        await ctx.db.insert("customerWarehouseActivity", {
          orgId: orgA,
          warehouseId,
          customerId,
          linkedProductCount: 1,
        });
      }
      const [last] = await ctx.db
        .query("customerWarehouseActivity")
        .withIndex("by_orgId_customerId_warehouseId", (q) =>
          q.eq("orgId", orgA).eq("customerId", customerId),
        )
        .order("desc")
        .take(1);
      await ctx.db.patch("warehouses", last!.warehouseId, {
        status: "ACTIVE",
      });
      await ctx.db.patch("customerWarehouseActivity", last!._id, {
        linkedProductCount: 7,
        latestJobScanId: scanId,
        latestJobFactoryOrder: "FO-WIDE",
        latestJobCreatedAt: 5_000,
      });
      return last!.warehouseId;
    });
    expect(inactive).toContain(lastWarehouseId);
    await world.grantActorWarehouses([lastWarehouseId]);

    const run = await measured<Summaries>(
      world,
      listCustomerActivitySummaries,
      { customerIds: [customerId] },
    );
    const value = run.value;
    expect(value.summaries).toEqual([
      {
        customerId,
        linkedProductCount: 7,
        latestJob: {
          jobScanId: scanId,
          factoryOrder: "FO-WIDE",
          createdAt: 5_000,
          warehouseId: lastWarehouseId,
        },
      },
    ]);
    // Every row is read in bounded batches; each continuation re-reads only
    // its inclusive boundary row (10-row first slice, then 100-row batches).
    expect(run.stats.rangeDocs.customerWarehouseActivity).toBe(152);
    expect(run.stats.ranges.customerWarehouseActivity).toBe(3);
  });

  it("omits a customer whose activity exceeds the request budget instead of reporting zero", async () => {
    const world = await setup();
    const { t, orgA, warehouses } = world;
    const busyA = await world.createCustomer("Busy A", "busy-a");
    const busyB = await world.createCustomer("Busy B", "busy-b");
    const quiet = await world.createCustomer("Quiet", "quiet");
    const inactive = await world.insertWarehouses(1_100, "INACTIVE");
    await t.run(async (ctx) => {
      for (const customerId of [busyA, busyB]) {
        for (const warehouseId of [warehouses.alphaA, ...inactive]) {
          await ctx.db.insert("customerWarehouseActivity", {
            orgId: orgA,
            warehouseId,
            customerId,
            linkedProductCount: warehouseId === warehouses.alphaA ? 4 : 1,
          });
        }
      }
    });

    const run = await measured<Summaries>(
      world,
      listCustomerActivitySummaries,
      { customerIds: [busyA, busyB, quiet] },
    );
    const { summaries } = run.value;
    // Busy A fits the budget and is exact; Busy B is unknown (omitted, so the
    // list shows a dash), never a misleading zero; Quiet is an exact zero.
    expect(summaries).toEqual([
      { customerId: busyA, linkedProductCount: 4 },
      { customerId: quiet, linkedProductCount: 0 },
    ]);
    expect(run.stats.rangeDocs.customerWarehouseActivity).toBeLessThanOrEqual(
      2_000,
    );
  });

  it("keeps a populated 100-customer summary page within one bounded range per customer", async () => {
    const world = await setup();
    const { t, orgA, warehouses } = world;
    const customerIds: Id<"customers">[] = [];
    for (let i = 0; i < 100; i += 1) {
      customerIds.push(
        await world.createCustomer(`Page Buyer ${i}`, `pb-${i}`),
      );
    }
    await t.run(async (ctx) => {
      for (const customerId of customerIds) {
        for (const warehouseId of [
          warehouses.alphaA,
          warehouses.bravoA,
          warehouses.charlieA,
        ]) {
          await ctx.db.insert("customerWarehouseActivity", {
            orgId: orgA,
            warehouseId,
            customerId,
            linkedProductCount: 2,
          });
        }
      }
    });
    await world.grantActorWarehouses([warehouses.bravoA, warehouses.charlieA]);
    const run = await measured<Summaries>(
      world,
      listCustomerActivitySummaries,
      { customerIds },
    );
    const { summaries } = run.value;
    expect(summaries).toHaveLength(100);
    expect(summaries.every((s) => s.linkedProductCount === 6)).toBe(true);
    expect(run.stats.rangeDocs.customerWarehouseActivity).toBe(300);
    expect(run.stats.ranges.customerWarehouseActivity).toBe(100);
    expect(run.stats.rangeDocs.finishedGoodsJobScans ?? 0).toBe(0);
    expect(run.stats.rangeDocs.finishedGoodsProducts ?? 0).toBe(0);
  });

  it("never lets newer voided scans hide the latest live job in refresh", async () => {
    const world = await setup();
    const { t, warehouses, actorA } = world;
    const alpha = warehouses.alphaA;
    const customerId = await world.createCustomer("Void Buyer", "void-1");
    const [liveId, newerId] = await world.insertScans([
      {
        warehouseId: alpha,
        customerId,
        factoryOrder: "FO-LIVE",
        createdAt: 1_000,
      },
      {
        warehouseId: alpha,
        customerId,
        factoryOrder: "FO-NEWER",
        createdAt: 2_000,
      },
    ]);
    await world.insertScans(
      Array.from({ length: 30 }, (_, i) => ({
        warehouseId: alpha,
        customerId,
        factoryOrder: `FO-VOID-${i}`,
        createdAt: 3_000 + i,
        voided: true as const,
      })),
    );
    await t.run(async (ctx) => {
      await ctx.db.insert("customerWarehouseActivity", {
        orgId: world.orgA,
        warehouseId: alpha,
        customerId,
        linkedProductCount: 0,
        latestJobScanId: newerId!,
        latestJobFactoryOrder: "FO-NEWER",
        latestJobCreatedAt: 2_000,
      });
    });

    // Deleting the newest live scan recomputes the latest job.
    allowed(
      await actorA.mutation(api.finishedGoods.jobScans.deleteJobScans, {
        warehouseId: alpha,
        requestId: "void-delete-newer",
        expectedVersions: [{ id: newerId!, version: 1 }],
        ids: [newerId!],
      }),
    );
    const activityRow = await t.run((ctx) =>
      ctx.db
        .query("customerWarehouseActivity")
        .withIndex("by_orgId_customerId_warehouseId", (q) =>
          q
            .eq("orgId", world.orgA)
            .eq("customerId", customerId)
            .eq("warehouseId", alpha),
        )
        .unique(),
    );
    expect(activityRow).toMatchObject({
      latestJobScanId: liveId,
      latestJobFactoryOrder: "FO-LIVE",
      latestJobCreatedAt: 1_000,
    });
  });
});
