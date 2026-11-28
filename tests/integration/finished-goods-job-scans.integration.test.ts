import { describe, expect, it } from "vitest";
import type { GenericMutationCtx } from "convex/server";
import type { Id } from "../../convex/_generated/dataModel";
import type { DataModel } from "../../convex/schema";
import * as locations from "../../convex/finishedGoods/jobScanLocations";
import * as scanning from "../../convex/finishedGoods/scanning";
import * as jobScans from "../../convex/finishedGoods/jobScans";
import { createStorageZone } from "../../convex/storageLayouts/zones";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";
interface RuntimeFunction {
  readonly _handler: (
    ctx: GenericMutationCtx<DataModel>,
    args: unknown,
  ) => Promise<unknown>;
}
const identity = { subject: "user_fixture_a", org_id: "org_fixture_a" };
async function call(
  world: ConvexTenantWorld,
  fn: unknown,
  args: unknown,
  auth = true,
): Promise<Record<string, unknown>> {
  const harness = auth ? world.t.withIdentity(identity) : world.t;
  return (await harness.run((ctx) =>
    (fn as RuntimeFunction)._handler(
      ctx as GenericMutationCtx<DataModel>,
      args,
    ),
  )) as Record<string, unknown>;
}
function value(result: Record<string, unknown>): Record<string, unknown> {
  expect(result["ok"], JSON.stringify(result)).toBe(true);
  return result["value"] as Record<string, unknown>;
}
function id(result: Record<string, unknown>): string {
  const body = value(result);
  expect(body["written"], JSON.stringify(body)).toBe(true);
  return body["documentId"] as string;
}
function error(result: Record<string, unknown>, code: string) {
  expect(value(result)).toMatchObject({ written: false, error: { code } });
}
async function setup(roleA: "ORG_ADMIN" | "SUPERVISOR" = "ORG_ADMIN") {
  const world = await createConvexTenantWorld();
  await seedConvexAuthorization(world, { roleA });
  const warehouseId = world.warehouses.alphaA;
  const location = await world.t.run(async (ctx) => {
    const now = Date.now(),
      orgId = world.orgA;
    const stamps = {
      createdAt: now,
      createdByUserId: world.userA,
      updatedAt: now,
      updatedByUserId: world.userA,
    };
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
      ...stamps,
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
      qrValue: `ISAS:LOCATION:1:${locationId}`,
      xMm: 1000,
      yMm: 2000,
      widthMm: 2000,
      depthMm: 2000,
      maxStackHeightMm: 3000,
      status: "ACTIVE",
      ...stamps,
    });
    return { buildingId, floorId, zoneId, locationId };
  });
  return { ...world, warehouseId, ...location };
}

const ticket = {
  factoryOrder: "FO69070073",
  productBarcodeText: "FBN-BXVMI004-BOX-00F",
  partName: "VMI BOX TRAY BXVMI004 Rev.02",
  quantity: 1000,
  source: "AI" as const,
};

