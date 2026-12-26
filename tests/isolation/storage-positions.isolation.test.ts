import type { GenericMutationCtx } from "convex/server";
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import type { DataModel } from "../../convex/schema";
import { resolve as resolveLocation } from "../../convex/finishedGoods/jobScanLocations";
import { detail } from "../../convex/storageLayouts/locationCatalogue";
import { apply } from "../../convex/storageLayouts/plans";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";
import {
  createStorageBuilding,
  createStoragePosition,
  createStorageZone,
} from "../fixtures/layout-writer";
async function createPlannerWorld() {
  const world = await createConvexTenantWorld();
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  return world;
}

interface RuntimeFunction {
  readonly _handler: (
    ctx: GenericMutationCtx<DataModel>,
    args: unknown,
  ) => Promise<unknown>;
}

const identity = (org: "a" | "b") => ({
  subject: "user_fixture_a",
  org_id: `org_fixture_${org}`,
});

async function callAs(
  world: ConvexTenantWorld,
  org: "a" | "b",
  fn: unknown,
  args: unknown,
): Promise<Record<string, unknown>> {
  return (await world.t
    .withIdentity(identity(org))
    .run(async (ctx) =>
      (fn as RuntimeFunction)._handler(
        ctx as GenericMutationCtx<DataModel>,
        args,
      ),
    )) as Record<string, unknown>;
}

function value(outcome: Record<string, unknown>): Record<string, unknown> {
  expect(outcome["ok"], JSON.stringify(outcome)).toBe(true);
  return outcome["value"] as Record<string, unknown>;
}

describe("storage positions are tenant and warehouse confined", () => {
  it("does not find another tenant's spot by its code or by its area", async () => {
    const world = await createPlannerWorld();
    const building = value(
      await callAs(world, "a", createStorageBuilding, {
        warehouseId: world.warehouses.alphaA,
        requestId: "isolation-building-a",
        code: "ISOLATED",
        name: "Tenant A storage",
        widthMm: 12_000,
        depthMm: 10_000,
        defaultFloorHeightMm: 4_000,
        floorCount: 1,
      }),
    );
    const area = value(
      await callAs(world, "a", createStorageZone, {
        warehouseId: world.warehouses.alphaA,
        buildingId: building["documentId"],
        floorNumber: 1,
        requestId: "isolation-area-a",
        label: "BULK-A",
        mode: "FLOOR_POSITIONS",
        xMm: 0,
        yMm: 0,
        widthMm: 8_000,
        depthMm: 6_000,
        maxStackHeightMm: 4_000,
      }),
    );
    value(
      await callAs(world, "a", createStoragePosition, {
        warehouseId: world.warehouses.alphaA,
        zoneId: area["documentId"],
        requestId: "isolation-position-a",
        code: "P-12",
        label: "P-12",
        xMm: 1_000,
        yMm: 1_000,
        widthMm: 2_000,
        depthMm: 2_000,
      }),
    );

    await world.t.run((ctx) =>
      ctx.db.patch(building["documentId"] as Id<"storageBuildings">, {
        status: "ACTIVE",
      }),
    );
    await world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("locations").collect())
        if (row.buildingId === building["documentId"])
          await ctx.db.patch(row._id, { status: "ACTIVE" });
    });

    const code = "ISOLATED-F01-Z01-P-12";
    const lookup = (org: "a" | "b", warehouseId: string, asked = code) =>
      callAs(world, org, resolveLocation, { warehouseId, code: asked });
    expect(value(await lookup("a", world.warehouses.alphaA))).toMatchObject({
      ok: true,
    });
    // The same answer as for a code nobody has.
    const foreign = value(await lookup("b", world.warehouses.alphaB));
    expect(foreign["ok"]).toBe(false);
    expect(foreign).toEqual(
      value(await lookup("b", world.warehouses.alphaB, "NO-SUCH-SPOT")),
    );
    await expect(
      callAs(world, "b", detail, {
        warehouseId: world.warehouses.alphaB,
        zoneId: area["documentId"],
      }).then((outcome) => {
        if (JSON.stringify(outcome).includes("BULK-A")) return "leaked";
        throw new Error("refused");
      }),
    ).rejects.toThrow();
  });
  it("refuses unauthenticated planner writes", async () => {
    const world = await createPlannerWorld();
    await expect(
      world.t.run(async (ctx) =>
        (apply as unknown as RuntimeFunction)._handler(ctx, {
          warehouseId: world.warehouses.alphaA,
          key: "FG1",
        }),
      ),
    ).rejects.toMatchObject({ data: { code: "ANONYMOUS" } });
    const buildings = await world.t.run((ctx) =>
      ctx.db.query("storageBuildings").collect(),
    );
    expect(buildings).toEqual([]);
  });
});
