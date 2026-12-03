import { trackDocumentReads } from "../fixtures/document-reads";
import { trackFinishedGoodsWrites } from "../../convex/lib/finishedGoodsSummary";
import { createTenantDocumentAccess } from "../../convex/lib/tenantDb";
import { createMutationTenantStorage } from "../../convex/lib/tenantStorage";
import type { GenericMutationCtx } from "convex/server";
import { describe, expect, it } from "vitest";
import { page as finishedGoodsPage } from "../../convex/finishedGoods/catalogue";
import { prepare } from "../../convex/finishedGoods/summaryMaintenance";
import { newFilters } from "../../src/features/finishedGoods/catalogueFilters";
import { detail, page } from "../../convex/storageLayouts/locationCatalogue";
import { listStorageBuildingsPage } from "../../convex/storageLayouts/catalogue";
import { createStorageBuilding } from "../../convex/storageLayouts/writes";
import { createStorageZone } from "../../convex/storageLayouts/zones";
import type { DataModel } from "../../convex/schema";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";
type Runtime = {
  _handler: (
    ctx: GenericMutationCtx<DataModel>,
    args: unknown,
  ) => Promise<unknown>;
};
async function call(
  world: ConvexTenantWorld,
  fn: unknown,
  args: unknown,
  authenticated = true,
) {
  return (
    authenticated
      ? world.t.withIdentity({
          subject: "user_fixture_a",
          org_id: "org_fixture_a",
        })
      : world.t
  ).run((ctx) =>
    (fn as Runtime)._handler(ctx as GenericMutationCtx<DataModel>, args),
  );
}
async function finishSearch(
  world: ConvexTenantWorld,
  args: Record<string, unknown>,
  scanCursor?: string,
) {
  for (let i = 0; i < 500; i++) {
    const result = (await call(world, page, {
      ...args,
      ...(scanCursor ? { scanCursor } : {}),
    })) as {
      value: { status: string; page: { label: string }[]; scanCursor?: string };
    };
    if (result.value.status !== "scanning") return result.value;
    scanCursor = result.value.scanCursor;
  }
  throw new Error("Search did not finish");
}
async function setup() {
  const world = await createConvexTenantWorld();
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  const warehouseId = world.warehouses.alphaA;
  const made = (await call(world, createStorageBuilding, {
    warehouseId,
    requestId: "locations-building",
    code: "LOC",
    name: "Location QA",
    widthMm: 30000,
    depthMm: 20000,
    defaultFloorHeightMm: 4000,
    floorCount: 2,
  })) as { value: { documentId: string } };
  for (const floorNumber of [1, 2])
    await call(world, createStorageZone, {
      warehouseId,
      buildingId: made.value.documentId,
      requestId: `location-${floorNumber}`,
      floorNumber,
      label: `Spot ${floorNumber}`,
      xMm: 0,
      yMm: 0,
      widthMm: 2000,
      depthMm: 2000,
      maxStackHeightMm: 3000,
    });
  return world;
}
describe("warehouse location catalogue", () => {
  it("counts held units and matches the exact spot or position in Finished goods", async () => {
    const world = await setup();
    const warehouseId = world.warehouses.alphaA;
    const args = { warehouseId, pageSize: 20 };
    const readLocations = async (
      occupancy: "EMPTY" | "OCCUPIED" | "RESERVED",
    ) => {
      const response = (await call(world, page, { ...args, occupancy })) as {
        ok: boolean;
        value: {
          page: Array<{
            label: string;
            storedUnits: number;
            reservedUnits: number;
          }>;
        };
      };
      expect(response.ok).toBe(true);
      return response.value.page;
    };
    expect(await readLocations("EMPTY")).toHaveLength(2);

    const { zoneId, wholeSpot, exactPosition, supportPositionId } =
      await world.t.run(async ({ db }) => {
        const [spot, otherSpot] = await db.query("storageZones").collect();
        const audit = {
          createdAt: 1,
          updatedAt: 1,
          createdByUserId: world.userA,
          updatedByUserId: world.userA,
        };
        const ownership = { orgId: world.orgA, warehouseId };
        const locationId = await db.insert("locations", {
          ...ownership,
          code: "EXACT-01",
          locationType: "FLOOR_BLOCK",
          status: "ACTIVE",
        });
        const positionId = await db.insert("storagePositions", {
          ...ownership,
          ...audit,
          buildingId: spot!.buildingId,
          floorId: spot!.floorId,
          zoneId: spot!._id,
          locationId,
          code: "EXACT-01",
          label: "Exact position",
          qrValue: `ISAS:LOCATION:1:${locationId}`,
          kind: "FLOOR",
          status: "ACTIVE",
          isDefault: false,
        });
        const productId = await db.insert("finishedGoodsProducts", {
          ...ownership,
          ...audit,
          name: "Finished tray",
          sku: "TRAY",
          unit: "piece",
          storageFormat: "PALLET",
          storageCondition: "ANY",
          status: "ACTIVE",
        });
        for (const [code, zone, status] of [
          ["AREA-STORED", spot!, "STORED"],
          ["POSITION-STORED", spot!, "STORED"],
          ["POSITION-LEGACY", spot!, "RESERVED"],
          ["OTHER-RESERVED", otherSpot!, "RESERVED"],
        ] as const) {
          const unit = await db.insert("finishedGoodsPallets", {
            ...ownership,
            ...audit,
            productId,
            code,
            quantity: 80,
            status,
          });
          const atPosition = code === "POSITION-STORED";
          const legacy = code === "POSITION-LEGACY";
          // The geometric writer stores the zone ledger ID even for a rack slot.
          const heldLocation = legacy ? locationId : zone.locationId;
          const placement = await db.insert("finishedGoodsPlacements", {
            ...ownership,
            ...audit,
            palletId: unit,
            buildingId: zone.buildingId,
            floorId: zone.floorId,
            zoneId: zone._id,
            locationId: heldLocation,
            positionCode: atPosition || legacy ? "EXACT-01" : zone.code,
            qrValue: `ISAS:LOCATION:1:${heldLocation}`,
            status,
            ...(atPosition ? { supportPositionId: positionId } : {}),
            xMm: 0,
            yMm: 0,
            zMm: 0,
            widthMm: 1000,
            depthMm: 1000,
            heightMm: 1000,
            rotation: 0,
          });
          await db.patch(unit, { placementId: placement });
        }
        return {
          zoneId: spot!._id,
          wholeSpot: spot!.locationId,
          exactPosition: locationId,
          supportPositionId: positionId,
        };
      });

    expect(await readLocations("EMPTY")).toEqual([]);
    expect(await readLocations("OCCUPIED")).toMatchObject([
      { label: "Spot 1", storedUnits: 2, reservedUnits: 1 },
    ]);
    expect(await readLocations("RESERVED")).toMatchObject([
      { label: "Spot 2", storedUnits: 0, reservedUnits: 1 },
    ]);

    expect(
      await call(world, page, { ...args, zoneId, supportPositionId }),
    ).toMatchObject({
      ok: true,
      value: { page: [{ storedUnits: 1, reservedUnits: 1 }] },
    });
    expect(
      await call(world, detail, { warehouseId, zoneId, supportPositionId }),
    ).toMatchObject({
      ok: true,
      value: {
        palletCount: 2,
        placements: [{ code: "EXACT-01" }, { code: "EXACT-01" }],
      },
    });
    await call(world, prepare, { warehouseId });
    const readUnits = async (
      locationId: string,
      selectedPositionId?: string,
    ) => {
      const response = (await call(world, finishedGoodsPage, {
        ...args,
        locationId,
        ...(selectedPositionId
          ? { supportPositionId: selectedPositionId }
          : {}),
        tab: "pallets",
        filters: newFilters(),
        search: "",
        locale: "en",
      })) as {
        ok: boolean;
        value: { status: string; page: Array<{ code: string }> };
      };
      expect(response.ok).toBe(true);
      expect(response.value.status).toBe("ready");
      return response.value.page.map(({ code }) => code).sort();
    };
    expect(await readUnits(wholeSpot)).toEqual([
      "AREA-STORED",
      "POSITION-LEGACY",
      "POSITION-STORED",
    ]);
    expect(await readUnits(exactPosition)).toEqual([
      "POSITION-LEGACY",
      "POSITION-STORED",
    ]);
    expect(await readUnits(exactPosition, supportPositionId)).toEqual([
      "POSITION-LEGACY",
      "POSITION-STORED",
    ]);
  });

  it("shares building and floor reads across a page, while later queries see edits", async () => {
    const world = await setup();
    const { buildingId, floorId } = await world.t.run(async (ctx) => {
      const zones = await ctx.db.query("storageZones").collect();
      const first = zones[0]!;
      const { _id, _creationTime, ...fields } = first;
      void _id;
      void _creationTime;
      for (let i = 0; i < 19; i++)
        await ctx.db.insert("storageZones", {
          ...fields,
          code: `AAA-${String(i).padStart(2, "0")}`,
          label: `Extra ${i}`,
        });
      return { buildingId: first.buildingId, floorId: first.floorId };
    });
    const readPage = (search?: string, scanCursor?: string) =>
      world.t
        .withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_a" })
        .run(async (ctx) => {
          const tracked = trackDocumentReads(ctx.db);
          const result = (await (page as unknown as Runtime)._handler(
            { ...ctx, db: tracked.db } as GenericMutationCtx<DataModel>,
            {
              warehouseId: world.warehouses.alphaA,
              pageSize: 20,
              ...(search ? { search } : {}),
              ...(scanCursor ? { scanCursor } : {}),
            },
          )) as {
            ok: boolean;
            value: { page: { buildingName: string }[]; scanCursor?: string };
          };
          expect(result.ok).toBe(true);
          return { ...result.value, reads: tracked.reads };
        });
    const first = await readPage();
    expect(first.page).toHaveLength(20);
    expect(first.reads.filter((r) => r.table === "storageBuildings")).toEqual([
      { table: "storageBuildings", id: buildingId },
    ]);
    expect(first.reads.filter((r) => r.table === "storageFloors")).toEqual([
      { table: "storageFloors", id: floorId },
    ]);
    await world.t.run((ctx) =>
      ctx.db.patch(buildingId, { name: "Renamed building" }),
    );
    const next = await readPage();
    expect(
      next.page.every((row) => row.buildingName === "Renamed building"),
    ).toBe(true);
    // Searching matches the heading and hydrates the row through the same
    // authorized snapshot reader: one building and one floor read per page.
    const searched = await readPage("Renamed building");
    expect(searched.scanCursor).toBeUndefined();
    expect(searched.page).toHaveLength(20);
    expect(
      searched.reads.filter((r) => r.table === "storageBuildings"),
    ).toHaveLength(1);
    expect(
      searched.reads.filter((r) => r.table === "storageFloors"),
    ).toHaveLength(1);
  });
  it("includes every floor and archived locations without the old 50-zone truncation", async () => {
    const world = await setup();
    await world.t.run(async (ctx) => {
      const zones = await ctx.db.query("storageZones").collect();
      const first = zones[0]!;
      await ctx.db.patch(zones[1]!._id, { status: "INACTIVE" });
      const { _id, _creationTime, ...fields } = first;
      void _id;
      void _creationTime;
      for (let i = 0; i < 51; i++)
        await ctx.db.insert("storageZones", {
          ...fields,
          code: `EXTRA-${i}`,
          label: `Extra ${i}`,
        });
    });
    type Row = { label: string; floorNumber: number; status: string };
    const rows: Row[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 5; i++) {
      const result = (await call(world, page, {
        warehouseId: world.warehouses.alphaA,
        pageSize: 20,
        ...(cursor ? { cursor } : {}),
      })) as {
        ok: boolean;
        value: {
          status: string;
          page: Row[];
          isDone: boolean;
          continueCursor: string;
        };
      };
      expect(result.ok).toBe(true);
      expect(result.value.status).toBe("ready");
      rows.push(...result.value.page);
      if (result.value.isDone) break;
      cursor = result.value.continueCursor;
    }
    expect(rows).toHaveLength(53);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: "Spot 1",
          floorNumber: 1,
          status: "DRAFT",
        }),
        expect.objectContaining({
          label: "Spot 2",
          floorNumber: 2,
          status: "ARCHIVED",
        }),
      ]),
    );
  });
  it("refuses out-of-scope, unauthenticated and foreign-tenant reads", async () => {
    const world = await setup();
    await expect(
      call(world, page, {
        warehouseId: world.warehouses.bravoA,
        pageSize: 20,
      }),
    ).rejects.toThrow("WAREHOUSE_OUT_OF_SCOPE");
    await expect(
      call(world, page, {
        warehouseId: world.warehouses.alphaB,
        pageSize: 20,
      }),
    ).rejects.toThrow("WAREHOUSE_UNKNOWN");
    await expect(
      call(
        world,
        page,
        { warehouseId: world.warehouses.alphaA, pageSize: 20 },
        false,
      ),
    ).rejects.toThrow();
  });
  it("traverses 101 buildings and searches a late location with combined filters", async () => {
    const world = await setup();
    await world.t.run(async (ctx) => {
      const source = (await ctx.db.query("storageBuildings").collect())[0]!;
      const { _id, _creationTime, ...fields } = source;
      void _id;
      void _creationTime;
      for (let i = 0; i < 100; i++)
        await ctx.db.insert("storageBuildings", {
          ...fields,
          code: `Z-${String(i).padStart(3, "0")}`,
          name: `Building ${i}`,
        });
      const zones = await ctx.db.query("storageZones").collect();
      await ctx.db.patch(zones[1]!._id, {
        label: "ปลายทาง needle",
        status: "INACTIVE",
      });
    });
    type Page = {
      status: string;
      page: { buildingId?: string; label?: string }[];
      isDone: boolean;
      continueCursor: string;
      scanCursor?: string;
    };
    const warehouseId = world.warehouses.alphaA;
    const ids: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 8; i++) {
      const result = (await call(world, listStorageBuildingsPage, {
        warehouseId,
        pageSize: 20,
        ...(cursor ? { cursor } : {}),
      })) as { value: Page };
      expect(result.value.status).toBe("ready");
      ids.push(...result.value.page.map((row) => row.buildingId!));
      if (result.value.isDone) break;
      cursor = result.value.continueCursor;
    }
    expect(ids).toHaveLength(101);
    expect(new Set(ids).size).toBe(101);
    const found = await finishSearch(world, {
      warehouseId,
      pageSize: 20,
      search: "needle",
      status: "ARCHIVED",
      floorNumber: 2,
    });
    expect(found.page.map((row) => row.label)).toEqual(["ปลายทาง needle"]);
    await expect(
      call(world, page, { warehouseId: world.warehouses.alphaB, pageSize: 20 }),
    ).rejects.toThrow("WAREHOUSE_UNKNOWN");
  });
  it("invalidates a partial search when an earlier location changes", async () => {
    const world = await setup();
    const zoneId = await world.t.run(async (ctx) => {
      const source = (await ctx.db.query("storageZones").collect())[0]!;
      const { _id, _creationTime, ...fields } = source;
      void _creationTime;
      // Enough areas that one bounded request cannot finish the search.
      for (let i = 0; i < 800; i++)
        await ctx.db.insert("storageZones", {
          ...fields,
          code: `Z-${String(i).padStart(3, "0")}`,
          label: `Zone ${i}`,
        });
      return _id;
    });
    const args = {
      warehouseId: world.warehouses.alphaA,
      pageSize: 20,
      search: "renamed",
    };
    const first = (await call(world, page, args)) as {
      value: { status: string; scanCursor: string; scanned: number };
    };
    expect(first.value.status).toBe("scanning");
    expect(first.value.scanned).toBeGreaterThan(1);
    await world.t.run(async (ctx) => {
      const db = createTenantDocumentAccess(
        { orgId: world.orgA, requestId: "location-revision" },
        createMutationTenantStorage(ctx, "location-revision"),
      );
      const tracked = trackFinishedGoodsWrites(db);
      await tracked.db.patch("storageZones", zoneId, { label: "renamed" });
      await tracked.flush();
    });
    const second = (await call(world, page, {
      ...args,
      scanCursor: first.value.scanCursor,
    })) as {
      value: {
        status: string;
        scanCursor: string;
        page: { label: string }[];
      };
    };
    // The renamed area precedes the continuation. The scan restarts from the
    // page start, so it is found (a resumed scan would have skipped it).
    expect(second.value.status).toBe("scanning");
    expect(second.value.page.map((row) => row.label)).toEqual(["renamed"]);
    const completed = await finishSearch(world, args, second.value.scanCursor);
    expect(completed.status).toBe("ready");
    expect(completed.page.map((row) => row.label)).toEqual(["renamed"]);
  });
  it("rechecks retained matches after a layout edit during suspended search", async () => {
    const world = await setup();
    const zoneId = await world.t.run(async (ctx) => {
      const source = (await ctx.db.query("storageZones").collect())[0]!;
      const { _id, _creationTime, ...fields } = source;
      void _creationTime;
      // Enough areas that one bounded request cannot finish the search.
      for (let i = 0; i < 800; i++)
        await ctx.db.insert("storageZones", {
          ...fields,
          code: `Z-${String(i).padStart(3, "0")}`,
          label: `Zone ${i}`,
        });
      await ctx.db.patch("storageZones", _id, { label: "renamed" });
      return _id;
    });
    const args = {
      warehouseId: world.warehouses.alphaA,
      pageSize: 20,
      search: "renamed",
    };
    const first = (await call(world, page, args)) as {
      value: {
        status: string;
        scanCursor: string;
        scanned: number;
        page: { label: string }[];
      };
    };
    expect(first.value.status).toBe("scanning");
    expect(first.value.scanned).toBeGreaterThan(1);
    expect(first.value.page.map((row) => row.label)).toEqual(["renamed"]);
    await world.t.run(async (ctx) => {
      const db = createTenantDocumentAccess(
        { orgId: world.orgA, requestId: "location-revision" },
        createMutationTenantStorage(ctx, "location-revision"),
      );
      const tracked = trackFinishedGoodsWrites(db);
      await tracked.db.patch("storageZones", zoneId, {
        label: "no-longer-matching",
      });
      await tracked.flush();
    });
    const second = (await call(world, page, {
      ...args,
      scanCursor: first.value.scanCursor,
    })) as {
      value: {
        status: string;
        scanCursor: string;
        page: { label: string }[];
      };
    };
    // The cursor retained an earlier matching ID. A layout edit must restart
    // and reevaluate that row rather than treating the saved match as valid.
    expect(second.value.status).toBe("scanning");
    expect(second.value.page).toEqual([]);
    const completed = await finishSearch(world, args, second.value.scanCursor);
    expect(completed.status).toBe("ready");
    expect(completed.page).toEqual([]);
  });
  it("finds archived sublocation text beyond the active-position limit", async () => {
    const world = await setup();
    await world.t.run(async (ctx) => {
      const zone = (await ctx.db.query("storageZones").collect())[0]!;
      for (let i = 0; i < 120; i++)
        await ctx.db.insert("storagePositions", {
          orgId: world.orgA,
          warehouseId: zone.warehouseId,
          buildingId: zone.buildingId,
          floorId: zone.floorId,
          zoneId: zone._id,
          locationId: zone.locationId,
          code: `HIST-${String(i).padStart(3, "0")}`,
          label: i === 119 ? "ตำแหน่งเก่า needle" : "Historical position",
          qrValue: `HIST:${i}`,
          kind: "FLOOR",
          isDefault: false,
          status: "INACTIVE",
          createdAt: 1,
          updatedAt: 1,
          createdByUserId: world.userA,
          updatedByUserId: world.userA,
        });
    });
    const result = await finishSearch(world, {
      warehouseId: world.warehouses.alphaA,
      pageSize: 20,
      search: "ตำแหน่งเก่า needle",
    });
    expect(result.page.map((row) => row.label)).toEqual(["Spot 1"]);
  });
});