describe("saved job ticket corrections", () => {
  async function correctionSetup(
    role: "ORG_ADMIN" | "SUPERVISOR" = "ORG_ADMIN",
  ) {
    const world = await setup(role);
    const jobScanId = await world.t.run((ctx) =>
      ctx.db.insert("finishedGoodsJobScans", {
        ...ticket,
        customer: "Original customer",
        imageUrl: "https://example.test/original.jpg",
        aiRaw: '{"quantity":1000}',
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        locationText: "Original dock label",
        locationId: world.locationId,
        zoneId: world.zoneId,
        mapped: true,
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      }),
    );
    const args = {
      warehouseId: world.warehouseId,
      jobScanId,
      requestId: "correct-ticket",
      expectedVersion: 1,
      fields: {
        factoryOrder: "FO-corrected",
        productBarcodeText: ticket.productBarcodeText,
        partName: ticket.partName,
        quantity: 24,
        deliveryDate: "13/10/2569",
      },
    };
    return { world, jobScanId, args };
  }

  it("corrects only ticket metadata, preserves provenance and stock, and audits cleared fields", async () => {
    const { world, jobScanId, args } = await correctionSetup();
    const before = await world.t.run((ctx) => ctx.db.get(jobScanId));
    const stock = () =>
      world.t.run(async (ctx) => ({
        products: await ctx.db.query("finishedGoodsProducts").collect(),
        units: await ctx.db.query("finishedGoodsPallets").collect(),
        placements: await ctx.db.query("finishedGoodsPlacements").collect(),
        assignments: await ctx.db
          .query("finishedGoodsScanAssignments")
          .collect(),
        moves: await ctx.db.query("finishedGoodsMoves").collect(),
      }));
    const stockBefore = await stock();
    expect(id(await call(world, jobScans.updateJobScan, args))).toBe(jobScanId);
    const after = await world.t.run((ctx) => ctx.db.get(jobScanId));
    expect(after).toMatchObject({
      ...args.fields,
      version: 2,
      source: before!.source,
      imageUrl: before!.imageUrl,
      aiRaw: before!.aiRaw,
      locationId: before!.locationId,
      zoneId: before!.zoneId,
      locationText: before!.locationText,
      mapped: true,
      createdAt: before!.createdAt,
      createdByUserId: before!.createdByUserId,
      correctedByUserId: world.userA,
    });
    expect(after).not.toHaveProperty("customer");
    expect(after!.updatedAt).toBeGreaterThan(before!.updatedAt);
    expect(await stock()).toEqual(stockBefore);
    const events = await world.t.run((ctx) =>
      ctx.db.query("auditEvents").collect(),
    );
    const allowed = events.filter(
      (event) =>
        event.action === "finishedGoods.jobScan.correct" &&
        event.outcome === "ALLOWED",
    );
    expect(allowed).toHaveLength(1);
    expect(allowed[0]).toMatchObject({
      actorUserId: world.userA,
      entityId: jobScanId,
      warehouseId: world.warehouseId,
      changes: expect.arrayContaining([
        { field: "quantity", from: "1000", to: "24" },
        { field: "customer", from: "Original customer" },
      ]),
    });
    const page = value(
      await call(world, jobScans.listJobScans, {
        warehouseId: world.warehouseId,
        filter: "ALL",
      }),
    );
    expect(page["items"]).toEqual([
      expect.objectContaining({ id: jobScanId, version: 2 }),
    ]);
  });

  it("replays a lost response once and refuses a stale competing edit without overwriting the winner", async () => {
    const { world, jobScanId, args } = await correctionSetup();
    await call(world, jobScans.updateJobScan, args);
    expect(
      value(await call(world, jobScans.updateJobScan, args)),
    ).toMatchObject({
      written: true,
      replayed: true,
    });
    error(
      await call(world, jobScans.updateJobScan, {
        ...args,
        requestId: "competing-edit",
        fields: { ...args.fields, quantity: 999 },
      }),
      "STALE_REVISION",
    );
    expect(await world.t.run((ctx) => ctx.db.get(jobScanId))).toMatchObject({
      quantity: 24,
      version: 2,
    });
    const history = value(
      await call(world, jobScans.listJobScanCorrections, {
        warehouseId: world.warehouseId,
        jobScanId,
      }),
    );
    expect(history["complete"]).toBe(true);
    expect(history["items"]).toHaveLength(1);
  });

  it("saves reviewed ticket fields and the resolved location atomically with one revision", async () => {
    const { world, jobScanId, args } = await correctionSetup();
    const { fields: _fields, ...command } = args;
    const foreign = await world.t.run(async (ctx) => {
      await ctx.db.patch(jobScanId, {
        mapped: false,
        locationId: undefined,
        zoneId: undefined,
      });
      return ctx.db.insert("locations", {
        orgId: world.orgA,
        warehouseId: world.warehouses.bravoA,
        code: "FOREIGN",
        locationType: "FLOOR_BLOCK",
        status: "ACTIVE",
      });
    });
    const snapshot = await world.t.run((ctx) => ctx.db.get(jobScanId));
    error(
      await call(world, jobScans.updateJobScan, {
        ...command,
        requestId: "foreign-destination",
        ticketPatch: { quantity: 24 },
        location: { locationId: foreign },
      }),
      "LOCATION_UNAVAILABLE",
    );
    expect(await world.t.run((ctx) => ctx.db.get(jobScanId))).toEqual(snapshot);

    const reviewed = {
      ...command,
      ticketPatch: { quantity: 24 },
      location: { locationId: world.locationId },
    };
    expect(id(await call(world, jobScans.updateJobScan, reviewed))).toBe(
      jobScanId,
    );
    expect(await world.t.run((ctx) => ctx.db.get(jobScanId))).toMatchObject({
      quantity: 24,
      mapped: true,
      locationId: world.locationId,
      buildingId: world.buildingId,
      floorId: world.floorId,
      source: "AI",
      version: 2,
    });
    expect(
      value(await call(world, jobScans.updateJobScan, reviewed)),
    ).toMatchObject({
      written: true,
      replayed: true,
    });
    const history = value(
      await call(world, jobScans.listJobScanCorrections, {
        warehouseId: world.warehouseId,
        jobScanId,
      }),
    );
    expect(history["items"]).toEqual([
      expect.objectContaining({
        changes: expect.arrayContaining([
          {
            field: "location",
            from: "Original dock label",
            to: "BLDG-A-F01-Z01",
          },
          { field: "quantity", from: "1000", to: "24" },
        ]),
      }),
    ]);
  });

  it("moves a saved scan without rewriting unreviewed legacy ticket values", async () => {
    const { world, jobScanId, args } = await correctionSetup();
    await world.t.run((ctx) =>
      ctx.db.patch(jobScanId, {
        partName: "  Legacy part name  ",
        quantity: 1000,
        mapped: false,
        locationId: undefined,
        zoneId: undefined,
      }),
    );
    const { fields: _fields, ...command } = args;
    id(
      await call(world, jobScans.updateJobScan, {
        ...command,
        location: { locationId: world.locationId },
      }),
    );
    expect(await world.t.run((ctx) => ctx.db.get(jobScanId))).toMatchObject({
      partName: "  Legacy part name  ",
      quantity: 1000,
      source: "AI",
      locationId: world.locationId,
      version: 2,
    });
    const history = value(
      await call(world, jobScans.listJobScanCorrections, {
        warehouseId: world.warehouseId,
        jobScanId,
      }),
    );
    expect(history["items"]).toEqual([
      expect.objectContaining({
        changes: [
          {
            field: "location",
            from: "Original dock label",
            to: "BLDG-A-F01-Z01",
          },
        ],
      }),
    ]);
  });

  it("invalidates an open correction when another operator remaps the ticket", async () => {
    const { world, jobScanId, args } = await correctionSetup();
    id(
      await call(world, jobScans.assignJobScanLocation, {
        warehouseId: world.warehouseId,
        requestId: "remap-before-correction",
        ids: [jobScanId],
        location: { locationId: world.locationId },
      }),
    );
    error(await call(world, jobScans.updateJobScan, args), "STALE_REVISION");
    expect(await world.t.run((ctx) => ctx.db.get(jobScanId))).toMatchObject({
      quantity: 1000,
      version: 2,
    });
    // The editor's own subscription follows the remapped record off its page.
    expect(
      value(
        await call(world, jobScans.listJobScanCorrections, {
          warehouseId: world.warehouseId,
          jobScanId,
        }),
      )["current"],
    ).toMatchObject({ version: 2, quantity: 1000 });
  });

  it("checks the entire reviewed remap selection before changing any ticket", async () => {
    const { world, jobScanId } = await correctionSetup();
    const secondId = await world.t.run((ctx) =>
      ctx.db.insert("finishedGoodsJobScans", {
        ...ticket,
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        locationText: "Second dock",
        mapped: false,
        version: 2,
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      }),
    );
    const snapshots = await world.t.run((ctx) =>
      Promise.all([ctx.db.get(jobScanId), ctx.db.get(secondId)]),
    );
    const assignments = {
      warehouseId: world.warehouseId,
      ids: [jobScanId, secondId],
      location: { locationId: world.locationId },
    };
    const selections = [
      [{ id: jobScanId, version: 1 }],
      [
        { id: jobScanId, version: 1 },
        { id: jobScanId, version: 1 },
      ],
      [
        { id: jobScanId, version: 1 },
        { id: secondId, version: 1 },
      ],
    ];
    for (const [index, expectedVersions] of selections.entries()) {
      error(
        await call(world, jobScans.assignJobScanLocation, {
          ...assignments,
          requestId: `stale-remap-${index}`,
          expectedVersions,
        }),
        "STALE_REVISION",
      );
      expect(
        await world.t.run((ctx) =>
          Promise.all([ctx.db.get(jobScanId), ctx.db.get(secondId)]),
        ),
      ).toEqual(snapshots);
    }
    id(
      await call(world, jobScans.assignJobScanLocation, {
        ...assignments,
        requestId: "reviewed-remap",
        expectedVersions: [
          { id: jobScanId, version: 1 },
          { id: secondId, version: 2 },
        ],
      }),
    );
    expect(
      await world.t.run((ctx) =>
        Promise.all([ctx.db.get(jobScanId), ctx.db.get(secondId)]),
      ),
    ).toEqual([
      expect.objectContaining({
        version: 2,
        locationCode: "BLDG-A-F01-Z01",
        mapped: true,
      }),
      expect.objectContaining({
        version: 3,
        locationCode: "BLDG-A-F01-Z01",
        mapped: true,
      }),
    ]);
  });

  it.each([
    [{ quantity: -1 }, "FIELD_INVALID"],
    [{ factoryQuantity: Number.NaN }, "REQUEST_IDENTITY_INVALID"],
    [{ customerQuantity: 1_000_000_001 }, "FIELD_INVALID"],
    [{ customer: "x".repeat(501) }, "FIELD_TOO_LONG"],
    [{ factoryOrder: "  " }, "FACTORY_ORDER_REQUIRED"],
  ])(
    "refuses invalid corrected metadata %j without changing the saved ticket",
    async (fields, code) => {
      const { world, jobScanId, args } = await correctionSetup();
      const before = await world.t.run((ctx) => ctx.db.get(jobScanId));
      error(
        await call(world, jobScans.updateJobScan, {
          ...args,
          fields: { ...args.fields, ...fields },
        }),
        code,
      );
      expect(await world.t.run((ctx) => ctx.db.get(jobScanId))).toEqual(before);
    },
  );

  it("denies correction without manage permission, authentication, or matching warehouse", async () => {
    const { world, args, jobScanId } = await correctionSetup("SUPERVISOR");
    expect(await call(world, jobScans.updateJobScan, args)).toMatchObject({
      ok: false,
    });
    await expect(
      call(world, jobScans.updateJobScan, args, false),
    ).rejects.toMatchObject({ data: { code: "ANONYMOUS" } });
    expect(await world.t.run((ctx) => ctx.db.get(jobScanId))).toMatchObject({
      quantity: 1000,
    });
    const admin = await correctionSetup();
    for (const warehouseId of [
      admin.world.warehouses.bravoA,
      admin.world.warehouses.alphaB,
    ]) {
      const foreignId = await admin.world.t.run((ctx) =>
        ctx.db.insert("finishedGoodsJobScans", {
          ...ticket,
          orgId:
            warehouseId === admin.world.warehouses.alphaB
              ? admin.world.orgB
              : admin.world.orgA,
          warehouseId,
          mapped: false,
          locationText: "Foreign dock",
          createdAt: 1,
          createdByUserId: admin.world.userA,
          updatedAt: 1,
          updatedByUserId: admin.world.userA,
        }),
      );
      error(
        await call(admin.world, jobScans.updateJobScan, {
          ...admin.args,
          jobScanId: foreignId,
          requestId: `foreign-${warehouseId}`,
        }),
        "NOT_FOUND",
      );
      expect(
        value(
          await call(admin.world, jobScans.listJobScanCorrections, {
            warehouseId: admin.world.warehouseId,
            jobScanId: foreignId,
          }),
        ),
      ).toBeNull();
      expect(
        await admin.world.t.run((ctx) => ctx.db.get(foreignId)),
      ).toMatchObject({ quantity: 1000 });
    }
  });
});
const listPage = async (
  world: Awaited<ReturnType<typeof setup>>,
  args: Record<string, unknown>,
) =>
  value(
    await call(world, jobScans.listJobScans, {
      warehouseId: world.warehouseId,
      filter: "ALL",
      ...args,
    }),
  ) as unknown as {
    items: { factoryOrder: string }[];
    continueCursor: string;
    isDone: boolean;
  };
const list = async (
  world: Awaited<ReturnType<typeof setup>>,
  filter: "ALL" | "MAPPED" | "UNMAPPED",
  search?: string,
) =>
  value(
    await call(world, jobScans.listJobScans, {
      warehouseId: world.warehouseId,
      filter,
      ...(search ? { search } : {}),
    }),
  ).items as unknown as {
    id: string;
    mapped: boolean;
    locationCode?: string;
  }[];

