import { type FunctionReference, type FunctionReturnType } from "convex/server";
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  getCustomerPendingReview,
  getCustomerWorkspace,
  listCustomerWorkspaceProducts,
} from "../../convex/customers/workspace";
import {
  addStats,
  emptyStats,
  measured,
  rerunsOn,
} from "../fixtures/query-read-stats";
import { PRODUCT_SUMMARY_VERSION } from "../../convex/lib/finishedGoodsSummary";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTestModuleMap,
} from "../fixtures/convex-tenant-world";

const MODULES: ConvexTestModuleMap = {
  "../convex/customers/catalogue.ts": () =>
    import("../../convex/customers/catalogue"),
  "../convex/customers/linking.ts": () =>
    import("../../convex/customers/linking"),
  "../convex/customers/workspace.ts": () =>
    import("../../convex/customers/workspace"),
  "../convex/customers/writes.ts": () =>
    import("../../convex/customers/writes"),
  "../convex/finishedGoods/jobScans.ts": () =>
    import("../../convex/finishedGoods/jobScans"),
  "../convex/finishedGoods/jobShipments.ts": () =>
    import("../../convex/finishedGoods/jobShipments"),
};
const workspace = api.customers.workspace;

type Outcome<T> = { ok: true; value: T } | { ok: false };
function allowed<T>(outcome: Outcome<T>): T {
  if (!outcome.ok)
    throw new Error(
      `Expected allowed tenant outcome: ${JSON.stringify(outcome)}`,
    );
  return outcome.value;
}
/** Registered queries return a tenant outcome; tests read its allowed value. */
type Value<Ref extends FunctionReference<"query">> = NonNullable<
  Extract<FunctionReturnType<Ref>, { ok: true }>["value"]
>;
type Workspace = Value<typeof workspace.getCustomerWorkspace>;
type PendingReview = Value<typeof workspace.getCustomerPendingReview>;
type JobsPage = Value<typeof workspace.listCustomerWorkspaceJobs>;
type ProductsPage = Value<typeof workspace.listCustomerWorkspaceProducts>;

async function setup() {
  const world = await createConvexTenantWorld(MODULES);
  await seedConvexAuthorization(world, {
    roleA: "ORG_ADMIN",
    roleB: "ORG_ADMIN",
  });
  const { t, orgA, userA, warehouses } = world;
  const actorA = world.t.withIdentity({
    subject: "user_fixture_a",
    org_id: "org_fixture_a",
  });
  const actorB = world.t.withIdentity({
    subject: "user_fixture_a",
    org_id: "org_fixture_b",
  });
  const { alphaA: alpha, bravoA: bravo, charlieA: charlie } = warehouses;

  const created = allowed(
    await actorA.mutation(api.customers.writes.createCustomer, {
      requestId: "workspace-buyer",
      name: "Workspace Buyer",
      taxId: "0105553012341",
      deliveryAddress: { label: "Bang Phli gate 3", province: "Bangkok" },
      notes: "Mon-Sat 08:00-16:00. Show the job number at receiving.",
    }),
  ) as { ok: boolean; customerId?: Id<"customers"> };
  const customerId = created.customerId!;

  // The fixture actor is scoped to alpha; add bravo. Charlie stays forbidden.
  await t.run(async (ctx) => {
    const memberships = await ctx.db
      .query("memberships")
      .filter((q) =>
        q.and(q.eq(q.field("orgId"), orgA), q.eq(q.field("userId"), userA)),
      )
      .collect();
    for (const membership of memberships)
      await ctx.db.insert("membershipWarehouses", {
        orgId: orgA,
        membershipId: membership._id,
        warehouseId: bravo,
      });
  });

  const stamps = (at: number) => ({
    createdAt: at,
    createdByUserId: userA,
    updatedAt: at,
    updatedByUserId: userA,
  });
  const scans = await t.run(async (ctx) => {
    const insert = (
      warehouseId: Id<"warehouses">,
      factoryOrder: string,
      createdAt: number,
      extra: { mapped?: boolean; voided?: true; locationCode?: string } = {},
    ) =>
      ctx.db.insert("finishedGoodsJobScans", {
        orgId: orgA,
        warehouseId,
        factoryOrder,
        productBarcodeText: `BC-${factoryOrder}`,
        partName: `Part ${factoryOrder}`,
        customer: "Workspace Buyer",
        customerId,
        customerLinkSource: "AUTO",
        locationText: extra.locationCode ?? "DOCK",
        mapped: extra.mapped ?? false,
        ...(extra.locationCode ? { locationCode: extra.locationCode } : {}),
        ...(extra.voided ? { voided: true as const } : {}),
        source: "AI",
        version: 1,
        ...stamps(createdAt),
      });
    return {
      alphaOld: await insert(alpha, "FO-A1", 1_000),
      alphaMapped: await insert(alpha, "FO-A2", 2_000, {
        mapped: true,
        locationCode: "A-02-04",
      }),
      alphaNew: await insert(alpha, "FO-A3", 4_000),
      alphaVoided: await insert(alpha, "FO-AV", 9_000, { voided: true }),
      bravoMapped: await insert(bravo, "FO-B1", 3_000, {
        mapped: true,
        locationCode: "B-04-02",
      }),
      charlieHidden: await insert(charlie, "FO-C1", 8_000),
    };
  });

  const products = await t.run(async (ctx) => {
    const insert = (warehouseId: Id<"warehouses">, sku: string) =>
      ctx.db.insert("finishedGoodsProducts", {
        orgId: orgA,
        warehouseId,
        sku,
        name: `Product ${sku}`,
        unit: "BOX",
        storageFormat: "PALLET",
        storageCondition: "AMBIENT",
        customerId,
        customerLinkSource: "MANUAL",
        status: "ACTIVE",
        ...stamps(1),
      });
    return {
      boxes: await insert(alpha, "BX-42"),
      inserts: await insert(alpha, "IN-12"),
      hidden: await insert(charlie, "HID-1"),
    };
  });

  // Activity rows as the live writers maintain them.
  await t.run(async (ctx) => {
    const activity = (
      warehouseId: Id<"warehouses">,
      linkedProductCount: number,
      latest: Id<"finishedGoodsJobScans">,
      factoryOrder: string,
      createdAt: number,
    ) =>
      ctx.db.insert("customerWarehouseActivity", {
        orgId: orgA,
        warehouseId,
        customerId,
        linkedProductCount,
        latestJobScanId: latest,
        latestJobFactoryOrder: factoryOrder,
        latestJobCreatedAt: createdAt,
      });
    await activity(alpha, 2, scans.alphaNew, "FO-A3", 4_000);
    await activity(bravo, 0, scans.bravoMapped, "FO-B1", 3_000);
    await activity(charlie, 1, scans.charlieHidden, "FO-C1", 8_000);

    // Alpha's product summaries are ready: 3 + 2 stored pallets.
    await ctx.db.insert("finishedGoodsSummaryReadiness", {
      orgId: orgA,
      warehouseId: alpha,
      version: PRODUCT_SUMMARY_VERSION,
      ready: true,
    });
    for (const [productId, stored] of [
      [products.boxes, 3],
      [products.inserts, 2],
    ] as const)
      await ctx.db.insert("finishedGoodsProductSummaries", {
        orgId: orgA,
        warehouseId: alpha,
        productId,
        count: stored,
        quantityMinor: stored * 100_000,
        formatCounts: { PALLET: stored, BOX: 0, OTHER: 0, INHERITED: 0 },
        stored,
        awaitingMeasurement: 0,
        awaitingStorage: 0,
        moving: 0,
        version: PRODUCT_SUMMARY_VERSION,
      });
  });

  /** A warehouse-scoped member with exactly these permissions. */
  const member = async (
    key: string,
    permissionCodes: readonly string[],
    warehouseIds: readonly Id<"warehouses">[],
  ) => {
    await t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", {
        clerkUserId: `user_${key}`,
        displayName: key,
        status: "ACTIVE",
      });
      const roleId = await ctx.db.insert("roles", {
        orgId: orgA,
        key: key.toUpperCase(),
        name: key,
        status: "ACTIVE",
        seeded: false,
      });
      for (const permissionCode of permissionCodes)
        await ctx.db.insert("rolePermissions", {
          orgId: orgA,
          roleId,
          permissionCode,
        });
      const membershipId = await ctx.db.insert("memberships", {
        orgId: orgA,
        userId,
        clerkMembershipId: `mem_${key}`,
        status: "ACTIVE",
        scopeMode: "WAREHOUSE_SCOPED",
        effectiveFrom: 0,
      });
      for (const warehouseId of warehouseIds)
        await ctx.db.insert("membershipWarehouses", {
          orgId: orgA,
          membershipId,
          warehouseId,
        });
      await ctx.db.insert("membershipRoles", {
        orgId: orgA,
        membershipId,
        roleId,
        grantedAt: 0,
      });
    });
    return t.withIdentity({ subject: `user_${key}`, org_id: "org_fixture_a" });
  };

  return {
    ...world,
    actorA,
    actorB,
    customerId,
    scans,
    products,
    alpha,
    bravo,
    charlie,
    stamps,
    member,
  };
}

