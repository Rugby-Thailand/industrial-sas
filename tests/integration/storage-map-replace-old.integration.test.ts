/**
 * The one-time step for buildings drawn before layouts were code. It goes
 * away together with `convex/storageLayouts/replaceOld.ts`.
 */
import { expect, it, vi } from "vitest";
import type { Id, TableNames } from "../../convex/_generated/dataModel";
import { FACTORY_SITE } from "../../convex/model/storageMap/plans";
import * as plans from "../../convex/storageLayouts/plans";
import * as replaceOld from "../../convex/storageLayouts/replaceOld";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  seedSecondActorForOrgA,
} from "../fixtures/convex-tenant-world";
import { dashboardRows, jobScan } from "../fixtures/dashboard-world";

type Fn = { _handler: (ctx: unknown, args: unknown) => Promise<unknown> };

/** The hall under its old code, and the racks behind it, as they were saved. */
async function oldWorld() {
  vi.stubEnv("ALLOW_LOCAL_TEST_SEED", "");
  const world = await createConvexTenantWorld({}, { transactionLimits: true });
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  const { orgA: orgId, warehouses } = world;
  const warehouseId = warehouses.alphaA;
  const { clerkOrganizationId, warehouseCode } = FACTORY_SITE;
  const old = await world.t.run(async (ctx) => {
    await ctx.db.patch(orgId, { clerkOrganizationId });
    await ctx.db.patch(warehouseId, { code: warehouseCode });
    const { building, zone, stamps } = dashboardRows(ctx, world);
    /** A rack bay: one area with a spot for each level and slot. */
    const bay = async (
      at: Awaited<ReturnType<typeof building>>,
      code: string,
      spots: readonly string[],
    ) => {
      const area = await zone(at, code, { mode: "RACK" });
      return Promise.all(
        spots.map(async (spot, i) => {
          const site = { orgId, warehouseId, code: `${code}-${spot}` };
          const locationId = await ctx.db.insert("locations", {
            ...site,
            locationType: "RACK_BIN",
            status: "ACTIVE",
          });
          await ctx.db.insert("storagePositions", {
            ...site,
            ...at,
            zoneId: area.zoneId,
            locationId,
            label: site.code,
            qrValue: `ISAS:LOCATION:1:${locationId}`,
            kind: "RACK_SLOT",
            isDefault: false,
            fixtureCode: code,
            bayIndex: 1,
            levelIndex: i + 1,
            slotIndex: 1,
            usableHeightMm: 1000,
            status: "ACTIVE",
            ...stamps,
          });
          return locationId;
        }),
      );
    };
    const hall = await building("F1-F2-SB", { name: "F1 + F2" });
    // Somebody applied the plan of FG1 before: its blocked areas are left.
    const applied = await building("FG1");
    await ctx.db.patch(applied.buildingId, {
      layoutPlan: {
        key: "fg1",
        revision: "old",
        appliedAt: 1,
        appliedByUserId: stamps.updatedByUserId,
      },
    });
    for (const at of [hall, applied])
      await ctx.db.insert("storageFloorReservedBlocks", {
        orgId,
        warehouseId,
        ...at,
        label: "Aisle",
        xMm: 0,
        yMm: 0,
        widthMm: 1000,
        depthMm: 1000,
        createdAt: stamps.createdAt,
        updatedAt: stamps.updatedAt,
      });
    const kept = await zone(hall, "F1-L1-1");
    await zone(hall, "F1-L18-17");
    await ctx.db.insert("finishedGoodsJobScans", {
      orgId,
      ...jobScan(world, "FO1", 1, {
        ...hall,
        mapped: true,
        zoneId: kept.zoneId,
        locationId: kept.locationId,
        locationCode: "F1-L1-1",
      }),
    });
    const rack = await bay(hall, "F2-R-L1", ["1-0", "2-0", "3-0"]);
    // Not in the plan: it is archived with its spots.
    const gone = await bay(hall, "F1-RA-L1", ["1-1"]);
    const back = await building("SB");
    const four = ["1-1", "1-2", "2-1", "2-2"];
    for (let n = 1; n <= 6; n++) await bay(back, `SB-RA-L${n}`, four);
    for (let n = 1; n <= 7; n++) await bay(back, `SB-RB-L${n}`, four);
    return { hall, back, kept, rack, gone };
  });
  const run = (fn: unknown, clerkUserId = "user_fixture_a") =>
    world.t.run((ctx) =>
      (fn as Fn)._handler(ctx, {
        warehouseId,
        clerkUserId,
        clerkOrganizationId,
      }),
    );
  const rows = <T extends TableNames>(table: T) =>
    world.t.run((ctx) => ctx.db.query(table).collect());
  return { world, old, run, rows };
}