describe("finished goods job scans", () => {
  it("saves unmapped tickets, allows duplicate job numbers, and maps them later", async () => {
    const world = await setup();
    id(
      await call(world, jobScans.saveJobScans, {
        warehouseId: world.warehouseId,
        requestId: "save-1",
        locationText: "Dock corner by gate 3",
        items: [ticket, { ...ticket, productBarcodeText: "FBN-OTHER" }],
      }),
    );
    expect(await list(world, "UNMAPPED")).toHaveLength(2);
    expect(await list(world, "MAPPED")).toHaveLength(0);
    expect(await list(world, "ALL", "other")).toHaveLength(1);

    const ids = (await list(world, "UNMAPPED")).map((scan) => scan.id);
    id(
      await call(world, jobScans.assignJobScanLocation, {
        warehouseId: world.warehouseId,
        requestId: "assign-1",
        ids,
        location: { zoneId: world.zoneId },
      }),
    );
    const mapped = await list(world, "MAPPED");
    expect(mapped).toHaveLength(2);
    expect(mapped[0]).toMatchObject({
      mapped: true,
      locationCode: "BLDG-A-F01-Z01",
    });
  });

  it("saves mapped tickets and validates required fields", async () => {
    const world = await setup();
    id(
      await call(world, jobScans.saveJobScans, {
        warehouseId: world.warehouseId,
        requestId: "save-mapped",
        locationText: "",
        location: { zoneId: world.zoneId },
        items: [ticket],
      }),
    );
    expect(await list(world, "MAPPED")).toHaveLength(1);
    expect(await list(world, "MAPPED", "fg-1")).toMatchObject([
      { locationName: "FG-1", locationCode: "BLDG-A-F01-Z01" },
    ]);
    error(
      await call(world, jobScans.saveJobScans, {
        warehouseId: world.warehouseId,
        requestId: "save-invalid",
        locationText: "A",
        items: [{ ...ticket, productBarcodeText: " " }],
      }),
      "PRODUCT_BARCODE_REQUIRED",
    );
    error(
      await call(world, jobScans.saveJobScans, {
        warehouseId: world.warehouseId,
        requestId: "save-no-location",
        locationText: " ",
        items: [ticket],
      }),
      "LOCATION_REQUIRED",
    );
  });

  it("deletes mapped and unmapped records, audits the command, and replays retries", async () => {
    const world = await setup();
    for (const mapped of [false, true]) {
      id(
        await call(world, jobScans.saveJobScans, {
          warehouseId: world.warehouseId,
          requestId: `save-delete-${mapped}`,
          locationText: "Dock",
          ...(mapped ? { location: { zoneId: world.zoneId } } : {}),
          items: [ticket, ticket],
        }),
      );
    }
    const [unmapped] = await list(world, "UNMAPPED");
    const [mapped] = await list(world, "MAPPED");
    const args = {
      warehouseId: world.warehouseId,
      requestId: "delete-selection",
      ids: [unmapped!.id, mapped!.id, mapped!.id],
    };
    expect(id(await call(world, jobScans.deleteJobScans, args))).toBe(
      unmapped!.id,
    );
    expect(await list(world, "UNMAPPED")).toHaveLength(1);
    expect(await list(world, "MAPPED")).toHaveLength(1);
    expect(
      value(await call(world, jobScans.deleteJobScans, args)),
    ).toMatchObject({
      written: true,
      replayed: true,
    });
    const audit = await world.t.run(async (ctx) =>
      (await ctx.db.query("auditEvents").collect()).filter(
        (event) => event.action === "finishedGoods.jobScan.delete",
      ),
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      outcome: "ALLOWED",
      entityId: unmapped!.id,
      warehouseId: world.warehouseId,
      actorUserId: world.userA,
    });
  });

  it("archives reversibly out of every live read and restores the same identity with audit", async () => {
    const world = await setup();
    id(
      await call(world, jobScans.saveJobScans, {
        warehouseId: world.warehouseId,
        requestId: "save-archive",
        locationText: "",
        location: { zoneId: world.zoneId },
        items: [
          { ...ticket, factoryOrder: "FO-A1", customer: "Named customer" },
          { ...ticket, factoryOrder: "FO-A2" },
        ],
      }),
    );
    const rows = await list(world, "ALL");
    const target = rows.find(
      (row) => (row as { factoryOrder?: string }).factoryOrder === "FO-A1",
    )!;
    const before = await world.t.run((ctx) =>
      ctx.db.get(target.id as Id<"finishedGoodsJobScans">),
    );
    expect(before?.customerReviewPending).toBe(true);
    const archiveArgs = {
      warehouseId: world.warehouseId,
      requestId: "archive-1",
      ids: [target.id],
      expectedVersions: [{ id: target.id, version: 1 }],
      reason: " Duplicate ",
    };
    // A stale reviewed version refuses before any write.
    error(
      await call(world, jobScans.archiveJobScans, {
        ...archiveArgs,
        requestId: "archive-stale",
        expectedVersions: [{ id: target.id, version: 7 }],
      }),
      "STALE_REVISION",
    );
    expect(id(await call(world, jobScans.archiveJobScans, archiveArgs))).toBe(
      target.id,
    );
    expect(
      value(await call(world, jobScans.archiveJobScans, archiveArgs)),
    ).toMatchObject({ written: true, replayed: true });
    const archived = await world.t.run((ctx) =>
      ctx.db.get(target.id as Id<"finishedGoodsJobScans">),
    );
    expect(archived).toMatchObject({
      voided: true,
      voidReason: "Duplicate",
      voidedByUserId: world.userA,
      version: 2,
      // Leaves the "Names to review" queue while archived.
      customerReviewPending: false,
    });
    // Live views, search and remap exclude it; the archived view shows it.
    expect((await list(world, "ALL")).map((row) => row.id)).not.toContain(
      target.id,
    );
    expect(await list(world, "ALL", "FO-A1")).toEqual([]);
    const archivedPage = await listPage(world, { archived: true });
    expect(archivedPage.items).toEqual([
      expect.objectContaining({
        factoryOrder: "FO-A1",
        archiveReason: "Duplicate",
        archivedAt: expect.any(Number),
        version: 2,
      }),
    ]);
    error(
      await call(world, jobScans.assignJobScanLocation, {
        warehouseId: world.warehouseId,
        requestId: "assign-archived",
        ids: [target.id],
        location: { zoneId: world.zoneId },
      }),
      "ALREADY_ARCHIVED",
    );
    error(
      await call(world, jobScans.archiveJobScans, {
        ...archiveArgs,
        requestId: "archive-again",
        expectedVersions: [{ id: target.id, version: 2 }],
      }),
      "ALREADY_ARCHIVED",
    );
    // Restore rechecks the mapped location before any write.
    await world.t.run((ctx) =>
      ctx.db.patch(world.locationId, { status: "INACTIVE" }),
    );
    error(
      await call(world, jobScans.restoreJobScans, {
        warehouseId: world.warehouseId,
        requestId: "restore-inactive",
        ids: [target.id],
        expectedVersions: [{ id: target.id, version: 2 }],
      }),
      "LOCATION_UNAVAILABLE",
    );
    await world.t.run((ctx) =>
      ctx.db.patch(world.locationId, { status: "ACTIVE" }),
    );
    expect(
      id(
        await call(world, jobScans.restoreJobScans, {
          warehouseId: world.warehouseId,
          requestId: "restore-1",
          ids: [target.id],
          expectedVersions: [{ id: target.id, version: 2 }],
        }),
      ),
    ).toBe(target.id);
    const restored = await world.t.run((ctx) =>
      ctx.db.get(target.id as Id<"finishedGoodsJobScans">),
    );
    expect(restored).toMatchObject({
      _id: target.id,
      version: 3,
      mapped: true,
      customerReviewPending: true,
    });
    for (const field of ["voided", "voidReason", "voidedAt", "voidedByUserId"])
      expect(restored).not.toHaveProperty(field);
    expect((await list(world, "ALL")).map((row) => row.id)).toContain(
      target.id,
    );
    expect((await listPage(world, { archived: true })).items).toEqual([]);
    const audit = await world.t.run(async (ctx) =>
      (await ctx.db.query("auditEvents").collect()).filter(
        (event) =>
          event.outcome === "ALLOWED" &&
          (event.action === "finishedGoods.jobScan.archive" ||
            event.action === "finishedGoods.jobScan.restore"),
      ),
    );
    expect(audit.map((event) => event.action)).toEqual([
      "finishedGoods.jobScan.archive",
      "finishedGoods.jobScan.restore",
    ]);
    expect(audit[0]!.changes).toEqual([
      { field: "archived", to: "1" },
      { field: "ids", to: JSON.stringify([target.id]) },
      { field: "reason", to: "Duplicate" },
    ]);
  });

  it("purges only reviewed archived rows at their version and audits every affected ID", async () => {
    const world = await setup();
    id(
      await call(world, jobScans.saveJobScans, {
        warehouseId: world.warehouseId,
        requestId: "save-purge",
        locationText: "Dock",
        items: [
          { ...ticket, factoryOrder: "FO-P1" },
          { ...ticket, factoryOrder: "FO-P2" },
        ],
      }),
    );
    const rows = await list(world, "ALL");
    const ids = rows.map((row) => row.id);
    id(
      await call(world, jobScans.archiveJobScans, {
        warehouseId: world.warehouseId,
        requestId: "archive-both",
        ids,
        expectedVersions: ids.map((rowId) => ({ id: rowId, version: 1 })),
      }),
    );
    // Another session restores one row: a purge reviewed before that refuses
    // as a whole and leaves the restored live row untouched.
    id(
      await call(world, jobScans.restoreJobScans, {
        warehouseId: world.warehouseId,
        requestId: "restore-one",
        ids: [ids[0]!],
        expectedVersions: [{ id: ids[0]!, version: 2 }],
      }),
    );
    const stale = {
      warehouseId: world.warehouseId,
      requestId: "purge-stale",
      ids,
      expectedVersions: ids.map((rowId) => ({ id: rowId, version: 2 })),
    };
    error(
      await call(world, jobScans.purgeArchivedJobScans, stale),
      "STALE_REVISION",
    );
    // Even at the restored row's new version it is no longer archived.
    error(
      await call(world, jobScans.purgeArchivedJobScans, {
        ...stale,
        requestId: "purge-live",
        expectedVersions: [
          { id: ids[0]!, version: 3 },
          { id: ids[1]!, version: 2 },
        ],
      }),
      "NOT_ARCHIVED",
    );
    expect(
      await world.t.run((ctx) =>
        ctx.db.get(ids[0]! as Id<"finishedGoodsJobScans">),
      ),
    ).toMatchObject({ version: 3 });
    expect(
      await world.t.run((ctx) =>
        ctx.db.get(ids[1]! as Id<"finishedGoodsJobScans">),
      ),
    ).toMatchObject({ voided: true });
    const eligible = {
      warehouseId: world.warehouseId,
      requestId: "purge-eligible",
      ids: [ids[1]!],
      expectedVersions: [{ id: ids[1]!, version: 2 }],
    };
    expect(
      id(await call(world, jobScans.purgeArchivedJobScans, eligible)),
    ).toBe(ids[1]);
    expect(
      value(await call(world, jobScans.purgeArchivedJobScans, eligible)),
    ).toMatchObject({ written: true, replayed: true });
    expect(
      await world.t.run((ctx) =>
        ctx.db.get(ids[1]! as Id<"finishedGoodsJobScans">),
      ),
    ).toBeNull();
    expect((await list(world, "ALL")).map((row) => row.id)).toEqual([ids[0]]);
    const audits = await world.t.run(async (ctx) =>
      (await ctx.db.query("auditEvents").collect()).filter(
        (event) =>
          event.outcome === "ALLOWED" &&
          event.action.startsWith("finishedGoods.jobScan."),
      ),
    );
    const idsOf = (action: string) =>
      JSON.parse(
        audits
          .find((event) => event.action === action)!
          .changes!.find((change) => change.field === "ids")!.to!,
      );
    expect(idsOf("finishedGoods.jobScan.archive").sort()).toEqual(
      [...ids].sort(),
    );
    expect(idsOf("finishedGoods.jobScan.restore")).toEqual([ids[0]]);
    expect(idsOf("finishedGoods.jobScan.purge")).toEqual([ids[1]]);
  });

  it("refuses archived rows, their corrections and archive metadata to readers without manage permission", async () => {
    const world = await setup("SUPERVISOR");
    const archivedId = await world.t.run((ctx) =>
      ctx.db.insert("finishedGoodsJobScans", {
        ...ticket,
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        mapped: false,
        locationText: "Dock",
        imageUrl: "https://example.com/private.webp",
        aiRaw: "{private}",
        voided: true,
        voidReason: "Private reason",
        voidedAt: 5,
        voidedByUserId: world.userA,
        version: 2,
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 5,
        updatedByUserId: world.userA,
      }),
    );
    expect(await listPage(world, { archived: true })).toMatchObject({
      items: [],
      archivedAccess: "DENIED",
    });
    expect(
      value(
        await call(world, jobScans.listJobScanCorrections, {
          warehouseId: world.warehouseId,
          jobScanId: archivedId,
        }),
      ),
    ).toBeNull();
    // Live views never include it either.
    expect(await list(world, "ALL")).toEqual([]);
    // A manager sees the scoped archive actor, date and reason.
    const admin = await setup();
    await admin.t.run((ctx) =>
      ctx.db.insert("finishedGoodsJobScans", {
        ...ticket,
        orgId: admin.orgA,
        warehouseId: admin.warehouseId,
        mapped: false,
        locationText: "Dock",
        voided: true,
        voidReason: "Duplicate",
        voidedAt: 5,
        voidedByUserId: admin.userA,
        version: 2,
        createdAt: 1,
        createdByUserId: admin.userA,
        updatedAt: 5,
        updatedByUserId: admin.userA,
      }),
    );
    expect((await listPage(admin, { archived: true })).items).toEqual([
      expect.objectContaining({
        archivedAt: 5,
        archiveReason: "Duplicate",
        archivedByName: "Fixture A",
      }),
    ]);
  });

  it("links a ticket only to an explicitly chosen same-warehouse product or batch, once per batch", async () => {
    const world = await setup();
    const seeded = await world.t.run(async (ctx) => {
      const stamps = {
        createdAt: 1,
        createdByUserId: world.userA,
        updatedAt: 1,
        updatedByUserId: world.userA,
      };
      const product = (
        warehouseId: Id<"warehouses">,
        sku: string,
        status: "ACTIVE" | "ARCHIVED" = "ACTIVE",
      ) =>
        ctx.db.insert("finishedGoodsProducts", {
          orgId: world.orgA,
          warehouseId,
          sku,
          name: `Product ${sku}`,
          unit: "pcs",
          storageFormat: "PALLET",
          storageCondition: "Dry",
          status,
          ...stamps,
        });
      const batch = (
        warehouseId: Id<"warehouses">,
        productId: Id<"finishedGoodsProducts">,
        lot: string,
      ) =>
        ctx.db.insert("finishedGoodsBatches", {
          orgId: world.orgA,
          warehouseId,
          productId,
          revision: 1,
          status: "CREATED",
          storageFormat: "PALLET",
          lot,
          packages: [],
          ...stamps,
        });
      const productId = await product(
        world.warehouseId,
        "FBN-BXVMI004-BOX-00F",
      );
      const otherProduct = await product(world.warehouseId, "OTHER-SKU");
      const foreignProduct = await product(
        world.warehouses.bravoA,
        "FBN-BXVMI004-BOX-00F",
      );
      await product(world.warehouseId, "ARCHIVED-SKU", "ARCHIVED");
      return {
        productId,
        otherProduct,
        foreignProduct,
        lotBatch: await batch(world.warehouseId, productId, "FO69070073"),
        otherBatch: await batch(world.warehouseId, productId, "LOT-2"),
        foreignBatch: await batch(
          world.warehouses.bravoA,
          foreignProduct,
          "FO69070073",
        ),
        wrongProductBatch: await batch(world.warehouseId, otherProduct, "X"),
      };
    });
    id(
      await call(world, jobScans.saveJobScans, {
        warehouseId: world.warehouseId,
        requestId: "save-link",
        locationText: "Dock",
        items: [ticket, { ...ticket, factoryOrder: "FO-SECOND" }],
      }),
    );
    const [second, first] = await list(world, "ALL");
    // Older/unlinked tickets stay readable without a link.
    expect(first).not.toHaveProperty("link");
    const candidates = value(
      await call(world, jobScans.jobScanLinkCandidates, {
        warehouseId: world.warehouseId,
        jobScanId: first!.id,
      }),
    ) as unknown as {
      products: {
        productId: string;
        batches: { batchId: string; lotMatches: boolean }[];
      }[];
    };
    // Suggestions: same-warehouse active SKU match only, lot flagged.
    expect(candidates.products.map((p) => p.productId)).toEqual([
      seeded.productId,
    ]);
    expect(
      candidates.products[0]!.batches.find(
        (b) => b.batchId === seeded.lotBatch,
      ),
    ).toMatchObject({ lotMatches: true });
    const base = {
      warehouseId: world.warehouseId,
      jobScanId: first!.id,
      expectedVersion: 1,
      productId: seeded.productId,
      // The reviewed candidate revisions (seeded at updatedAt 1).
      expectedProductUpdatedAt: 1,
      expectedBatchUpdatedAt: 1,
      expectedProductName: "Product FBN-BXVMI004-BOX-00F",
      expectedBatchRevision: 1,
      expectedBatchLot: "FO69070073",
      expectedBatchStatus: "CREATED",
    };
    // Fail closed: a link without the reviewed product revision, or after a
    // same-ID product/batch changed (name, lot…), is refused.
    const { expectedProductUpdatedAt: _p, ...unreviewed } = base;
    error(
      await call(world, jobScans.linkJobScan, {
        ...unreviewed,
        requestId: "link-unreviewed",
      }),
      "STALE_REVISION",
    );
    await world.t.run((ctx) =>
      ctx.db.patch(seeded.otherBatch, { lot: "RENAMED", updatedAt: 2 }),
    );
    error(
      await call(world, jobScans.linkJobScan, {
        ...base,
        batchId: seeded.otherBatch,
        requestId: "link-batch-changed",
      }),
      "STALE_REVISION",
    );
    await world.t.run((ctx) =>
      ctx.db.patch(seeded.productId, { name: "Renamed", updatedAt: 2 }),
    );
    error(
      await call(world, jobScans.linkJobScan, {
        ...base,
        requestId: "link-product-changed",
      }),
      "STALE_REVISION",
    );
    // Same-millisecond writes keep updatedAt equal: the material values and
    // the batch revision still refuse a link reviewed before them.
    await world.t.run((ctx) =>
      ctx.db.patch(seeded.productId, { updatedAt: 1 }),
    );
    error(
      await call(world, jobScans.linkJobScan, {
        ...base,
        requestId: "link-product-same-ms",
      }),
      "STALE_REVISION",
    );
    await world.t.run((ctx) =>
      ctx.db.patch(seeded.productId, { name: "Product FBN-BXVMI004-BOX-00F" }),
    );
    await world.t.run((ctx) =>
      ctx.db.patch(seeded.lotBatch, { lot: "SAME-MS", revision: 2 }),
    );
    error(
      await call(world, jobScans.linkJobScan, {
        ...base,
        batchId: seeded.lotBatch,
        requestId: "link-batch-same-ms",
      }),
      "STALE_REVISION",
    );
    await world.t.run((ctx) =>
      ctx.db.patch(seeded.lotBatch, { lot: "FO69070073", revision: 1 }),
    );
    for (const [requestId, extra, code] of [
      [
        "link-foreign-product",
        { productId: seeded.foreignProduct },
        "LINK_TARGET_UNAVAILABLE",
      ],
      [
        "link-foreign-batch",
        { batchId: seeded.foreignBatch },
        "LINK_TARGET_UNAVAILABLE",
      ],
      [
        "link-wrong-batch",
        { batchId: seeded.wrongProductBatch },
        "LINK_TARGET_UNAVAILABLE",
      ],
      ["link-stale", { expectedVersion: 9 }, "STALE_REVISION"],
      // Same warehouse, but not a candidate: its SKU is not the ticket's.
      [
        "link-other-sku",
        { productId: seeded.otherProduct },
        "LINK_TARGET_UNAVAILABLE",
      ],
    ] as const)
      error(
        await call(world, jobScans.linkJobScan, {
          ...base,
          ...extra,
          requestId,
        }),
        code,
      );
    const linkArgs = {
      ...base,
      batchId: seeded.lotBatch,
      requestId: "link-ok",
    };
    expect(id(await call(world, jobScans.linkJobScan, linkArgs))).toBe(
      first!.id,
    );
    expect(
      value(await call(world, jobScans.linkJobScan, linkArgs)),
    ).toMatchObject({
      written: true,
      replayed: true,
    });
    const linked = (await list(world, "ALL")).find(
      (row) => row.id === first!.id,
    ) as unknown as {
      version: number;
      link: Record<string, unknown>;
    };
    expect(linked.link).toMatchObject({
      productId: seeded.productId,
      batchId: seeded.lotBatch,
      sku: "FBN-BXVMI004-BOX-00F",
      lot: "FO69070073",
      available: true,
    });
    // An inactive product, or a batch moved to another product, reads as
    // unavailable while the stored link is kept for reconciliation.
    const linkOf = async () =>
      (
        (await list(world, "ALL")).find(
          (row) => row.id === first!.id,
        ) as unknown as {
          link: { available: boolean };
        }
      ).link;
    await world.t.run((ctx) =>
      ctx.db.patch(seeded.productId, { status: "DRAFT" }),
    );
    expect(await linkOf()).toMatchObject({
      available: false,
      batchId: seeded.lotBatch,
    });
    await world.t.run((ctx) =>
      ctx.db.patch(seeded.productId, { status: "ACTIVE" }),
    );
    await world.t.run((ctx) =>
      ctx.db.patch(seeded.lotBatch, { productId: seeded.otherProduct }),
    );
    expect(await linkOf()).toMatchObject({ available: false });
    await world.t.run((ctx) =>
      ctx.db.patch(seeded.lotBatch, { productId: seeded.productId }),
    );
    expect(await linkOf()).toMatchObject({ available: true });
    // One batch belongs to one ticket; a linked ticket must unlink first.
    error(
      await call(world, jobScans.linkJobScan, {
        ...base,
        jobScanId: second!.id,
        batchId: seeded.lotBatch,
        requestId: "link-taken",
      }),
      "LINK_EXISTS",
    );
    error(
      await call(world, jobScans.linkJobScan, {
        ...base,
        expectedVersion: linked.version,
        batchId: seeded.otherBatch,
        requestId: "link-again",
      }),
      "LINK_EXISTS",
    );
    expect(
      id(
        await call(world, jobScans.unlinkJobScan, {
          warehouseId: world.warehouseId,
          jobScanId: first!.id,
          expectedVersion: linked.version,
          requestId: "unlink",
        }),
      ),
    ).toBe(first!.id);
    expect(
      (await list(world, "ALL")).find((row) => row.id === first!.id),
    ).not.toHaveProperty("link");
    // Archived tickets cannot be linked or unlinked.
    expect(
      id(
        await call(world, jobScans.linkJobScan, {
          ...base,
          jobScanId: second!.id,
          expectedVersion: 1,
          requestId: "link-second-before-archive",
        }),
      ),
    ).toBe(second!.id);
    id(
      await call(world, jobScans.archiveJobScans, {
        warehouseId: world.warehouseId,
        requestId: "archive-second",
        ids: [second!.id],
        expectedVersions: [{ id: second!.id, version: 2 }],
      }),
    );
    error(
      await call(world, jobScans.linkJobScan, {
        ...base,
        jobScanId: second!.id,
        expectedVersion: 3,
        requestId: "link-archived",
      }),
      "ALREADY_ARCHIVED",
    );
    error(
      await call(world, jobScans.unlinkJobScan, {
        warehouseId: world.warehouseId,
        jobScanId: second!.id,
        expectedVersion: 3,
        requestId: "unlink-archived",
      }),
      "ALREADY_ARCHIVED",
    );
    const archivedSecond = await world.t.run((ctx) =>
      ctx.db.get(second!.id as never),
    );
    expect(archivedSecond).toMatchObject({
      linkedProductId: seeded.productId,
      version: 3,
      voided: true,
    });
  });

  it("rejects a mixed selection from another warehouse or tenant before deleting anything", async () => {
    const world = await setup();
    const scanId = id(
      await call(world, jobScans.saveJobScans, {
        warehouseId: world.warehouseId,
        requestId: "save-protected",
        locationText: "Dock",
        items: [ticket],
      }),
    );
    for (const warehouseId of [
      world.warehouses.bravoA,
      world.warehouses.alphaB,
    ]) {
      const foreignId = await world.t.run(async (ctx) =>
        ctx.db.insert("finishedGoodsJobScans", {
          ...ticket,
          orgId:
            warehouseId === world.warehouses.alphaB ? world.orgB : world.orgA,
          warehouseId,
          locationText: "Other warehouse",
          mapped: false,
          createdAt: Date.now(),
          createdByUserId: world.userA,
          updatedAt: Date.now(),
          updatedByUserId: world.userA,
        }),
      );
      error(
        await call(world, jobScans.deleteJobScans, {
          warehouseId: world.warehouseId,
          requestId: `delete-foreign-${warehouseId}`,
          ids: [scanId, foreignId],
        }),
        "NOT_FOUND",
      );
      expect(await list(world, "ALL")).toHaveLength(1);
      expect(await world.t.run((ctx) => ctx.db.get(foreignId))).not.toBeNull();
    }
  });

  it("rejects missing records and invalid selection sizes", async () => {
    const world = await setup();
    const scanId = id(
      await call(world, jobScans.saveJobScans, {
        warehouseId: world.warehouseId,
        requestId: "save-missing",
        locationText: "Dock",
        items: [ticket, ticket],
      }),
    );
    const otherId = (await list(world, "ALL")).find(
      (scan) => scan.id !== scanId,
    )!.id;
    id(
      await call(world, jobScans.deleteJobScans, {
        warehouseId: world.warehouseId,
        requestId: "delete-once",
        ids: [scanId],
      }),
    );
    for (const [requestId, ids, code] of [
      ["delete-empty", [], "SCAN_GROUP_SIZE_INVALID"],
      [
        "delete-too-many",
        Array.from({ length: 301 }, () => otherId),
        "SCAN_GROUP_SIZE_INVALID",
      ],
      ["delete-missing", [otherId, scanId], "NOT_FOUND"],
    ] as const) {
      error(
        await call(world, jobScans.deleteJobScans, {
          warehouseId: world.warehouseId,
          requestId,
          ids,
        }),
        code,
      );
    }
    expect(await list(world, "ALL")).toHaveLength(1);
  });

  it("denies deletion without manage permission or authentication", async () => {
    const world = await setup("SUPERVISOR");
    const scanId = await world.t.run(async (ctx) =>
      ctx.db.insert("finishedGoodsJobScans", {
        ...ticket,
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        locationText: "Dock",
        mapped: false,
        createdAt: Date.now(),
        createdByUserId: world.userA,
        updatedAt: Date.now(),
        updatedByUserId: world.userA,
      }),
    );
    const args = {
      warehouseId: world.warehouseId,
      requestId: "delete-denied",
      ids: [scanId],
    };
    expect(await call(world, jobScans.deleteJobScans, args)).toMatchObject({
      ok: false,
    });
    await expect(
      call(world, jobScans.deleteJobScans, args, false),
    ).rejects.toMatchObject({
      data: { code: "ANONYMOUS" },
    });
    expect(await list(world, "ALL")).toHaveLength(1);
  });

  it("lists exactly one save's records by its explicit receipt, even beside a same-millisecond save", async () => {
    const world = await setup();
    const save = (
      requestId: string,
      items: (typeof ticket)[],
      mapped = false,
    ) =>
      call(world, jobScans.saveJobScans, {
        warehouseId: world.warehouseId,
        requestId,
        locationText: mapped ? "" : "Dock",
        ...(mapped ? { location: { zoneId: world.zoneId } } : {}),
        items,
      });
    const receiptArgs = {
      warehouseId: world.warehouseId,
      requestId: "save-receipt",
      locationText: "",
      location: { zoneId: world.zoneId },
      items: [
        { ...ticket, factoryOrder: "FO-R1" },
        { ...ticket, factoryOrder: "FO-R2" },
        { ...ticket, factoryOrder: "FO-R3" },
      ],
    };
    const first = id(await call(world, jobScans.saveJobScans, receiptArgs));
    id(await save("save-other", [{ ...ticket, factoryOrder: "FO-OTHER" }]));
    // Synthetic same-instant save by the same actor: identical createdAt.
    await world.t.run(async (ctx) => {
      const anchor = await ctx.db.get(first as Id<"finishedGoodsJobScans">);
      for (const row of await ctx.db.query("finishedGoodsJobScans").collect())
        if (row.factoryOrder === "FO-OTHER")
          await ctx.db.patch(row._id, { createdAt: anchor!.createdAt });
    });
    const receipt = () =>
      listPage(world, {
        filter: "UNMAPPED",
        search: "nothing-matches",
        saveRequestId: "save-receipt",
      }) as Promise<
        Awaited<ReturnType<typeof listPage>> & {
          receipt: Record<string, unknown>;
        }
      >;
    let page = await receipt();
    expect(page.items.map((item) => item.factoryOrder).sort()).toEqual([
      "FO-R1",
      "FO-R2",
      "FO-R3",
    ]);
    expect(page.receipt).toEqual({
      found: true,
      total: 3,
      archived: 0,
      removed: 0,
    });
    // An exact successful replay returns the same result and receipt.
    expect(
      value(await call(world, jobScans.saveJobScans, receiptArgs)),
    ).toMatchObject({ written: true, replayed: true, documentId: first });
    expect(
      await world.t.run(async (ctx) =>
        (await ctx.db.query("finishedGoodsJobScanReceipts").collect()).map(
          (row) => row.requestId,
        ),
      ),
    ).toEqual(["save-receipt", "save-other"]);
    // Archiving the first row and deleting another never re-anchors the
    // receipt on an arbitrary row: the rest stays exact and counted.
    const [r1, r2] = page.items as unknown as { id: string; version: number }[];
    id(
      await call(world, jobScans.archiveJobScans, {
        warehouseId: world.warehouseId,
        requestId: "archive-r1",
        ids: [first],
        expectedVersions: [
          {
            id: first,
            version: [r1, r2].find((row) => row!.id === first)!.version,
          },
        ],
      }),
    );
    const deleted = [r1, r2].find((row) => row!.id !== first)!.id;
    id(
      await call(world, jobScans.deleteJobScans, {
        warehouseId: world.warehouseId,
        requestId: "delete-one",
        ids: [deleted],
      }),
    );
    page = await receipt();
    expect(page.items).toHaveLength(1);
    expect(page.receipt).toEqual({
      found: true,
      total: 3,
      archived: 1,
      removed: 1,
    });
    // Unknown or pending requests, another actor's receipt and another
    // warehouse list nothing.
    for (const saveRequestId of ["missing", "x".repeat(201), "  "])
      expect(await listPage(world, { saveRequestId })).toMatchObject({
        items: [],
        receipt: { found: false },
      });
    await world.t.run(async (ctx) => {
      const other = await ctx.db.insert("users", {
        clerkUserId: "user_fixture_other",
        displayName: "Other",
        status: "ACTIVE",
      });
      const row = (
        await ctx.db.query("finishedGoodsJobScanReceipts").collect()
      ).find((item) => item.requestId === "save-other")!;
      await ctx.db.patch(row._id, { actorUserId: other });
    });
    expect(
      await listPage(world, { saveRequestId: "save-other" }),
    ).toMatchObject({ items: [], receipt: { found: false } });
    await world.t.run(async (ctx) => {
      const row = (
        await ctx.db.query("finishedGoodsJobScanReceipts").collect()
      ).find((item) => item.requestId === "save-receipt")!;
      await ctx.db.insert("finishedGoodsJobScanReceipts", {
        ...row,
        _id: undefined,
        _creationTime: undefined,
        warehouseId: world.warehouses.bravoA,
        requestId: "foreign-receipt",
      } as never);
    });
    expect(
      await listPage(world, { saveRequestId: "foreign-receipt" }),
    ).toMatchObject({ items: [], receipt: { found: false } });
  });

  it("replays job scan commands only for the original actor and never reuses a receipt identity", async () => {
    const world = await setup();
    const args = {
      warehouseId: world.warehouseId,
      requestId: "save-actor",
      locationText: "Dock",
      items: [{ ...ticket, factoryOrder: "FO-ACTOR" }],
    };
    const first = id(await call(world, jobScans.saveJobScans, args));
    // Synthetic: the stored request now belongs to another manager. The same
    // request ID and arguments must not replay their result to this actor.
    const otherUser = await world.t.run((ctx) =>
      ctx.db.insert("users", {
        clerkUserId: "user_fixture_other",
        displayName: "Other",
        status: "ACTIVE",
      }),
    );
    const record = await world.t.run(async (ctx) =>
      (await ctx.db.query("idempotencyRecords").collect()).find(
        (row) => row.requestId === "save-actor",
      ),
    );
    await world.t.run((ctx) =>
      ctx.db.patch(record!._id, { actorUserId: otherUser }),
    );
    error(
      await call(world, jobScans.saveJobScans, args),
      "REQUEST_ARGUMENT_CONFLICT",
    );
    await world.t.run((ctx) =>
      ctx.db.patch(record!._id, { actorUserId: world.userA }),
    );
    expect(value(await call(world, jobScans.saveJobScans, args))).toMatchObject(
      {
        replayed: true,
        documentId: first,
      },
    );
    // After the generic dedupe window expires, the durable receipt still
    // blocks a second save (and receipt) under the same request ID.
    await world.t.run((ctx) => ctx.db.patch(record!._id, { expiresAt: 1 }));
    error(
      await call(world, jobScans.saveJobScans, args),
      "REQUEST_IDENTITY_REUSED",
    );
    const receipts = await world.t.run(async (ctx) =>
      (await ctx.db.query("finishedGoodsJobScanReceipts").collect()).filter(
        (row) => row.requestId === "save-actor",
      ),
    );
    expect(receipts).toHaveLength(1);
    expect(
      (await list(world, "ALL")).filter(
        (row) => (row as { factoryOrder?: string }).factoryOrder === "FO-ACTOR",
      ),
    ).toHaveLength(1);
    // Archive replays are actor-bound the same way.
    const archiveArgs = {
      warehouseId: world.warehouseId,
      requestId: "archive-actor",
      ids: [first],
      expectedVersions: [{ id: first, version: 1 }],
    };
    id(await call(world, jobScans.archiveJobScans, archiveArgs));
    await world.t.run(async (ctx) => {
      const row = (await ctx.db.query("idempotencyRecords").collect()).find(
        (item) => item.requestId === "archive-actor",
      );
      await ctx.db.patch(row!._id, { actorUserId: otherUser });
    });
    error(
      await call(world, jobScans.archiveJobScans, archiveArgs),
      "REQUEST_ARGUMENT_CONFLICT",
    );
  });

  it("pages through records newest first, with and without search", async () => {
    const world = await setup();
    id(
      await call(world, jobScans.saveJobScans, {
        warehouseId: world.warehouseId,
        requestId: "save-many",
        locationText: "Dock",
        items: Array.from({ length: 5 }, (_, n) => ({
          ...ticket,
          factoryOrder: `FO${n}`,
        })),
      }),
    );
    const first = await listPage(world, { pageSize: 2 });
    expect(first.items).toHaveLength(2);
    expect(first.isDone).toBe(false);
    const second = await listPage(world, {
      pageSize: 2,
      cursor: first.continueCursor,
    });
    expect(second.items).toHaveLength(2);
    const third = await listPage(world, {
      pageSize: 2,
      cursor: second.continueCursor,
    });
    expect(third.items).toHaveLength(1);
    expect(third.isDone).toBe(true);

    const searched = await listPage(world, { search: "fo", pageSize: 3 });
    expect(searched.items).toHaveLength(3);
    const rest = await listPage(world, {
      search: "fo",
      pageSize: 3,
      cursor: searched.continueCursor,
    });
    expect(rest).toMatchObject({ isDone: true });
    expect(rest.items).toHaveLength(2);
  });
});