describe("customer workspace reads", () => {
  it("rolls up only permitted warehouses and hides the customer from other organizations", async () => {
    const world = await setup();
    const value = allowed(
      await world.actorA.query(workspace.getCustomerWorkspace, {
        customerId: world.customerId,
      }),
    ) as Workspace;

    expect(value.access).toEqual({
      canManage: true,
      canViewWarehouseData: true,
      canReview: true,
      canScan: true,
    });
    expect(value.warehouses.map(({ warehouseId }) => warehouseId)).toEqual([
      world.alpha,
      world.bravo,
    ]);
    expect(value.scopeAvailable).toBe(true);
    expect(value.rollup).toEqual({
      linkedJobs: { count: 4, complete: true },
      linkedProducts: { count: 2, complete: true },
      storedPallets: { count: 5, complete: true },
      unmappedJobs: { count: 2, complete: true },
      pendingReview: { names: 0, scans: 0, complete: true },
    });
    expect(value.latestJobs.map((job) => job.factoryOrder)).toEqual([
      "FO-A3",
      "FO-B1",
      "FO-A2",
    ]);
    expect(value.latestJobs[2]).toMatchObject({
      productCode: "BC-FO-A2",
      partName: "Part FO-A2",
      warehouseName: "Warehouse ALPHA",
      source: "AI",
      mapped: true,
      locationCode: "A-02-04",
    });
    expect(JSON.stringify(value)).not.toContain("FO-C1");

    expect(
      allowed(
        await world.actorB.query(workspace.getCustomerWorkspace, {
          customerId: world.customerId,
        }),
      ),
    ).toBeNull();
    expect(
      allowed(
        await world.actorB.query(workspace.listCustomerWorkspaceJobs, {
          customerId: world.customerId,
        }),
      ),
    ).toBeNull();
  });

  it("scopes the rollup to one warehouse and reports a forbidden warehouse as unavailable", async () => {
    const world = await setup();
    const bravo = allowed(
      await world.actorA.query(workspace.getCustomerWorkspace, {
        customerId: world.customerId,
        warehouseId: world.bravo,
      }),
    ) as Workspace;
    expect(bravo.rollup).toMatchObject({
      linkedJobs: { count: 1, complete: true },
      linkedProducts: { count: 0, complete: true },
      storedPallets: { count: 0, complete: true },
      unmappedJobs: { count: 0, complete: true },
    });
    expect(bravo.latestJobs.map((job) => job.factoryOrder)).toEqual(["FO-B1"]);

    const forbidden = allowed(
      await world.actorA.query(workspace.getCustomerWorkspace, {
        customerId: world.customerId,
        warehouseId: world.charlie,
      }),
    ) as Workspace;
    expect(forbidden.scopeAvailable).toBe(false);
    expect(forbidden.rollup).toBeUndefined();
    expect(forbidden.latestJobs).toEqual([]);
    expect(forbidden.warehouses).toHaveLength(2);
  });

  it.each([24, 124])(
    "finds the newest job and counts linked products beyond the selector across %i additional warehouses",
    async (extraWarehouses) => {
      const world = await setup();
      const lastWarehouse = await world.t.run(async (ctx) => {
        const membership = await ctx.db
          .query("memberships")
          .filter((q) =>
            q.and(
              q.eq(q.field("orgId"), world.orgA),
              q.eq(q.field("userId"), world.userA),
            ),
          )
          .unique();
        await ctx.db.patch(membership!._id, { scopeMode: "ORG_WIDE" });
        for (let i = 0; i < extraWarehouses; i++) {
          const warehouseId = await ctx.db.insert("warehouses", {
            orgId: world.orgA,
            code: `WH-${i}`,
            name: `Warehouse ${i}`,
            status: "ACTIVE",
          });
          await ctx.db.insert("customerWarehouseActivity", {
            orgId: world.orgA,
            customerId: world.customerId,
            warehouseId,
            linkedProductCount: 0,
          });
        }
        const row = await ctx.db
          .query("customerWarehouseActivity")
          .withIndex("by_orgId_customerId_warehouseId", (q) =>
            q.eq("orgId", world.orgA).eq("customerId", world.customerId),
          )
          .order("desc")
          .first();
        const warehouseId = row!.warehouseId;
        const scanId = await ctx.db.insert("finishedGoodsJobScans", {
          orgId: world.orgA,
          warehouseId,
          customerId: world.customerId,
          factoryOrder: "LAST-WH",
          mapped: false,
          productBarcodeText: "LAST",
          locationText: "DOCK",
          source: "MANUAL",
          version: 1,
          ...world.stamps(10000),
        });
        await ctx.db.patch(row!._id, {
          latestJobScanId: scanId,
          latestJobCreatedAt: 10000,
          latestJobFactoryOrder: "LAST-WH",
        });
        return warehouseId;
      });
      const read = async (warehouseId?: string) =>
        allowed(
          await world.actorA.query(workspace.getCustomerWorkspace, {
            customerId: world.customerId,
            ...(warehouseId ? { warehouseId } : {}),
          }),
        ) as Workspace;
      const all = await read();
      expect(all.warehousesComplete).toBe(false);
      let productTotal = all.rollup!.linkedProducts.count;
      const jobs = [...all.latestJobs];
      let cursor = all.overviewCursor;
      expect(Boolean(cursor)).toBe(extraWarehouses > 100);
      while (cursor) {
        const page = allowed(
          await world.actorA.query(workspace.continueCustomerOverview, {
            customerId: world.customerId,
            cursor,
          }),
        )!;
        productTotal += page.linkedProductCount;
        jobs.push(...page.latestJobs);
        cursor = page.nextCursor;
      }
      expect(productTotal).toBe(3);
      expect(
        jobs.sort((a, b) => b.createdAt - a.createdAt)[0]?.factoryOrder,
      ).toBe("LAST-WH");
      expect(all.rollup?.linkedJobs.complete).toBe(false);
      expect(all.rollup?.unmappedJobs.complete).toBe(false);
      expect(all.warehouses.map((w) => w.warehouseId)).not.toContain(
        lastWarehouse,
      );
      const selected = await read(lastWarehouse);
      expect(selected.warehouses.map((w) => w.warehouseId)).toContain(
        lastWarehouse,
      );
      expect(selected.rollup?.linkedJobs.complete).toBe(true);
      expect(selected.latestJobs[0]?.factoryOrder).toBe("LAST-WH");
      expect((await read("malformed")).scopeAvailable).toBe(false);

      const reviewArgs = {
        customerId: world.customerId,
        warehouseId: lastWarehouse,
      };
      const review = () =>
        world.actorA.query(workspace.getCustomerPendingReview, reviewArgs);
      expect(allowed(await review())).toEqual({
        names: 0,
        scans: 0,
        complete: true,
      });
      await world.t.run((ctx) =>
        ctx.db.insert("finishedGoodsJobScans", {
          orgId: world.orgA,
          warehouseId: lastWarehouse,
          factoryOrder: "PENDING-OUTSIDE-PREVIEW",
          productBarcodeText: "PENDING",
          customer: "Workspace Buyer",
          customerReviewPending: true,
          locationText: "DOCK",
          mapped: false,
          source: "AI",
          version: 1,
          ...world.stamps(11_000),
        }),
      );
      expect(allowed(await review())).toEqual({
        names: 1,
        scans: 1,
        complete: true,
      });
      const scoped = await world.member(
        "last_only",
        ["masterData.customer.read", "masterData.storageLayout.read"],
        [lastWarehouse],
      );
      const scopedAll = allowed(
        await scoped.query(workspace.getCustomerWorkspace, {
          customerId: world.customerId,
        }),
      ) as Workspace;
      expect(scopedAll.warehouses.map((w) => w.warehouseId)).toEqual([
        lastWarehouse,
      ]);
      expect(scopedAll.rollup?.linkedJobs.complete).toBe(true);
      expect(scopedAll.latestJobs[0]?.factoryOrder).toBe("LAST-WH");
    },
  );

  it("rejects a continuation from a different customer or a deleted activity row", async () => {
    const world = await setup();
    const other = allowed(
      await world.actorA.mutation(api.customers.writes.createCustomer, {
        name: "Another buyer",
        requestId: "different-workspace-buyer",
      }),
    );
    if (!other.ok) throw new Error("Unable to create the second customer");
    const cursor = await world.t.run(async (ctx) => {
      const row = await ctx.db
        .query("customerWarehouseActivity")
        .withIndex("by_orgId_customerId_warehouseId", (q) =>
          q
            .eq("orgId", world.orgA)
            .eq("customerId", world.customerId)
            .eq("warehouseId", world.alpha),
        )
        .unique();
      return row!._id;
    });
    const read = async (customerId: Id<"customers">) =>
      allowed(
        await world.actorA.query(workspace.continueCustomerOverview, {
          customerId,
          cursor,
        }),
      );
    const otherId = await world.t.run(async (ctx) =>
      ctx.db.normalizeId("customers", other.customerId),
    );
    expect(await read(otherId!)).toBeNull();
    await world.t.run((ctx) => ctx.db.delete(cursor));
    expect(await read(world.customerId)).toBeNull();
  });

  it("marks stored pallets incomplete when the first warehouse exactly consumes the product budget", async () => {
    const world = await setup();
    await world.t.run(async (ctx) => {
      for (let i = 2; i < 100; i++) {
        const warehouseId = i === 99 ? world.bravo : world.alpha;
        await ctx.db.insert("finishedGoodsProducts", {
          orgId: world.orgA,
          warehouseId,
          sku: `SKU-${i}`,
          name: `Product ${i}`,
          unit: "BOX",
          storageFormat: "PALLET",
          storageCondition: "AMBIENT",
          customerId: world.customerId,
          status: "ACTIVE",
          ...world.stamps(1),
        });
      }
      for (const [warehouseId, linkedProductCount] of [
        [world.alpha, 99],
        [world.bravo, 1],
      ] as const) {
        const row = await ctx.db
          .query("customerWarehouseActivity")
          .withIndex("by_orgId_customerId_warehouseId", (q) =>
            q
              .eq("orgId", world.orgA)
              .eq("customerId", world.customerId)
              .eq("warehouseId", warehouseId),
          )
          .unique();
        await ctx.db.patch(row!._id, { linkedProductCount });
      }
    });
    const all = allowed(
      await world.actorA.query(workspace.getCustomerWorkspace, {
        customerId: world.customerId,
      }),
    ) as Workspace;
    expect(all.rollup?.storedPallets).toEqual({ count: 5, complete: false });
    const alpha = allowed(
      await world.actorA.query(workspace.getCustomerWorkspace, {
        customerId: world.customerId,
        warehouseId: world.alpha,
      }),
    ) as Workspace;
    expect(alpha.rollup?.storedPallets).toEqual({ count: 5, complete: true });
  });

  it("loads the shell for non-overview sections without reading job, stock or review rows", async () => {
    const world = await setup();
    const { value, stats } = await measured<Workspace>(
      world,
      getCustomerWorkspace,
      { customerId: world.customerId, includeOverview: false },
    );
    expect(value.scopeAvailable).toBe(true);
    expect(value.warehouses).toHaveLength(2);
    expect(value.rollup).toBeUndefined();
    for (const table of [
      "finishedGoodsJobScans",
      "finishedGoodsProducts",
      "finishedGoodsProductSummaries",
      "finishedGoodsPallets",
    ]) {
      expect(stats.ranges[table] ?? 0).toBe(0);
      expect(stats.gets[table] ?? 0).toBe(0);
    }
  });

  it.each([1, 5, 20])(
    "separates reviewer read dependencies for %i permitted warehouses",
    async (warehouseCount) => {
      const world = await setup();
      const tickets = await world.t.run(async (ctx) => {
        const memberships = await ctx.db.query("memberships").collect();
        const membership = memberships.find(
          (row) => row.orgId === world.orgA && row.userId === world.userA,
        )!;
        const grants = await ctx.db.query("membershipWarehouses").collect();
        const permitted = [world.alpha];
        if (warehouseCount === 1) {
          await ctx.db.delete(
            grants.find(
              (row) =>
                row.membershipId === membership._id &&
                row.warehouseId === world.bravo,
            )!._id,
          );
        } else {
          permitted.push(world.bravo);
        }
        for (let i = permitted.length; i < warehouseCount; i++) {
          const warehouseId = await ctx.db.insert("warehouses", {
            orgId: world.orgA,
            code: `MEASURE-${i}`,
            name: `Warehouse ${i}`,
            status: "ACTIVE",
          });
          permitted.push(warehouseId);
          await ctx.db.insert("membershipWarehouses", {
            orgId: world.orgA,
            membershipId: membership._id,
            warehouseId,
          });
          await ctx.db.insert("customerWarehouseActivity", {
            orgId: world.orgA,
            customerId: world.customerId,
            warehouseId,
            linkedProductCount: 0,
          });
        }
        return Promise.all(
          permitted.map((warehouseId, i) =>
            ctx.db.insert("finishedGoodsJobScans", {
              orgId: world.orgA,
              warehouseId,
              factoryOrder: `PENDING-${i}`,
              productBarcodeText: "PENDING",
              customer: "Workspace Buyer",
              customerReviewPending: true,
              locationText: "DOCK",
              mapped: false,
              source: "AI",
              version: 1,
              ...world.stamps(5_000),
            }),
          ),
        );
      });
      const args = { customerId: world.customerId };
      const legacy = await measured<Workspace>(
        world,
        getCustomerWorkspace,
        args,
      );
      const readHeader = () =>
        measured<Workspace>(world, getCustomerWorkspace, {
          ...args,
          includePendingReview: false,
        });
      const header = await readHeader();
      const readBadge = () =>
        measured<PendingReview>(world, getCustomerPendingReview, args);
      const badge = await readBadge();
      expect(badge.value).toEqual({
        names: 1,
        scans: warehouseCount,
        complete: true,
      });
      expect(legacy.value.rollup?.pendingReview).toEqual(badge.value);
      expect(header.value).toEqual({
        ...legacy.value,
        rollup: { ...legacy.value.rollup, pendingReview: undefined },
      });

      const pendingRanges = (readSet: typeof badge.readSet) =>
        readSet.ranges.filter(
          (range) =>
            range.table === "finishedGoodsJobScans" &&
            range.bounds.some(
              (bound) => bound.field === "customerReviewPending",
            ),
        );
      expect(pendingRanges(legacy.readSet)).toHaveLength(warehouseCount * 2);
      expect(pendingRanges(header.readSet)).toHaveLength(0);
      expect(pendingRanges(badge.readSet)).toHaveLength(warehouseCount * 2);
      for (const table of [
        "customerWarehouseActivity",
        "finishedGoodsProducts",
        "finishedGoodsProductSummaries",
        "finishedGoodsSummaryReadiness",
      ]) {
        expect(badge.stats.ranges[table] ?? 0).toBe(0);
        expect(badge.stats.gets[table] ?? 0).toBe(0);
      }
      const split = emptyStats();
      addStats(split, header.stats);
      addStats(split, badge.stats);
      const total = (tableCounts: Record<string, number>) =>
        Object.values(tableCounts).reduce((sum, count) => sum + count, 0);
      const metrics = (stats: typeof split) => ({
        ranges: total(stats.ranges),
        docs: total(stats.rangeDocs),
        gets: total(stats.gets),
        bytes: total(stats.bytes),
      });
      console.info("Workspace reviewer reads", warehouseCount, {
        legacy: metrics(legacy.stats),
        header: metrics(header.stats),
        badge: metrics(badge.stats),
        split: metrics(split),
        legacyRanges: legacy.stats.ranges,
        headerRanges: header.stats.ranges,
        badgeRanges: badge.stats.ranges,
        badgeGets: badge.stats.gets,
        readSetEntries: [legacy, header, badge].map(({ readSet }) => [
          readSet.ranges.length,
          readSet.ids.size,
        ]),
      });

      const ticket = tickets[0]!;
      const edit = await world.t.run(async (ctx) => {
        const before = await ctx.db.get(ticket);
        await ctx.db.patch(ticket, { customer: "Unrelated Trading" });
        return {
          table: "finishedGoodsJobScans",
          id: ticket,
          before,
          after: await ctx.db.get(ticket),
        };
      });
      expect(rerunsOn(legacy.readSet, [edit])).toEqual([edit]);
      expect(rerunsOn(header.readSet, [edit])).toEqual([]);
      expect(rerunsOn(badge.readSet, [edit])).toEqual([edit]);
      expect((await readHeader()).value).toEqual(header.value);
      expect((await readBadge()).value).toEqual({
        names: warehouseCount === 1 ? 0 : 1,
        scans: warehouseCount - 1,
        complete: true,
      });

      const changes = await world.t.run(async (ctx) => {
        const scanId = world.scans.alphaNew;
        const beforeScan = await ctx.db.get(scanId);
        await ctx.db.patch(scanId, { mapped: true });
        const summary = await ctx.db
          .query("finishedGoodsProductSummaries")
          .filter((q) => q.eq(q.field("productId"), world.products.boxes))
          .unique();
        await ctx.db.patch(summary!._id, { stored: 4 });
        return [
          {
            table: "finishedGoodsJobScans",
            id: scanId,
            before: beforeScan,
            after: await ctx.db.get(scanId),
          },
          {
            table: "finishedGoodsProductSummaries",
            id: summary!._id,
            before: summary,
            after: await ctx.db.get(summary!._id),
          },
        ];
      });
      expect(rerunsOn(header.readSet, changes)).toEqual(changes);
      expect(rerunsOn(badge.readSet, changes)).toEqual([]);
      expect((await readHeader()).value.rollup).toMatchObject({
        storedPallets: { count: 6, complete: true },
        unmappedJobs: { count: 1, complete: true },
      });
    },
  );

  it("pages linked jobs by mapped and unmapped location within the warehouse scope", async () => {
    const world = await setup();
    const jobs = async (args: {
      filter?: "all" | "mapped" | "unmapped";
      warehouseId?: Id<"warehouses">;
    }) => {
      const orders: string[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 10; page += 1) {
        const value = allowed(
          await world.actorA.query(workspace.listCustomerWorkspaceJobs, {
            customerId: world.customerId,
            pageSize: 1,
            ...args,
            ...(cursor ? { cursor } : {}),
          }),
        ) as JobsPage;
        orders.push(...value.items.map((job) => job.factoryOrder));
        if (value.isDone) return orders;
        cursor = value.continueCursor;
      }
      throw new Error("jobs did not finish");
    };

    expect((await jobs({})).sort()).toEqual([
      "FO-A1",
      "FO-A2",
      "FO-A3",
      "FO-B1",
    ]);
    expect(await jobs({ filter: "unmapped" })).toEqual(["FO-A3", "FO-A1"]);
    expect((await jobs({ filter: "mapped" })).sort()).toEqual([
      "FO-A2",
      "FO-B1",
    ]);
    expect(await jobs({ filter: "mapped", warehouseId: world.bravo })).toEqual([
      "FO-B1",
    ]);
    expect(await jobs({ warehouseId: world.charlie })).toEqual([]);
  });

  it("keeps a voided job out of shipping, return to stock and every stock list", async () => {
    const world = await setup();
    const { actorA, alpha, scans } = world;
    const voided = scans.alphaVoided;
    const shipments = api.finishedGoods.jobShipments;
    const selection = (requestId: string) => ({
      warehouseId: alpha,
      requestId,
      ids: [voided],
      expectedVersions: [{ id: voided, version: 1 }],
    });
    const listed = async (
      filter: "ALL" | "UNMAPPED" | "SHIPPED",
      search?: string,
    ) =>
      (
        allowed(
          await actorA.query(api.finishedGoods.jobScans.listJobScans, {
            warehouseId: alpha,
            filter,
            pageSize: 50,
            ...(search ? { search } : {}),
          }),
        ) as { items: { factoryOrder: string }[] }
      ).items.map((item) => item.factoryOrder);

    // Customer activity already leaves FO-AV out; the stock lists match it.
    expect(await listed("ALL")).toEqual(["FO-A3", "FO-A2", "FO-A1"]);
    expect(await listed("UNMAPPED")).toEqual(["FO-A3", "FO-A1"]);
    expect(await listed("ALL", "FO-AV")).toEqual([]);
    expect(
      allowed(await actorA.mutation(shipments.shipJobScans, selection("v1"))),
    ).toMatchObject({ written: false, error: { code: "NOT_FOUND" } });

    // Even a voided row carrying a shipment never lists or returns.
    await world.t.run((ctx) =>
      ctx.db.patch(voided, { shippedAt: Date.now() - 1000 }),
    );
    expect(await listed("SHIPPED")).toEqual([]);
    expect(await listed("SHIPPED", "FO-AV")).toEqual([]);
    expect(
      allowed(
        await actorA.mutation(shipments.returnJobScansToStock, selection("v2")),
      ),
    ).toMatchObject({ written: false, error: { code: "NOT_FOUND" } });
    expect((await world.t.run((ctx) => ctx.db.get(voided)))!.version).toBe(1);
  });

  it("lists linked products with stored pallets, positions and zone labels", async () => {
    const world = await setup();
    const palletId = await world.t.run(async (ctx) => {
      const orgId = world.orgA;
      const warehouseId = world.alpha;
      const buildingId = await ctx.db.insert("storageBuildings", {
        orgId,
        warehouseId,
        code: "BLDG-A",
        name: "Building A",
        widthMm: 10000,
        depthMm: 10000,
        defaultFloorHeightMm: 3000,
        floorCount: 1,
        totalHeightMm: 3000,
        grossAreaSqMm: 100000000,
        reservedAreaSqMm: 0,
        usableAreaSqMm: 100000000,
        status: "ACTIVE",
        version: 1,
        ...world.stamps(1),
      });
      const floorId = await ctx.db.insert("storageFloors", {
        orgId,
        warehouseId,
        buildingId,
        floorNumber: 1,
        widthMm: 10000,
        depthMm: 10000,
        heightMm: 3000,
        grossAreaSqMm: 100000000,
        reservedAreaSqMm: 0,
        usableAreaSqMm: 100000000,
        version: 1,
        updatedAt: 1,
        updatedByUserId: world.userA,
      });
      const locationId = await ctx.db.insert("locations", {
        orgId,
        warehouseId,
        code: "BLDG-A-F01-Z01",
        locationType: "FLOOR_BLOCK",
        status: "ACTIVE",
      });
      const zoneId = await ctx.db.insert("storageZones", {
        orgId,
        warehouseId,
        buildingId,
        floorId,
        locationId,
        code: "BLDG-A-F01-Z01",
        label: "A-02",
        qrValue: `ISAS:LOCATION:1:${locationId}`,
        xMm: 1000,
        yMm: 2000,
        widthMm: 2000,
        depthMm: 2000,
        maxStackHeightMm: 3000,
        status: "ACTIVE",
        ...world.stamps(1),
      });
      const pallet = (code: string, status: "STORED" | "AWAITING_PLACEMENT") =>
        ctx.db.insert("finishedGoodsPallets", {
          orgId,
          warehouseId,
          productId: world.products.boxes,
          code,
          quantity: 100,
          status,
          ...world.stamps(1),
        });
      const stored = await pallet("PL-1", "STORED");
      await pallet("PL-2", "AWAITING_PLACEMENT");
      const placementId = await ctx.db.insert("finishedGoodsPlacements", {
        orgId,
        warehouseId,
        palletId: stored,
        buildingId,
        floorId,
        zoneId,
        locationId,
        positionCode: "A-02-04",
        qrValue: "A-02-04",
        xMm: 0,
        yMm: 0,
        zMm: 0,
        widthMm: 1000,
        depthMm: 1200,
        heightMm: 1400,
        rotation: 0,
        status: "STORED",
        ...world.stamps(1),
      });
      await ctx.db.patch(stored, { placementId });
      return stored;
    });

    const value = allowed(
      await world.actorA.query(workspace.listCustomerWorkspaceProducts, {
        customerId: world.customerId,
      }),
    ) as ProductsPage;
    expect(value.isDone).toBe(true);
    expect(value.items.map((product) => product.sku).sort()).toEqual([
      "BX-42",
      "IN-12",
    ]);
    const boxes = value.items.find((product) => product.sku === "BX-42")!;
    expect(boxes).toMatchObject({
      warehouseId: world.alpha,
      warehouseName: "Warehouse ALPHA",
      storedCount: 3,
      hasMorePallets: false,
      zones: ["A-02"],
      pallets: [
        {
          palletId,
          code: "PL-1",
          quantity: 100,
          positionCode: "A-02-04",
          zoneLabel: "A-02",
        },
      ],
    });

    const forbidden = allowed(
      await world.actorA.query(workspace.listCustomerWorkspaceProducts, {
        customerId: world.customerId,
        warehouseId: world.charlie,
      }),
    ) as ProductsPage;
    expect(forbidden.items).toEqual([]);
  });

  it("reads product preview counts without fetching pallets or placements", async () => {
    const world = await setup();
    const { value, stats } = await measured<ProductsPage>(
      world,
      listCustomerWorkspaceProducts,
      { customerId: world.customerId, pageSize: 5, includePallets: false },
    );
    expect(value.items.map((item) => item.storedCount).sort()).toEqual([2, 3]);
    expect(stats.ranges.finishedGoodsPallets ?? 0).toBe(0);
    expect(stats.gets.finishedGoodsPlacements ?? 0).toBe(0);
    expect(stats.gets.storageZones ?? 0).toBe(0);
  });

  it("only counts displayed review candidates when similar names exceed queue limits", async () => {
    const world = await setup();
    await world.t.run(async (ctx) => {
      for (const name of ["A Buyer First", "B Buyer Second", "C Buyer Third"]) {
        await ctx.db.insert("customers", {
          orgId: world.orgA,
          name,
          code: name,
          normalizedName: name.toLowerCase(),
          status: "ACTIVE",
          version: 1,
          ...world.stamps(1),
        });
      }
      await ctx.db.insert("finishedGoodsJobScans", {
        orgId: world.orgA,
        warehouseId: world.alpha,
        factoryOrder: "FO-REVIEW",
        productBarcodeText: "BOX",
        customer: "Buyer",
        locationText: "Dock",
        mapped: false,
        customerReviewPending: true,
        source: "MANUAL",
        version: 1,
        ...world.stamps(1),
      });
    });
    const queue = allowed(
      await world.actorA.query(api.customers.linking.listUnresolvedNames, {}),
    )!;
    const group = queue.groups.find((row) => row.displayName === "Buyer");
    expect(group?.candidates.map((c) => c.name)).toEqual([
      "A Buyer First",
      "B Buyer Second",
      "C Buyer Third",
    ]);
    const target = allowed(
      await world.actorA.query(workspace.getCustomerWorkspace, {
        customerId: world.customerId,
      }),
    ) as Workspace;
    expect(target.rollup?.pendingReview).toEqual({
      names: 0,
      scans: 0,
      complete: true,
    });
    const listed = allowed(
      await world.actorA.query(workspace.getCustomerWorkspace, {
        customerId: group!.candidates[0]!.customerId,
      }),
    ) as Workspace;
    expect(listed.rollup?.pendingReview).toEqual({
      names: 1,
      scans: 1,
      complete: true,
    });
  });

  it("counts names proposed for this customer only for members who may review them", async () => {
    const world = await setup();
    await world.t.run(async (ctx) => {
      for (const [factoryOrder, customer] of [
        ["FO-R1", "Workspace Buyer"],
        ["FO-R2", "WORKSPACE  buyer"],
        ["FO-R3", "Unrelated Trading"],
      ] as const)
        await ctx.db.insert("finishedGoodsJobScans", {
          orgId: world.orgA,
          warehouseId: world.alpha,
          factoryOrder,
          productBarcodeText: `BC-${factoryOrder}`,
          customer,
          customerReviewPending: true,
          locationText: "DOCK",
          mapped: false,
          source: "AI",
          version: 1,
          ...world.stamps(5_000),
        });
    });
    const manager = allowed(
      await world.actorA.query(workspace.getCustomerWorkspace, {
        customerId: world.customerId,
      }),
    ) as Workspace;
    expect(manager.rollup?.pendingReview).toEqual({
      names: 1,
      scans: 2,
      complete: true,
    });
    const otherScope = allowed(
      await world.actorA.query(workspace.getCustomerWorkspace, {
        customerId: world.customerId,
        warehouseId: world.bravo,
      }),
    ) as Workspace;
    expect(otherScope.rollup?.pendingReview).toEqual({
      names: 0,
      scans: 0,
      complete: true,
    });

    const readOnly = await world.member(
      "read_only",
      ["masterData.customer.read", "masterData.storageLayout.read"],
      [world.alpha],
    );
    const value = allowed(
      await readOnly.query(workspace.getCustomerWorkspace, {
        customerId: world.customerId,
      }),
    ) as Workspace;
    expect(value.access).toEqual({
      canManage: false,
      canViewWarehouseData: true,
      canReview: false,
      canScan: false,
    });
    expect(value.rollup).toBeDefined();
    expect(value.rollup?.pendingReview).toBeUndefined();

    const customer = allowed(
      await readOnly.query(api.customers.catalogue.getCustomer, {
        customerId: world.customerId,
      }),
    ) as Record<string, unknown>;
    expect(customer).toMatchObject({
      name: "Workspace Buyer",
      deliveryAddress: { label: "Bang Phli gate 3", province: "Bangkok" },
    });
    expect(customer).not.toHaveProperty("taxId");
    expect(customer).not.toHaveProperty("taxIdChecksumValid");
    expect(
      allowed(
        await world.actorA.query(api.customers.catalogue.getCustomer, {
          customerId: world.customerId,
        }),
      ),
    ).toMatchObject({ taxId: "0105553012341", taxIdChecksumValid: true });
  });

  it.each([
    { repeated: 100, others: 0, scans: 100 },
    { repeated: 1, others: 50, scans: 1 },
  ])(
    "preserves incomplete matches at the source and name lookahead limits (%j)",
    async ({ repeated, others, scans }) => {
      const world = await setup();
      const args = { customerId: world.customerId, warehouseId: world.alpha };
      await world.t.run(async (ctx) => {
        for (let i = 0; i < repeated + others; i++) {
          await ctx.db.insert("finishedGoodsJobScans", {
            orgId: world.orgA,
            warehouseId: world.alpha,
            factoryOrder: `LIMIT-${i}`,
            productBarcodeText: "PENDING",
            customer: i >= others ? "Workspace Buyer" : `Unmatched Name ${i}`,
            customerReviewPending: true,
            locationText: "DOCK",
            mapped: false,
            source: "AI",
            version: 1,
            ...world.stamps(20_000 + i),
          });
        }
      });
      const expected = { names: 1, scans, complete: false };
      const legacy = allowed(
        await world.actorA.query(workspace.getCustomerWorkspace, args),
      );
      const standalone = allowed(
        await world.actorA.query(workspace.getCustomerPendingReview, args),
      );
      expect(legacy?.rollup?.pendingReview).toEqual(expected);
      expect(standalone).toEqual(expected);
    },
  );

  it("authorizes the review read for the current tenant, grants and exact warehouse even without activity", async () => {
    const world = await setup();
    const grants = [
      "masterData.customer.read",
      "masterData.customer.manage",
      "masterData.storageLayout.read",
      "masterData.storageLayout.manage",
    ];
    const review = workspace.getCustomerPendingReview;
    const args = { customerId: world.customerId };
    const reviewer = await world.member("badge_reviewer", grants, [
      world.alpha,
      world.bravo,
      world.warehouses.deltaA,
    ]);
    const emptyWarehouse = await world.t.run(async (ctx) => {
      const membership = await ctx.db
        .query("memberships")
        .filter((q) => q.eq(q.field("clerkMembershipId"), "mem_badge_reviewer"))
        .unique();
      const warehouseId = await ctx.db.insert("warehouses", {
        orgId: world.orgA,
        code: "EMPTY",
        name: "No customer activity",
        status: "ACTIVE",
      });
      await ctx.db.insert("membershipWarehouses", {
        orgId: world.orgA,
        membershipId: membership!._id,
        warehouseId,
      });
      return warehouseId;
    });
    const emptyArgs = { ...args, warehouseId: emptyWarehouse };
    expect(allowed(await reviewer.query(review, emptyArgs))).toEqual({
      names: 0,
      scans: 0,
      complete: true,
    });
    for (const warehouseId of [
      "malformed",
      "",
      world.charlie,
      world.warehouses.deltaA,
      world.warehouses.alphaB,
    ]) {
      expect(
        allowed(await reviewer.query(review, { ...args, warehouseId })),
      ).toBeNull();
    }
    expect(
      allowed(await reviewer.query(review, { customerId: "missing" })),
    ).toBeNull();
    expect(allowed(await world.actorB.query(review, args))).toBeNull();

    for (const [i, permission] of grants.entries()) {
      const member = await world.member(
        `badge_missing_${i}`,
        grants.filter((code) => code !== permission),
        [world.alpha],
      );
      const result = await member.query(review, args);
      if (i === 0) expect(result.ok).toBe(false);
      else expect(allowed(result)).toBeNull();
    }
    await world.t.run(async (ctx) => {
      const grant = await ctx.db
        .query("membershipWarehouses")
        .filter((q) => q.eq(q.field("warehouseId"), emptyWarehouse))
        .unique();
      await ctx.db.delete(grant!._id);
    });
    expect(allowed(await reviewer.query(review, emptyArgs))).toBeNull();
    expect(allowed(await reviewer.query(review, args))).toEqual({
      names: 0,
      scans: 0,
      complete: true,
    });
    await world.t.run(async (ctx) => {
      const role = await ctx.db
        .query("roles")
        .filter((q) => q.eq(q.field("key"), "BADGE_REVIEWER"))
        .unique();
      const grant = await ctx.db
        .query("rolePermissions")
        .filter((q) =>
          q.and(
            q.eq(q.field("roleId"), role!._id),
            q.eq(q.field("permissionCode"), grants[1]),
          ),
        )
        .unique();
      await ctx.db.delete(grant!._id);
    });
    expect(allowed(await reviewer.query(review, args))).toBeNull();
  });

  it("gives catalogue-only members identity but no warehouse data", async () => {
    const world = await setup();
    const catalogueOnly = await world.member(
      "catalogue_only",
      ["masterData.customer.read"],
      [world.alpha],
    );
    const value = allowed(
      await catalogueOnly.query(workspace.getCustomerWorkspace, {
        customerId: world.customerId,
      }),
    ) as Workspace;
    expect(value).toEqual({
      access: {
        canManage: false,
        canViewWarehouseData: false,
        canReview: false,
        canScan: false,
      },
      timezone: "Asia/Bangkok",
      warehouses: [],
      warehousesComplete: true,
      scopeAvailable: true,
      latestJobs: [],
    });
    await world.t.run((ctx) =>
      ctx.db.insert("customerAliases", {
        orgId: world.orgA,
        customerId: world.customerId,
        alias: "Ticket name",
        normalizedAlias: "ticket name",
        approvedAt: 1,
        approvedByUserId: world.userA,
      }),
    );
    const aliases = await catalogueOnly.query(
      api.customers.linking.listCustomerAliasesPage,
      { customerId: world.customerId },
    );
    expect(allowed(aliases)).toEqual({
      items: [],
      isDone: true,
      continueCursor: "",
    });
    const noWarehouseData = {
      canViewWarehouseData: false,
      items: [],
      isDone: true,
      continueCursor: "",
    };
    const args = { customerId: world.customerId };
    expect(
      allowed(
        await catalogueOnly.query(workspace.listCustomerWorkspaceJobs, args),
      ),
    ).toEqual(noWarehouseData);
    expect(
      allowed(
        await catalogueOnly.query(
          workspace.listCustomerWorkspaceProducts,
          args,
        ),
      ),
    ).toEqual(noWarehouseData);
    expect(
      allowed(
        await catalogueOnly.query(api.customers.catalogue.getCustomer, {
          customerId: world.customerId,
        }),
      ),
    ).toMatchObject({ name: "Workspace Buyer" });
  });

  it("excludes in-transit pallets from stored stock while preserving reserved, delivered, and returned pallets (CUST-08)", async () => {
    const world = await setup();
    const { t, orgA, userA, alpha, customerId } = world;

    // Seed a dedicated product + 2 zones + 1 stored pallet so we can verify
    // reserved -> in-transit -> delivered and returned states cleanly.
    const seeded = await t.run(async (ctx) => {
      const buildingId = await ctx.db.insert("storageBuildings", {
        orgId: orgA,
        warehouseId: alpha,
        code: "B-C08",
        name: "Building C08",
        widthMm: 20_000,
        depthMm: 20_000,
        defaultFloorHeightMm: 4_000,
        floorCount: 1,
        totalHeightMm: 4_000,
        grossAreaSqMm: 400_000_000,
        reservedAreaSqMm: 0,
        usableAreaSqMm: 400_000_000,
        status: "ACTIVE",
        version: 1,
        ...world.stamps(10),
      });
      const floorId = await ctx.db.insert("storageFloors", {
        orgId: orgA,
        warehouseId: alpha,
        buildingId,
        floorNumber: 1,
        widthMm: 20_000,
        depthMm: 20_000,
        heightMm: 4_000,
        grossAreaSqMm: 400_000_000,
        reservedAreaSqMm: 0,
        usableAreaSqMm: 400_000_000,
        version: 1,
        updatedAt: 10,
        updatedByUserId: userA,
      });
      const locA = await ctx.db.insert("locations", {
        orgId: orgA,
        warehouseId: alpha,
        code: "B-C08-F01-Z01",
        locationType: "FLOOR_BLOCK",
        status: "ACTIVE",
      });
      const locB = await ctx.db.insert("locations", {
        orgId: orgA,
        warehouseId: alpha,
        code: "B-C08-F01-Z02",
        locationType: "FLOOR_BLOCK",
        status: "ACTIVE",
      });
      const zoneA = await ctx.db.insert("storageZones", {
        orgId: orgA,
        warehouseId: alpha,
        buildingId,
        floorId,
        locationId: locA,
        code: "Z-SRC",
        label: "Source Zone",
        qrValue: `ISAS:LOCATION:1:${locA}`,
        xMm: 0,
        yMm: 0,
        widthMm: 5_000,
        depthMm: 5_000,
        maxStackHeightMm: 4_000,
        status: "ACTIVE",
        ...world.stamps(10),
      });
      const zoneB = await ctx.db.insert("storageZones", {
        orgId: orgA,
        warehouseId: alpha,
        buildingId,
        floorId,
        locationId: locB,
        code: "Z-DST",
        label: "Dest Zone",
        qrValue: `ISAS:LOCATION:1:${locB}`,
        xMm: 6_000,
        yMm: 0,
        widthMm: 5_000,
        depthMm: 5_000,
        maxStackHeightMm: 4_000,
        status: "ACTIVE",
        ...world.stamps(10),
      });
      const productId = await ctx.db.insert("finishedGoodsProducts", {
        orgId: orgA,
        warehouseId: alpha,
        sku: "SKU-C08-TRANSIT",
        name: "Transit Test Box",
        unit: "PCS",
        storageFormat: "PALLET",
        storageCondition: "AMBIENT",
        customerId,
        customerLinkSource: "MANUAL",
        status: "ACTIVE",
        ...world.stamps(10),
      });
      const palletId = await ctx.db.insert("finishedGoodsPallets", {
        orgId: orgA,
        warehouseId: alpha,
        productId,
        code: "PLT-C08-001",
        quantity: 500,
        status: "STORED",
        ...world.stamps(10),
      });
      const placementA = await ctx.db.insert("finishedGoodsPlacements", {
        orgId: orgA,
        warehouseId: alpha,
        palletId,
        buildingId,
        floorId,
        zoneId: zoneA,
        locationId: locA,
        positionCode: "Z-SRC-01",
        qrValue: "Z-SRC-01",
        status: "STORED",
        xMm: 0,
        yMm: 0,
        zMm: 0,
        widthMm: 1000,
        depthMm: 1000,
        heightMm: 1000,
        rotation: 0,
        ...world.stamps(10),
      });
      const placementB = await ctx.db.insert("finishedGoodsPlacements", {
        orgId: orgA,
        warehouseId: alpha,
        palletId,
        buildingId,
        floorId,
        zoneId: zoneB,
        locationId: locB,
        positionCode: "Z-DST-02",
        qrValue: "Z-DST-02",
        status: "RESERVED",
        xMm: 0,
        yMm: 0,
        zMm: 0,
        widthMm: 1000,
        depthMm: 1000,
        heightMm: 1000,
        rotation: 0,
        ...world.stamps(15),
      });
      await ctx.db.patch(palletId, { placementId: placementA });
      const moveId = await ctx.db.insert("finishedGoodsMoves", {
        orgId: orgA,
        warehouseId: alpha,
        palletId,
        sourcePlacementId: placementA,
        targetPlacementId: placementB,
        sourceUpdatedAt: 10,
        palletUpdatedAt: 10,
        targetUpdatedAt: 15,
        ownerUserId: userA,
        status: "RESERVED",
        reason: "RELOCATE",
        ...world.stamps(20),
      });
      return {
        productId,
        palletId,
        placementA,
        placementB,
        zoneA,
        zoneB,
        moveId,
      };
    });

    const readTransitProduct = async () => {
      const page = allowed(
        await world.actorA.query(workspace.listCustomerWorkspaceProducts, {
          customerId,
          warehouseId: alpha,
          pageSize: 20,
          includePallets: true,
        }),
      ) as ProductsPage;
      return page.items.find((item) => item.productId === seeded.productId)!;
    };

    // 1. Control: RESERVED move before pickup still counts as stored at source zone.
    const whileReserved = await readTransitProduct();
    expect(whileReserved.pallets).toHaveLength(1);
    expect(whileReserved.pallets[0]).toMatchObject({
      palletId: seeded.palletId,
      positionCode: "Z-SRC-01",
      zoneLabel: "Source Zone",
    });

    // 2. Pickup (IN_TRANSIT): source placement stays held, but pallet MUST NOT appear as stored at former zone!
    await t.run(async (ctx) => {
      await ctx.db.patch(seeded.moveId, { status: "IN_TRANSIT" });
    });
    const whileInTransit = await readTransitProduct();
    expect(whileInTransit.pallets).toEqual([]);
    expect(whileInTransit.movingPallets).toEqual([
      {
        palletId: seeded.palletId,
        code: "PLT-C08-001",
        quantity: 500,
      },
    ]);

    // 3. Return to source (RETURNED move): stored pallet reappears at source zone.
    await t.run(async (ctx) => {
      await ctx.db.patch(seeded.moveId, { status: "RETURNED" });
    });
    const afterReturn = await readTransitProduct();
    expect(afterReturn.pallets).toHaveLength(1);
    expect(afterReturn.pallets[0]).toMatchObject({
      palletId: seeded.palletId,
      positionCode: "Z-SRC-01",
      zoneLabel: "Source Zone",
    });
    expect(afterReturn.movingPallets ?? []).toEqual([]);

    // 4. Complete delivery at new zone: stored pallet appears at destination zone.
    await t.run(async (ctx) => {
      await ctx.db.patch(seeded.placementA, { status: "RELEASED" });
      await ctx.db.patch(seeded.placementB, { status: "STORED" });
      await ctx.db.patch(seeded.palletId, { placementId: seeded.placementB });
      await ctx.db.patch(seeded.moveId, {
        status: "COMPLETED",
      });
    });
    const afterDelivery = await readTransitProduct();
    expect(afterDelivery.pallets).toHaveLength(1);
    expect(afterDelivery.pallets[0]).toMatchObject({
      palletId: seeded.palletId,
      positionCode: "Z-DST-02",
      zoneLabel: "Dest Zone",
    });
    expect(afterDelivery.movingPallets ?? []).toEqual([]);
  });

  it("includes an in-transit pallet even when more than 10 older stationary pallets exist", async () => {
    const world = await setup();
    const { t, orgA, userA, alpha, customerId } = world;
    const seeded = await t.run(async (ctx) => {
      const buildingId = await ctx.db.insert("storageBuildings", {
        orgId: orgA,
        warehouseId: alpha,
        code: "B-TR2",
        name: "Building TR2",
        widthMm: 20_000,
        depthMm: 20_000,
        defaultFloorHeightMm: 4_000,
        floorCount: 1,
        totalHeightMm: 4_000,
        grossAreaSqMm: 400_000_000,
        reservedAreaSqMm: 0,
        usableAreaSqMm: 400_000_000,
        status: "ACTIVE",
        version: 1,
        ...world.stamps(1),
      });
      const floorId = await ctx.db.insert("storageFloors", {
        orgId: orgA,
        warehouseId: alpha,
        buildingId,
        floorNumber: 1,
        widthMm: 20_000,
        depthMm: 20_000,
        heightMm: 4_000,
        grossAreaSqMm: 400_000_000,
        reservedAreaSqMm: 0,
        usableAreaSqMm: 400_000_000,
        version: 1,
        updatedAt: 1,
        updatedByUserId: userA,
      });
      const locId = await ctx.db.insert("locations", {
        orgId: orgA,
        warehouseId: alpha,
        code: "B-TR2-F01-Z01",
        locationType: "FLOOR_BLOCK",
        status: "ACTIVE",
      });
      const zoneId = await ctx.db.insert("storageZones", {
        orgId: orgA,
        warehouseId: alpha,
        buildingId,
        floorId,
        locationId: locId,
        code: "Z-TR2",
        label: "Zone TR2",
        qrValue: `ISAS:LOCATION:1:${locId}`,
        xMm: 0,
        yMm: 0,
        widthMm: 5_000,
        depthMm: 5_000,
        maxStackHeightMm: 4_000,
        status: "ACTIVE",
        ...world.stamps(2),
      });
      const productId = await ctx.db.insert("finishedGoodsProducts", {
        orgId: orgA,
        warehouseId: alpha,
        sku: "SKU-TR-12",
        name: "Many Pallets Product",
        unit: "PCS",
        storageFormat: "PALLET",
        storageCondition: "AMBIENT",
        status: "ACTIVE",
        customerId,
        customerLinkSource: "MANUAL",
        ...world.stamps(3),
      });
      await ctx.db.insert("finishedGoodsProductSummaries", {
        orgId: orgA,
        warehouseId: alpha,
        productId,
        count: 12,
        quantityMinor: 1200000,
        formatCounts: { PALLET: 12, BOX: 0, OTHER: 0, INHERITED: 0 },
        stored: 11,
        awaitingMeasurement: 0,
        awaitingStorage: 0,
        moving: 1,
        version: 1,
      });
      for (let i = 1; i <= 11; i += 1) {
        await ctx.db.insert("finishedGoodsPallets", {
          orgId: orgA,
          warehouseId: alpha,
          productId,
          code: `PLT-ST-${String(i).padStart(2, "0")}`,
          quantity: 100,
          status: "STORED",
          ...world.stamps(10 + i),
        });
      }
      const movingPalletId = await ctx.db.insert("finishedGoodsPallets", {
        orgId: orgA,
        warehouseId: alpha,
        productId,
        code: "PLT-MOV-12",
        quantity: 100,
        status: "STORED",
        ...world.stamps(30),
      });
      const src = await ctx.db.insert("finishedGoodsPlacements", {
        orgId: orgA,
        warehouseId: alpha,
        buildingId,
        floorId,
        zoneId,
        locationId: locId,
        palletId: movingPalletId,
        positionCode: "Z-TR2-01",
        qrValue: "Z-TR2-01",
        status: "STORED",
        xMm: 0,
        yMm: 0,
        zMm: 0,
        widthMm: 1000,
        depthMm: 1000,
        heightMm: 1000,
        rotation: 0,
        ...world.stamps(31),
      });
      const dst = await ctx.db.insert("finishedGoodsPlacements", {
        orgId: orgA,
        warehouseId: alpha,
        buildingId,
        floorId,
        zoneId,
        locationId: locId,
        palletId: movingPalletId,
        positionCode: "Z-TR2-02",
        qrValue: "Z-TR2-02",
        status: "RESERVED",
        xMm: 1000,
        yMm: 0,
        zMm: 0,
        widthMm: 1000,
        depthMm: 1000,
        heightMm: 1000,
        rotation: 0,
        ...world.stamps(32),
      });
      await ctx.db.patch(movingPalletId, { placementId: src });
      await ctx.db.insert("finishedGoodsMoves", {
        orgId: orgA,
        warehouseId: alpha,
        palletId: movingPalletId,
        sourcePlacementId: src,
        targetPlacementId: dst,
        sourceUpdatedAt: 31,
        palletUpdatedAt: 30,
        targetUpdatedAt: 32,
        ownerUserId: userA,
        status: "IN_TRANSIT",
        reason: "RELOCATE",
        ...world.stamps(33),
      });
      return { productId, movingPalletId };
    });

    const page = allowed(
      await world.actorA.query(workspace.listCustomerWorkspaceProducts, {
        customerId,
        warehouseId: alpha,
        pageSize: 20,
        includePallets: true,
      }),
    ) as ProductsPage;
    const item = page.items.find(
      (entry) => entry.productId === seeded.productId,
    )!;
    expect(item.pallets).toHaveLength(10);
    expect(item.hasMorePallets).toBe(true);
    expect(item.movingPallets).toEqual([
      {
        palletId: seeded.movingPalletId,
        code: "PLT-MOV-12",
        quantity: 100,
      },
    ]);
  });
});