it("lets the old buildings follow the code with the same ids", async () => {
  const { old, run, rows } = await oldWorld();
  const labels = new Map(
    (await rows("storagePositions")).map((p) => [p.locationId, p.qrValue]),
  );
  // 3 spots of the hall and 9 bays of 4 in the first step, then the rest.
  for (const left of [16, 0]) {
    expect(await run(replaceOld.prepareNextAs)).toEqual({ left });
    // Between two steps no rack without spots may take goods.
    const spots = new Set(
      (await rows("storagePositions")).flatMap((p) =>
        p.status === "ACTIVE" ? [p.zoneId] : [],
      ),
    );
    const open = (await rows("storageZones")).filter(
      ({ status, mode }) => status === "ACTIVE" && mode === "RACK",
    );
    expect(open.filter(({ _id }) => !spots.has(_id))).toEqual([]);
    // The rack that is not in the plan is still there, and 4 bays of SB.
    expect(open).toHaveLength(1 + left / 4);
  }
  while (await run(plans.applyNextAs));

  const buildings = await rows("storageBuildings");
  expect(
    buildings.map(({ _id, code, layoutPlan }) => [_id, code, layoutPlan?.key]),
  ).toEqual(
    expect.arrayContaining([
      [old.hall.buildingId, "F1-F2", "main-hall"],
      [old.back.buildingId, "SB", "sb"],
    ]),
  );
  expect(buildings).toHaveLength(4);
  expect(await rows("storageFloorReservedBlocks")).toEqual([]);

  const zones = (await rows("storageZones")).filter(
    ({ status }) => status === "ACTIVE",
  );
  const positions = (await rows("storagePositions")).filter(
    ({ status }) => status === "ACTIVE",
  );
  const locations = new Map(
    (await rows("locations")).map((row) => [row._id, row]),
  );
  expect(zones).toHaveLength(486 + 15 + 198 + 52);
  expect(positions).toHaveLength(zones.length);
  const position = new Map(positions.map((p) => [p.zoneId, p]));
  for (const zone of zones) {
    const { code, locationId, buildingId, floorId, qrValue } = zone;
    expect(zone.mode).toBe("SIMPLE");
    expect(position.get(zone._id)).toMatchObject({
      code,
      locationId,
      qrValue,
      isDefault: true,
      kind: "DEFAULT",
    });
    expect(locations.get(locationId)).toMatchObject({
      code,
      buildingId,
      floorId,
      locationType: "FLOOR_BLOCK",
      status: "ACTIVE",
    });
  }
  // The printed labels of the rack spots still open the same place.
  const at = (id: Id<"locations">) => zones.find((z) => z.locationId === id);
  expect(old.rack.map((id) => at(id)?.code)).toEqual([
    "F2-R-L1-1-0",
    "F2-R-L1-2-0",
    "F2-R-L1-3-0",
  ]);
  for (const id of old.rack) expect(at(id)!.qrValue).toBe(labels.get(id));
  expect(zones.filter(({ code }) => code.startsWith("SB-"))).toHaveLength(52);
  expect(locations.get(old.gone[0]!)!.status).toBe("INACTIVE");
  const [ticket] = await rows("finishedGoodsJobScans");
  expect(at(ticket!.locationId!)).toMatchObject({
    _id: old.kept.zoneId,
    code: "F1-L1-1",
    buildingId: ticket!.buildingId,
  });

  // Nothing is left to do, however often it runs.
  const written = async () =>
    (await rows("auditEvents")).filter(({ action }) =>
      action.startsWith("storageLayout.plan."),
    ).length;
  const before = await written();
  expect(await run(replaceOld.prepareNextAs)).toEqual({ left: 0 });
  expect(await run(plans.applyNextAs)).toBeNull();
  expect(await written()).toBe(before);
}, 60_000);

it("changes nothing for a rack with a ticket, or without the right", async () => {
  const { world, old, run, rows } = await oldWorld();
  const zone = (await rows("storageZones")).find((z) => z.code === "SB-RB-L7")!;
  const scan = await world.t.run((ctx) =>
    ctx.db.insert("finishedGoodsJobScans", {
      orgId: world.orgA,
      ...jobScan(world, "FO2", 1, { ...old.back, zoneId: zone._id }),
    }),
  );
  const { clerkUserId } = await seedSecondActorForOrgA(world, "SUPERVISOR");
  const before = await Promise.all([
    rows("storageBuildings"),
    rows("storageZones"),
    rows("storageFloorReservedBlocks"),
  ]);
  // It is one of the last racks, and still the first step refuses.
  await expect(run(replaceOld.prepareNextAs)).rejects.toThrow(
    "SB-RB-L7 holds pallets or tickets",
  );
  await expect(run(replaceOld.prepareNextAs, clerkUserId)).rejects.toThrow(
    "may not change layouts",
  );
  expect(
    await Promise.all([
      rows("storageBuildings"),
      rows("storageZones"),
      rows("storageFloorReservedBlocks"),
    ]),
  ).toEqual(before);
  // The plan was applied as a second hall beside the old one.
  const second = await world.t.run((ctx) =>
    dashboardRows(ctx, world).building("F1-F2"),
  );
  await expect(run(replaceOld.prepareNextAs)).rejects.toThrow(
    "F1-F2-SB and F1-F2 both exist",
  );
  await world.t.run((ctx) => ctx.db.delete(second.buildingId));
  // A ticket that left the warehouse does not stand there any more.
  await world.t.run((ctx) => ctx.db.patch(scan, { shippedAt: 2 }));
  expect(await run(replaceOld.prepareNextAs)).toEqual({ left: 16 });
});