describe("register a location during job scanning", () => {
  const registration = (
    world: Awaited<ReturnType<typeof setup>>,
    overrides: Record<string, unknown> = {},
  ) => ({
    warehouseId: world.warehouseId,
    requestId: "register-dock",
    code: "  dock-new  ",
    buildingId: world.buildingId,
    ...overrides,
  });

  it("skips a registered code when allocating the next floor-plan zone", async () => {
    const world = await setup();
    id(
      await call(
        world,
        locations.create,
        registration(world, { code: "BLDG-A-F01-Z02" }),
      ),
    );
    const zoneId = id(
      await call(world, createStorageZone, {
        warehouseId: world.warehouseId,
        buildingId: world.buildingId,
        floorNumber: 1,
        requestId: "next-zone",
        label: "Next floor block",
        xMm: 5000,
        yMm: 5000,
        widthMm: 2000,
        depthMm: 2000,
        maxStackHeightMm: 3000,
      }),
    );
    expect(
      await world.t.run((ctx) => ctx.db.get(zoneId as Id<"storageZones">)),
    ).toMatchObject({ code: "BLDG-A-F01-Z03" });
  });

  it("finds canonical QR identities entered as search text without duplicate destinations", async () => {
    const world = await setup();
    const namedId = id(
      await call(world, locations.create, registration(world)),
    );
    for (const locationId of [world.locationId, namedId]) {
      const page = value(
        await call(world, locations.searchPage, {
          warehouseId: world.warehouseId,
          text: `ISAS:LOCATION:1:${locationId}`,
          pageSize: 20,
        }),
      );
      expect(page["items"]).toEqual([expect.objectContaining({ locationId })]);
      // Registration is offered only for an exact LOCATION_NOT_FOUND answer.
      expect(
        value(
          await call(world, locations.resolve, {
            warehouseId: world.warehouseId,
            code: `ISAS:LOCATION:1:${locationId}`,
          }),
        ),
      ).toMatchObject({ ok: true, location: { locationId } });
    }
  });

  it.each([20, 50])(
    "keeps catalogue and picker pages within %i rows across scan continuations",
    async (pageSize) => {
      const world = await setup();
      const namedId = id(
        await call(world, locations.create, registration(world)),
      );
      await world.t.run(async (ctx) => {
        const seed = (await ctx.db.get(namedId as Id<"locations">))!;
        const { _id, _creationTime, ...document } = seed;
        void _id;
        void _creationTime;
        for (let i = 0; i < 64; i++)
          await ctx.db.insert("locations", {
            ...document,
            code: `TEST-${String(i).padStart(3, "0")}`,
          });
      });
      for (const endpoint of [locations.page, locations.searchPage]) {
        let cursor: string | undefined;
        let scanCursor: string | undefined;
        const ids = new Set<string>();
        for (let calls = 0; calls < 50; calls++) {
          const page = value(
            await call(world, endpoint, {
              warehouseId: world.warehouseId,
              ...(endpoint === locations.searchPage ? { text: "" } : {}),
              pageSize,
              cursor,
              scanCursor,
            }),
          );
          const rows = (
            endpoint === locations.searchPage ? page["items"] : page["page"]
          ) as { locationId?: string; location?: { locationId: string } }[];
          expect(rows.length).toBeLessThanOrEqual(pageSize);
          for (const row of rows)
            ids.add(row.locationId ?? row.location!.locationId);
          if (page["isDone"]) break;
          if (page["scanCursor"]) scanCursor = page["scanCursor"] as string;
          else {
            cursor = page["continueCursor"] as string;
            scanCursor = undefined;
          }
        }
        expect(ids.size).toBe(endpoint === locations.searchPage ? 66 : 65);
      }
    },
  );

  it("creates one canonical registration, replays it and saves ticket types with derived parents", async () => {
    const world = await setup();
    const args = registration(world, { floorId: world.floorId });
    const locationId = id(await call(world, locations.create, args));
    expect(id(await call(world, locations.create, args))).toBe(locationId);
    error(
      await call(world, locations.create, { ...args, code: "OTHER" }),
      "REQUEST_ARGUMENT_CONFLICT",
    );
    const resolved = value(
      await call(world, locations.resolve, {
        warehouseId: world.warehouseId,
        code: "dock-new",
      }),
    );
    expect(resolved).toMatchObject({
      ok: true,
      location: {
        locationId,
        code: "DOCK-NEW",
        name: "DOCK-NEW",
        buildingId: world.buildingId,
        buildingName: "Building A",
        floorId: world.floorId,
        floorNumber: 1,
        layoutPending: true,
      },
    });
    const recordsId = id(
      await call(world, jobScans.saveJobScans, {
        warehouseId: world.warehouseId,
        requestId: "named-save",
        locationText: "dock-new",
        location: { locationId },
        items: ["PALLET", "BOX", "OTHER"].map((storageFormat) => ({
          ...ticket,
          storageFormat,
        })),
      }),
    );
    const saved = await world.t.run((ctx) =>
      ctx.db.query("finishedGoodsJobScans").collect(),
    );
    expect(saved).toHaveLength(3);
    expect(saved.map((row) => row.storageFormat)).toEqual([
      "PALLET",
      "BOX",
      "OTHER",
    ]);
    expect(saved.find((row) => row._id === recordsId)).toMatchObject({
      locationId,
      buildingId: world.buildingId,
      floorId: world.floorId,
      mapped: true,
    });
    const catalogue = value(
      await call(world, locations.page, {
        warehouseId: world.warehouseId,
        pageSize: 20,
      }),
    );
    expect(catalogue).toMatchObject({
      status: "ready",
      page: [{ location: { code: "DOCK-NEW", layoutPending: true } }],
    });
    expect(JSON.stringify(catalogue)).not.toMatch(/widthMm|depthMm|occupied/);
    const canonical = await world.t.run((ctx) =>
      ctx.db
        .query("locations")
        .filter((q) => q.eq(q.field("code"), "DOCK-NEW"))
        .collect(),
    );
    expect(canonical).toHaveLength(1);
    expect(
      await world.t.run((ctx) =>
        ctx.db.query("finishedGoodsPallets").collect(),
      ),
    ).toHaveLength(0);
    expect(
      await world.t.run((ctx) =>
        ctx.db.query("finishedGoodsPlacements").collect(),
      ),
    ).toHaveLength(0);
    expect(
      value(
        await call(world, scanning.resolveLocationCode, {
          warehouseId: world.warehouseId,
          code: "DOCK-NEW",
        }),
      ),
    ).toMatchObject({ ok: false, error: { code: "LOCATION_UNAVAILABLE" } });
  });

  it("rejects conflicts across active, inactive and operational locations and legacy positions", async () => {
    const world = await setup();
    error(
      await call(
        world,
        locations.create,
        registration(world, { code: "BLDG-A-F01-Z01" }),
      ),
      "DUPLICATE_KEY",
    );
    await world.t.run(async (ctx) => {
      await ctx.db.patch(world.locationId, { status: "INACTIVE" });
      await ctx.db.patch(world.zoneId, { status: "INACTIVE" });
      await ctx.db.insert("locations", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        code: "DOCK-EXISTING",
        locationType: "DOCK",
        status: "ACTIVE",
      });
      await ctx.db.insert("storagePositions", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        buildingId: world.buildingId,
        floorId: world.floorId,
        zoneId: world.zoneId,
        locationId: world.locationId,
        code: "LEGACY-POS",
        label: "Legacy position",
        qrValue: "legacy",
        kind: "FLOOR",
        isDefault: false,
        status: "INACTIVE",
        createdAt: Date.now(),
        createdByUserId: world.userA,
        updatedAt: Date.now(),
        updatedByUserId: world.userA,
      });
    });
    for (const code of ["BLDG-A-F01-Z01", "DOCK-EXISTING", "LEGACY-POS"]) {
      error(
        await call(
          world,
          locations.create,
          registration(world, { code, requestId: code }),
        ),
        "DUPLICATE_KEY",
      );
      expect(
        value(
          await call(world, locations.resolve, {
            warehouseId: world.warehouseId,
            code,
          }),
        ),
      ).toMatchObject({ ok: false, error: { code: "LOCATION_UNAVAILABLE" } });
    }
  });

  it("registers without a floor and clears legacy destination fields on reassignment", async () => {
    const world = await setup();
    const locationId = id(
      await call(world, locations.create, registration(world)),
    );
    const scanId = id(
      await call(world, jobScans.saveJobScans, {
        warehouseId: world.warehouseId,
        requestId: "mapped-save",
        locationText: "Old",
        location: { zoneId: world.zoneId },
        items: [ticket],
      }),
    );
    id(
      await call(world, jobScans.assignJobScanLocation, {
        warehouseId: world.warehouseId,
        requestId: "assign-named",
        ids: [scanId],
        location: { locationId },
      }),
    );
    let record = await world.t.run((ctx) =>
      ctx.db.get(
        "finishedGoodsJobScans",
        scanId as Id<"finishedGoodsJobScans">,
      ),
    );
    expect(record).toMatchObject({
      locationId,
      buildingId: world.buildingId,
      mapped: true,
    });
    expect(record).not.toHaveProperty("zoneId");
    expect(record).not.toHaveProperty("floorId");
    id(
      await call(world, jobScans.assignJobScanLocation, {
        warehouseId: world.warehouseId,
        requestId: "assign-layout",
        ids: [scanId],
        location: { locationId: world.locationId },
      }),
    );
    record = await world.t.run((ctx) =>
      ctx.db.get(
        "finishedGoodsJobScans",
        scanId as Id<"finishedGoodsJobScans">,
      ),
    );
    expect(record).toMatchObject({
      locationId: world.locationId,
      zoneId: world.zoneId,
      floorId: world.floorId,
    });
  });

  it("revalidates archived parents and rejects foreign warehouse/building/floor references before writes", async () => {
    const world = await setup();
    await expect(
      call(
        world,
        locations.create,
        registration(world, { warehouseId: world.warehouses.bravoA }),
      ),
    ).rejects.toMatchObject({ data: { code: "WAREHOUSE_OUT_OF_SCOPE" } });
    const locationId = id(
      await call(world, locations.create, registration(world)),
    );
    const foreignBuilding = await world.t.run(async (ctx) => {
      const building = (await ctx.db.get(world.buildingId))!;
      const { _id, _creationTime, ...fields } = building;
      void _id;
      void _creationTime;
      return ctx.db.insert("storageBuildings", {
        ...fields,
        orgId: world.orgB,
        warehouseId: world.warehouses.alphaB,
      });
    });
    error(
      await call(
        world,
        locations.create,
        registration(world, {
          code: "FOREIGN",
          buildingId: foreignBuilding,
          requestId: "foreign",
        }),
      ),
      "REFERENCE_NOT_FOUND",
    );
    const mismatchedFloor = await world.t.run(async (ctx) => {
      const floor = (await ctx.db.get(world.floorId))!;
      const { _id, _creationTime, ...fields } = floor;
      void _id;
      void _creationTime;
      return ctx.db.insert("storageFloors", {
        ...fields,
        warehouseId: world.warehouses.bravoA,
      });
    });
    error(
      await call(
        world,
        locations.create,
        registration(world, {
          code: "WRONG-FLOOR",
          floorId: mismatchedFloor,
          requestId: "wrong-floor",
        }),
      ),
      "REFERENCE_NOT_FOUND",
    );
    await world.t.run((ctx) =>
      ctx.db.patch(world.buildingId, { status: "ARCHIVED" }),
    );
    error(
      await call(world, jobScans.saveJobScans, {
        warehouseId: world.warehouseId,
        requestId: "archived-save",
        locationText: "DOCK-NEW",
        location: { locationId },
        items: [ticket],
      }),
      "LOCATION_UNAVAILABLE",
    );
    error(
      await call(world, jobScans.saveJobScans, {
        warehouseId: world.warehouseId,
        requestId: "archived-legacy-save",
        locationText: "Old",
        location: { zoneId: world.zoneId },
        items: [ticket],
      }),
      "LOCATION_UNAVAILABLE",
    );
    error(
      await call(
        world,
        locations.create,
        registration(world, { code: "ARCHIVED", requestId: "archived-create" }),
      ),
      "REFERENCE_NOT_FOUND",
    );
    expect(await list(world, "ALL")).toHaveLength(0);
  });

  it.each([
    "ISAS:PALLET:1:anything",
    "ISAS:LOCATION:1:missing",
    "bad\u0000code",
    "x".repeat(201),
  ])("never registers reserved or invalid code %s", async (code) => {
    const world = await setup();
    error(
      await call(world, locations.create, registration(world, { code })),
      "FIELD_INVALID",
    );
    const result = value(
      await call(world, locations.searchPage, {
        warehouseId: world.warehouseId,
        text: code,
        pageSize: 20,
      }),
    );
    expect(result["items"]).toEqual([]);
    // The picker offers registration only for LOCATION_NOT_FOUND.
    const exact = value(
      await call(world, locations.resolve, {
        warehouseId: world.warehouseId,
        code,
      }),
    );
    expect(exact["ok"]).toBe(false);
    expect(exact["error"]).not.toEqual({ code: "LOCATION_NOT_FOUND" });
  });

  it("rejects unauthenticated creation and missing manage permission", async () => {
    const world = await setup("SUPERVISOR");
    expect(
      await call(world, locations.create, registration(world)),
    ).toMatchObject({ ok: false });
    await expect(
      call(world, locations.create, registration(world), false),
    ).rejects.toMatchObject({ data: { code: "ANONYMOUS" } });
    expect(
      await world.t.run((ctx) => ctx.db.query("locations").collect()),
    ).toHaveLength(1);
  });
});

