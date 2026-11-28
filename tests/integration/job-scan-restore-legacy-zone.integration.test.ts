import { assert, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "../fixtures/convex-tenant-world";

// Through the registered mutations: a legacy archived row mapped only to a
// zone gets the same destination check on restore as a fresh save there.
it("restore refuses a legacy zone-only mapping whose zone a fresh save would refuse", async () => {
  const world = await createConvexTenantWorld({
    "../convex/finishedGoods/jobScans.ts": () =>
      import("../../convex/finishedGoods/jobScans"),
  });
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  const actor = world.t.withIdentity({
    subject: "user_fixture_a",
    org_id: "org_fixture_a",
  });
  const warehouseId = world.warehouses.alphaA;
  const { zoneId, scanId } = await world.t.run(async (ctx) => {
    const now = Date.now();
    const orgId = world.orgA;
    const stamps = {
      createdAt: now,
      createdByUserId: world.userA,
      updatedAt: now,
      updatedByUserId: world.userA,
    };
    const area = {
      widthMm: 10000,
      depthMm: 10000,
      grossAreaSqMm: 100000000,
      reservedAreaSqMm: 0,
      usableAreaSqMm: 100000000,
    };
    const buildingId = await ctx.db.insert("storageBuildings", {
      orgId,
      warehouseId,
      code: "BLDG-A",
      name: "Building A",
      defaultFloorHeightMm: 3000,
      floorCount: 1,
      totalHeightMm: 3000,
      status: "ACTIVE",
      version: 1,
      ...area,
      ...stamps,
    });
    const floorId = await ctx.db.insert("storageFloors", {
      orgId,
      warehouseId,
      buildingId,
      floorNumber: 1,
      heightMm: 3000,
      version: 1,
      ...area,
      updatedAt: now,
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
      label: "FG-1",
      qrValue: "ISAS:ZONE:legacy",
      xMm: 1000,
      yMm: 2000,
      widthMm: 2000,
      depthMm: 2000,
      maxStackHeightMm: 3000,
      status: "INACTIVE",
      ...stamps,
    });
    // An archived legacy row: mapped, with a zone but no location ID.
    const scanId = await ctx.db.insert("finishedGoodsJobScans", {
      orgId,
      warehouseId,
      factoryOrder: "FO-LEGACY",
      productBarcodeText: "SKU-LEGACY",
      source: "MANUAL",
      locationText: "BLDG-A-F01-Z01",
      mapped: true,
      buildingId,
      floorId,
      zoneId,
      voided: true,
      voidedAt: now,
      voidedByUserId: world.userA,
      version: 2,
      ...stamps,
    });
    return { zoneId, scanId };
  });

  const save = await actor.mutation(api.finishedGoods.jobScans.saveJobScans, {
    warehouseId,
    requestId: "fresh-save-inactive-zone",
    locationText: "BLDG-A-F01-Z01",
    location: { zoneId },
    items: [
      {
        factoryOrder: "FO-FRESH",
        productBarcodeText: "SKU-FRESH",
        source: "MANUAL",
      },
    ],
  });
  expect(save).toMatchObject({
    ok: true,
    value: { written: false, error: { code: "LOCATION_UNAVAILABLE" } },
  });

  const restore = (requestId: string) =>
    actor.mutation(api.finishedGoods.jobScans.restoreJobScans, {
      warehouseId,
      requestId,
      ids: [scanId],
      expectedVersions: [{ id: scanId, version: 2 }],
    });
  expect(await restore("restore-inactive-zone")).toMatchObject({
    ok: true,
    value: { written: false, error: { code: "LOCATION_UNAVAILABLE" } },
  });
  expect(await world.t.run((ctx) => ctx.db.get(scanId))).toMatchObject({
    voided: true,
    version: 2,
  });

  // Once the zone is usable again the same row restores, still mapped.
  await world.t.run((ctx) => ctx.db.patch(zoneId, { status: "ACTIVE" }));
  const restored = await restore("restore-active-zone");
  assert(restored.ok);
  expect(restored.value).toMatchObject({ written: true, documentId: scanId });
  const row = await world.t.run((ctx) => ctx.db.get(scanId));
  expect(row).toMatchObject({ mapped: true, zoneId, version: 3 });
  expect(row).not.toHaveProperty("voided");
});