it("refuses the entire scan group when any ticket detail exceeds correction limits", async () => {
  const world = await setup();
  const invalidDetails = [
    ["partName", "x".repeat(501), "FIELD_TOO_LONG"],
    ["customer", "x".repeat(501), "FIELD_TOO_LONG"],
    ["deliveryDate", "x".repeat(101), "FIELD_TOO_LONG"],
    ["manufacturingDate", "x".repeat(101), "FIELD_TOO_LONG"],
    ["quantity", 1_000_000_001, "FIELD_INVALID"],
    ["factoryQuantity", 1_000_000_001, "FIELD_INVALID"],
    ["customerQuantity", 1_000_000_001, "FIELD_INVALID"],
    ["quantity", -1, "FIELD_INVALID"],
  ] as const;
  for (const [field, invalid, code] of invalidDetails) {
    const result = await call(world, jobScans.saveJobScans, {
      warehouseId: world.warehouseId,
      requestId: crypto.randomUUID(),
      locationText: "Dock",
      items: [ticket, { ...ticket, [field]: invalid }],
    });
    expect(value(result)).toMatchObject({
      written: false,
      error: { code, field },
    });
    expect(
      await world.t.run((ctx) =>
        ctx.db.query("finishedGoodsJobScans").collect(),
      ),
    ).toHaveLength(0);
  }
});

it("accepts ticket details at their limits and preserves correctability", async () => {
  const world = await setup();
  const fields = {
    factoryOrder: ticket.factoryOrder,
    productBarcodeText: ticket.productBarcodeText,
    partName: "x".repeat(500),
    customer: "x".repeat(500),
    deliveryDate: "x".repeat(100),
    manufacturingDate: "x".repeat(100),
    quantity: 1_000_000_000,
    factoryQuantity: 0,
    customerQuantity: 1_000_000_000,
  };
  const jobScanId = id(
    await call(world, jobScans.saveJobScans, {
      warehouseId: world.warehouseId,
      requestId: crypto.randomUUID(),
      locationText: "Dock",
      items: [{ ...fields, source: "MANUAL" }],
    }),
  );
  expect(
    id(
      await call(world, jobScans.updateJobScan, {
        warehouseId: world.warehouseId,
        jobScanId,
        requestId: crypto.randomUUID(),
        expectedVersion: 1,
        fields: { ...fields, factoryOrder: "FO69070074" },
      }),
    ),
  ).toBe(jobScanId);
});
