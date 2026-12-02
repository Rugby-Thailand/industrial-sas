import { page as auditDuplicates } from "../../convex/operations/duplicateAudit";
import type { Id } from "../../convex/_generated/dataModel";
import type { GenericMutationCtx } from "convex/server";
import { describe, expect, it } from "vitest";
import * as workflow from "../../convex/finishedGoods/workflow";
import * as history from "../../convex/finishedGoods/history";
import { trackDocumentReads } from "../fixtures/document-reads";
import type { DataModel } from "../../convex/schema";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  seedSecondActorForOrgA,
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
  actorIdentity = identity,
): Promise<Record<string, unknown>> {
  const harness = auth ? world.t.withIdentity(actorIdentity) : world.t;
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
const fields = {
  sku: " fg-001 ",
  name: "Boxes",
  unit: "pieces",
  storageFormat: "PALLET",
  defaultQuantity: 500,
  storageCondition: "Dry",
  draft: false,
};
async function measuredPallet(
  world: Awaited<ReturnType<typeof setup>>,
  suffix = "1",
) {
  const productId = id(
    await call(world, workflow.saveProduct, {
      warehouseId: world.warehouseId,
      requestId: `product-${suffix}`,
      ...fields,
      sku: `FG-${suffix}`,
    }),
  );
  const palletId = id(
    await call(world, workflow.createPallet, {
      warehouseId: world.warehouseId,
      requestId: `pallet-${suffix}`,
      productId,
    }),
  );
  id(
    await call(world, workflow.saveMeasurement, {
      expectedMeasurementUpdatedAt: (await world.t.run((ctx) =>
        ctx.db.get(palletId as Id<"finishedGoodsPallets">),
      ))!.updatedAt,
      warehouseId: world.warehouseId,
      requestId: `measure-${suffix}`,
      palletId,
      quantity: 500,
      lengthMm: 1200,
      widthMm: 1000,
      heightMm: 1400,
    }),
  );
  return { productId, palletId };
}
async function reserve(
  world: Awaited<ReturnType<typeof setup>>,
  palletId: string,
  requestId = "reserve-1",
  xMm = 0,
  yMm = 0,
) {
  return call(world, workflow.reserve, {
    warehouseId: world.warehouseId,
    palletId,
    zoneId: world.zoneId,
    requestId,
    xMm,
    yMm,
    rotation: 0,
  });
}

async function storedWorld() {
  const world = await setup();
  const { palletId } = await measuredPallet(world);
  const sourcePlacementId = id(await reserve(world, palletId));
  const base = { warehouseId: world.warehouseId, palletId };
  id(
    await call(world, workflow.verifyDestination, {
      ...base,
      requestId: "initial-verify",
      code: "BLDG-A-F01-Z01",
      method: "MANUAL",
    }),
  );
  id(
    await call(world, workflow.confirmStored, {
      ...base,
      requestId: "initial-store",
    }),
  );
  const prepare = {
    ...base,
    requestId: "move-prepare",
    expectedSourcePlacementId: sourcePlacementId,
    zoneId: world.zoneId,
    xMm: 200,
    yMm: 300,
    rotation: 90,
  };
  return { ...world, palletId, sourcePlacementId, base, prepare };
}
async function preparedWorld() {
  const world = await storedWorld();
  const moveId = id(await call(world, workflow.reserveMove, world.prepare));
  const indexed = await world.t.run(async (ctx) => {
    const move = (await ctx.db.get(moveId as Id<"finishedGoodsMoves">))!;
    const source = (await ctx.db.get(move.sourcePlacementId))!;
    const target = (await ctx.db.get(move.targetPlacementId))!;
    return { move, source, target };
  });
  expect(indexed.move).toMatchObject({
    sourceBuildingId: indexed.source.buildingId,
    targetBuildingId: indexed.target.buildingId,
    buildingIndexVersion: 1,
  });
  const args = { ...world.base, moveId };
  return { ...world, moveId, args };
}
async function start(world: Awaited<ReturnType<typeof preparedWorld>>) {
  return call(world, workflow.startMove, {
    ...world.args,
    requestId: "pickup",
    code: "P-000001",
    method: "MANUAL",
    physicalConfirmed: true,
  });
}
async function placementState(
  world: Awaited<ReturnType<typeof preparedWorld>>,
) {
  return world.t.run(async (ctx) => ({
    source: await ctx.db.get(
      world.sourcePlacementId as Id<"finishedGoodsPlacements">,
    ),
    move: await ctx.db.get(world.moveId as Id<"finishedGoodsMoves">),
    pallet: await ctx.db.get(world.palletId as Id<"finishedGoodsPallets">),
  }));
}
describe("stored pallet moves", () => {
  it("does not classify a move's stored source and reserved destination as duplicate holds", async () => {
    const world = await preparedWorld();
    const placements = await world.t.run((ctx) =>
      ctx.db.query("finishedGoodsPlacements").collect(),
    );
    expect(
      placements
        .filter((p) => p.palletId === world.palletId)
        .map((p) => p.status)
        .sort(),
    ).toEqual(["RESERVED", "STORED"]);
    const audit = () =>
      world.t.run((ctx) =>
        (
          auditDuplicates as unknown as {
            _handler: (
              ctx: GenericMutationCtx<DataModel>,
              args: unknown,
            ) => Promise<{ findings: unknown[] }>;
          }
        )._handler(ctx, {
          orgId: world.orgA,
          contract: "finishedGoodsPlacements.palletId+status",
          limit: 50,
        }),
      );
    expect((await audit()).findings).toEqual([]);
    await world.t.run(async (ctx) => {
      const reserved = placements.find((row) => row.status === "RESERVED")!;
      const { _id, _creationTime, ...fields } = reserved;
      void _id;
      void _creationTime;
      // Repeated released rows are history, even for the same pallet.
      await ctx.db.insert("finishedGoodsPlacements", {
        ...fields,
        status: "RELEASED",
      });
      await ctx.db.insert("finishedGoodsPlacements", {
        ...fields,
        status: "RELEASED",
      });
    });
    expect((await audit()).findings).toEqual([]);
    await world.t.run(async (ctx) => {
      const reserved = placements.find((row) => row.status === "RESERVED")!;
      const { _id, _creationTime, ...fields } = reserved;
      void _id;
      void _creationTime;
      await ctx.db.insert("finishedGoodsPlacements", fields);
    });
    expect((await audit()).findings).toHaveLength(2);
  });
  it("acknowledges pickup and placement without codes, preserves quantity and records the method", async () => {
    const w = await preparedWorld();
    const ack = {
      ...w.args,
      confirmationMethod: "ACKNOWLEDGEMENT",
      physicalConfirmed: true,
    };
    error(
      await call(w, workflow.startMove, {
        ...ack,
        requestId: "unchecked-start",
        physicalConfirmed: false,
      }),
      "PHYSICAL_CONFIRMATION_REQUIRED",
    );
    id(await call(w, workflow.startMove, { ...ack, requestId: "ack-start" }));
    const moving = await placementState(w);
    expect(moving.source?.status).toBe("STORED");
    expect(moving.move?.pickupConfirmationMethod).toBe("ACKNOWLEDGEMENT");
    expect(moving.move?.verifiedAt).toBeUndefined();
    error(
      await call(w, workflow.completeMove, {
        ...ack,
        requestId: "unchecked-finish",
        physicalConfirmed: false,
      }),
      "PHYSICAL_CONFIRMATION_REQUIRED",
    );
    const finish = { ...ack, requestId: "ack-finish" };
    id(await call(w, workflow.completeMove, finish));
    id(await call(w, workflow.completeMove, finish));
    const after = await placementState(w);
    expect(after.source?.status).toBe("RELEASED");
    expect(after.move).toMatchObject({
      status: "COMPLETED",
      completionConfirmationMethod: "ACKNOWLEDGEMENT",
      updatedByUserId: moving.move?.ownerUserId,
    });
    expect(after.pallet).toMatchObject({
      quantity: 500,
      placementId: after.move?.targetPlacementId,
    });
    const target = await w.t.run((ctx) =>
      ctx.db.get(after.move!.targetPlacementId),
    );
    expect(target?.status).toBe("STORED");
    expect(target?.verificationMethod).toBeUndefined();
  });
  it("acknowledges return without a code and releases only the destination", async () => {
    const w = await preparedWorld();
    id(await start(w));
    const args = {
      ...w.args,
      requestId: "ack-return",
      confirmationMethod: "ACKNOWLEDGEMENT",
      physicalConfirmed: true,
    };
    id(await call(w, workflow.returnMove, args));
    id(await call(w, workflow.returnMove, args));
    const after = await placementState(w);
    expect(after.source?.status).toBe("STORED");
    expect(after.pallet?.placementId).toBe(w.sourcePlacementId);
    expect(after.move).toMatchObject({
      status: "RETURNED",
      completionConfirmationMethod: "ACKNOWLEDGEMENT",
    });
    expect(
      (await w.t.run((ctx) => ctx.db.get(after.move!.targetPlacementId)))
        ?.status,
    ).toBe("RELEASED");
  });
  it("still rejects a changed target for checkbox confirmation", async () => {
    const w = await preparedWorld();
    id(await start(w));
    const moving = await placementState(w);
    await w.t.run((ctx) =>
      ctx.db.patch(moving.move!.targetPlacementId, {
        updatedAt: moving.move!.targetUpdatedAt + 1,
      }),
    );
    error(
      await call(w, workflow.completeMove, {
        ...w.args,
        requestId: "stale-ack",
        confirmationMethod: "ACKNOWLEDGEMENT",
        physicalConfirmed: true,
      }),
      "MOVE_TARGET_CHANGED",
    );
    expect((await placementState(w)).source?.status).toBe("STORED");
  });

  it("atomically relocates overlapping self-footprints, preserves identity and history, and replays safely", async () => {
    const w = await preparedWorld();
    const before = await placementState(w);
    expect(before.source?.status).toBe("STORED");
    expect(before.move?.status).toBe("RESERVED");
    expect(id(await call(w, workflow.reserveMove, w.prepare))).toBe(w.moveId);
    const detail = value(await call(w, workflow.getPallet, w.base));
    expect(detail.activeMove).toMatchObject({
      status: "RESERVED",
      isOwner: true,
    });
    id(await start(w));
    expect((await placementState(w)).source?.status).toBe("STORED");
    expect(
      value(await call(w, workflow.getPallet, w.base)).activeMove,
    ).toMatchObject({ status: "IN_TRANSIT" });
    error(
      await call(w, workflow.completeMove, {
        ...w.args,
        requestId: "unverified",
        physicalConfirmed: true,
      }),
      "DESTINATION_NOT_VERIFIED",
    );
    id(
      await call(w, workflow.verifyMoveDestination, {
        ...w.args,
        requestId: "verify",
        code: "BLDG-A-F01-Z01",
        method: "MANUAL",
      }),
    );
    error(
      await call(w, workflow.completeMove, {
        ...w.args,
        requestId: "no-ack",
        physicalConfirmed: false,
      }),
      "PHYSICAL_CONFIRMATION_REQUIRED",
    );
    const finish = { ...w.args, requestId: "finish", physicalConfirmed: true };
    id(await call(w, workflow.completeMove, finish));
    id(await call(w, workflow.completeMove, finish));
    const after = await placementState(w);
    expect(after.move?.status).toBe("COMPLETED");
    expect(after.source?.status).toBe("RELEASED");
    expect(after.pallet).toMatchObject({
      _id: before.pallet?._id,
      quantity: 500,
      productId: before.pallet?.productId,
      status: "STORED",
      placementId: after.move?.targetPlacementId,
    });
    expect(value(await call(w, workflow.getPallet, w.base))).toMatchObject({
      moveHistory: [expect.objectContaining({ status: "COMPLETED" })],
    });
    expect(
      (await w.t.run((ctx) => ctx.db.get(after.move!.targetPlacementId)))
        ?.status,
    ).toBe("STORED");
  });
  it("rejects unchanged destination, stale source, boundaries and a second active move", async () => {
    const w = await storedWorld();
    error(
      await call(w, workflow.reserveMove, {
        ...w.prepare,
        xMm: 0,
        yMm: 0,
        rotation: 0,
      }),
      "MOVE_UNCHANGED",
    );
    error(
      await call(w, workflow.reserveMove, { ...w.prepare, xMm: 5000 }),
      "OUTSIDE_LOCATION",
    );
    error(
      await call(w, workflow.reserveMove, {
        ...w.prepare,
        expectedMeasurementUpdatedAt: 1,
      }),
      "MEASUREMENT_CHANGED",
    );
    id(await call(w, workflow.reserveMove, w.prepare));
    error(
      await call(w, workflow.reserveMove, {
        ...w.prepare,
        requestId: "second",
        xMm: 300,
      }),
      "MOVE_ALREADY_ACTIVE",
    );
    error(
      await call(w, workflow.confirmStored, {
        ...w.base,
        requestId: "legacy-confirm",
      }),
      "MOVE_ALREADY_ACTIVE",
    );
  });
  it("identifies pickup by a case-insensitive typed code but requires the QR for a camera read", async () => {
    const w = await preparedWorld();
    error(
      await call(w, workflow.startMove, {
        ...w.args,
        requestId: "scan-plain",
        code: "P-000001",
        method: "SCAN",
        physicalConfirmed: true,
      }),
      "PALLET_MISMATCH",
    );
    id(
      await call(w, workflow.startMove, {
        ...w.args,
        requestId: "typed-lowercase",
        code: " p-000001 ",
        method: "MANUAL",
        physicalConfirmed: true,
      }),
    );
    expect((await placementState(w)).move).toMatchObject({
      status: "IN_TRANSIT",
      pickupConfirmationMethod: "MANUAL",
    });
  });
  it("requires the correct pallet, pickup acknowledgement and destination; wrong scans clear verification", async () => {
    const w = await preparedWorld();
    error(
      await call(w, workflow.startMove, {
        ...w.args,
        requestId: "wrong",
        code: "P-999",
        method: "MANUAL",
        physicalConfirmed: true,
      }),
      "PALLET_MISMATCH",
    );
    error(
      await call(w, workflow.startMove, {
        ...w.args,
        requestId: "ack",
        code: "P-000001",
        method: "MANUAL",
        physicalConfirmed: false,
      }),
      "PHYSICAL_CONFIRMATION_REQUIRED",
    );
    error(
      await call(w, workflow.verifyMoveDestination, {
        ...w.args,
        requestId: "early",
        code: "BLDG-A-F01-Z01",
        method: "MANUAL",
      }),
      "MOVE_PICKUP_REQUIRED",
    );
    id(await start(w));
    id(
      await call(w, workflow.verifyMoveDestination, {
        ...w.args,
        requestId: "verified",
        code: "BLDG-A-F01-Z01",
        method: "MANUAL",
      }),
    );
    error(
      await call(w, workflow.verifyMoveDestination, {
        ...w.args,
        requestId: "wrong-destination",
        code: "wrong",
        method: "SCAN",
      }),
      "DESTINATION_MISMATCH",
    );
    error(
      await call(w, workflow.completeMove, {
        ...w.args,
        requestId: "complete",
        physicalConfirmed: true,
      }),
      "DESTINATION_NOT_VERIFIED",
    );
    error(
      await call(w, workflow.cancelMove, { ...w.args, requestId: "cancel" }),
      "MOVE_RETURN_REQUIRED",
    );
    expect((await placementState(w)).source?.status).toBe("STORED");
  });
  it("cancels before pickup and releases only the target", async () => {
    const w = await preparedWorld();
    id(await call(w, workflow.cancelMove, { ...w.args, requestId: "cancel" }));
    const state = await placementState(w);
    expect(state.move?.status).toBe("CANCELLED");
    expect(state.source?.status).toBe("STORED");
    expect(state.pallet?.placementId).toBe(w.sourcePlacementId);
    expect(
      (await w.t.run((ctx) => ctx.db.get(state.move!.targetPlacementId)))
        ?.status,
    ).toBe("RELEASED");
  });
  it("persists issues without releasing holds and requires verified physical return", async () => {
    const w = await preparedWorld();
    id(await start(w));
    id(
      await call(w, workflow.reportMoveIssue, {
        ...w.args,
        requestId: "issue",
        issue: "Aisle blocked",
      }),
    );
    expect((await placementState(w)).move).toMatchObject({
      status: "IN_TRANSIT",
      issue: "Aisle blocked",
    });
    error(
      await call(w, workflow.returnMove, {
        ...w.args,
        requestId: "wrong-return",
        code: "wrong",
        method: "MANUAL",
        physicalConfirmed: true,
      }),
      "SOURCE_MISMATCH",
    );
    id(
      await call(w, workflow.returnMove, {
        ...w.args,
        requestId: "return",
        code: "BLDG-A-F01-Z01",
        method: "MANUAL",
        physicalConfirmed: true,
      }),
    );
    const state = await placementState(w);
    expect(state.move?.status).toBe("RETURNED");
    expect(state.source?.status).toBe("STORED");
    expect(state.pallet?.placementId).toBe(w.sourcePlacementId);
  });
  it.each([false, true])(
    "rejects another operator and readonly or cross-warehouse commands (checkbox=%s)",
    async (checkbox) => {
      const w = await preparedWorld();
      const actor = await seedSecondActorForOrgA(w, "ORG_ADMIN");
      const result = await w.t
        .withIdentity({ subject: actor.clerkUserId, org_id: "org_fixture_a" })
        .run((ctx) =>
          (workflow.startMove as unknown as RuntimeFunction)._handler(
            ctx as GenericMutationCtx<DataModel>,
            {
              ...w.args,
              requestId: "other",
              ...(checkbox
                ? { confirmationMethod: "ACKNOWLEDGEMENT" }
                : { code: "P-000001", method: "MANUAL" }),
              physicalConfirmed: true,
            },
          ),
        );
      error(
        result as Record<string, unknown>,
        "MOVE_OWNED_BY_ANOTHER_OPERATOR",
      );
      await expect(
        call(w, workflow.cancelMove, { ...w.args, requestId: "anon" }, false),
      ).rejects.toThrow("ANONYMOUS");
      await expect(
        call(w, workflow.cancelMove, {
          ...w.args,
          warehouseId: w.warehouses.alphaB,
          requestId: "foreign",
        }),
      ).rejects.toThrow();
    },
  );
  it.each(["RESERVED", "IN_TRANSIT"] as const)(
    "recovers an abandoned %s move without changing the pallet quantity",
    async (status) => {
      const w = await preparedWorld();
      if (status === "IN_TRANSIT") id(await start(w));
      const second = await seedSecondActorForOrgA(w, "ORG_ADMIN");
      const asManager = (fn: unknown, args: unknown) =>
        call(w, fn, args, true, {
          subject: second.clerkUserId,
          org_id: identity.org_id,
        });
      const before = await placementState(w);
      const move = before.move!;
      const args = {
        ...w.args,
        requestId: "recover",
        expectedOwnerUserId: move.ownerUserId,
        expectedStatus: status,
        expectedTargetPlacementId: move.targetPlacementId,
        expectedTargetUpdatedAt: move.targetUpdatedAt,
        reason: "Confirmed at shift handover",
        physicalConfirmed: true,
      };
      expect(value(await asManager(workflow.getPallet, w.base))).toMatchObject({
        activeMove: { isOwner: false },
      });
      error(
        await asManager(workflow.recoverMove, args),
        "MOVE_OWNED_BY_ANOTHER_OPERATOR",
      );
      await w.t.run(async (ctx) => {
        const owner = (await ctx.db.query("memberships").collect()).find(
          (m) => m.userId === w.userA && m.orgId === w.orgA,
        )!;
        if (status === "RESERVED")
          await ctx.db.patch(owner._id, { status: "SUSPENDED" });
        else {
          const grant = (await ctx.db.query("membershipRoles").collect()).find(
            (r) => r.membershipId === owner._id,
          )!;
          const viewer = (await ctx.db.query("roles").collect()).find(
            (r) => r.orgId === w.orgA && r.key === "SUPERVISOR",
          )!;
          await ctx.db.patch(grant._id, { roleId: viewer._id });
        }
      });
      expect(value(await asManager(workflow.getPallet, w.base))).toMatchObject({
        activeMove: { canRecover: true },
      });
      error(
        await asManager(workflow.recoverMove, { ...args, reason: " " }),
        "FIELD_INVALID",
      );
      error(
        await asManager(workflow.recoverMove, {
          ...args,
          physicalConfirmed: false,
        }),
        "PHYSICAL_CONFIRMATION_REQUIRED",
      );
      error(
        await asManager(workflow.recoverMove, {
          ...args,
          expectedTargetUpdatedAt: args.expectedTargetUpdatedAt - 1,
        }),
        "STALE_REVISION",
      );
      id(await asManager(workflow.recoverMove, args));
      expect(value(await asManager(workflow.recoverMove, args))).toMatchObject({
        replayed: true,
      });
      const after = await placementState(w);
      expect(after.pallet).toEqual(before.pallet);
      expect(after.source).toEqual(before.source);
      expect(after.move?.status).toBe(
        status === "RESERVED" ? "CANCELLED" : "IN_TRANSIT",
      );
      const target = await w.t.run((ctx) => ctx.db.get(move.targetPlacementId));
      expect(target?.status).toBe(
        status === "RESERVED" ? "RELEASED" : "RESERVED",
      );
      const audit = await w.t.run(async (ctx) =>
        (await ctx.db.query("auditEvents").collect()).filter(
          (row) =>
            row.action === "finishedGoods.move.recover" &&
            row.outcome === "ALLOWED",
        ),
      );
      expect(audit).toHaveLength(1);
      expect(audit[0]?.changes).toContainEqual({
        field: "reason",
        to: args.reason,
      });
      if (status === "IN_TRANSIT") {
        expect(after.move?.ownerUserId).toBe(second.userId);
        id(
          await asManager(workflow.completeMove, {
            ...w.args,
            requestId: "handover-complete",
            physicalConfirmed: true,
            confirmationMethod: "ACKNOWLEDGEMENT",
          }),
        );
      }
    },
  );
  it("allows original completion when membership is restored before a concurrent takeover", async () => {
    const w = await preparedWorld();
    id(await start(w));
    const second = await seedSecondActorForOrgA(w, "ORG_ADMIN");
    const other = { subject: second.clerkUserId, org_id: identity.org_id };
    const move = (await placementState(w)).move!;
    const owner = await w.t.run(async (ctx) =>
      (await ctx.db.query("memberships").collect()).find(
        (row) => row.orgId === w.orgA && row.userId === w.userA,
      )!,
    );
    await w.t.run((ctx) => ctx.db.patch(owner._id, { status: "SUSPENDED" }));
    expect(
      value(await call(w, workflow.getPallet, w.base, true, other)),
    ).toMatchObject({ activeMove: { canRecover: true } });
    await w.t.run((ctx) => ctx.db.patch(owner._id, { status: "ACTIVE" }));
    const [completion, recovery] = await Promise.all([
      call(w, workflow.completeMove, {
        ...w.args,
        requestId: "owner-complete",
        confirmationMethod: "ACKNOWLEDGEMENT",
        physicalConfirmed: true,
      }),
      call(
        w,
        workflow.recoverMove,
        {
          ...w.args,
          requestId: "obsolete-handover",
          expectedOwnerUserId: move.ownerUserId,
          expectedStatus: "IN_TRANSIT",
          expectedTargetPlacementId: move.targetPlacementId,
          expectedTargetUpdatedAt: move.targetUpdatedAt,
          physicalConfirmed: true,
          reason: "Shift handover",
        },
        true,
        other,
      ),
    ]);
    id(completion);
    expect(value(recovery)).toMatchObject({ written: false });
    expect((await placementState(w)).move).toMatchObject({
      ownerUserId: w.userA,
      status: "COMPLETED",
    });
  });
  it("rejects stale source or target revisions without dropping either hold", async () => {
    const w = await preparedWorld();
    id(await start(w));
    await w.t.run(async (ctx) => {
      const state = await ctx.db.get(w.moveId as Id<"finishedGoodsMoves">);
      await ctx.db.patch(state!.targetPlacementId, {
        updatedAt: state!.targetUpdatedAt + 1,
      });
    });
    error(
      await call(w, workflow.verifyMoveDestination, {
        ...w.args,
        requestId: "stale-target",
        code: "BLDG-A-F01-Z01",
        method: "MANUAL",
      }),
      "MOVE_TARGET_CHANGED",
    );
    // Target corruption still permits a verified return to the held source.
    id(
      await call(w, workflow.returnMove, {
        ...w.args,
        requestId: "return",
        code: "BLDG-A-F01-Z01",
        method: "MANUAL",
        physicalConfirmed: true,
      }),
    );
    expect((await placementState(w)).source?.status).toBe("STORED");
  });
  it("keeps both source and target unavailable to other pallets", async () => {
    const w = await preparedWorld();
    const other = await measuredPallet(w, "other");
    error(
      await reserve(w, other.palletId, "occupy-source", 0, 0),
      "SPACE_OCCUPIED",
    );
    error(
      await reserve(w, other.palletId, "occupy-target", 200, 300),
      "SPACE_OCCUPIED",
    );
  });
  it("replaces destination atomically before pickup and keeps the old hold on invalid replacement", async () => {
    const w = await preparedWorld();
    const original = await placementState(w);
    error(
      await call(w, workflow.reserveMove, {
        ...w.prepare,
        moveId: w.moveId,
        requestId: "bad-replace",
        xMm: 9000,
      }),
      "OUTSIDE_LOCATION",
    );
    expect(
      (await w.t.run((ctx) => ctx.db.get(original.move!.targetPlacementId)))
        ?.status,
    ).toBe("RESERVED");
    expect(
      id(
        await call(w, workflow.reserveMove, {
          ...w.prepare,
          moveId: w.moveId,
          requestId: "replace",
          xMm: 300,
        }),
      ),
    ).toBe(w.moveId);
    const changed = await placementState(w);
    expect(changed.move?.targetPlacementId).not.toBe(
      original.move?.targetPlacementId,
    );
    expect(changed.source?.status).toBe("STORED");
    expect(changed.move).toMatchObject({
      sourceBuildingId: changed.source!.buildingId,
      targetBuildingId: (await w.t.run((ctx) =>
        ctx.db.get(changed.move!.targetPlacementId),
      ))!.buildingId,
      buildingIndexVersion: 1,
    });
    expect(
      (await w.t.run((ctx) => ctx.db.get(original.move!.targetPlacementId)))
        ?.status,
    ).toBe("RELEASED");
    id(await start(w));
    error(
      await call(w, workflow.reserveMove, {
        ...w.prepare,
        moveId: w.moveId,
        requestId: "late-replace",
        xMm: 400,
      }),
      "MOVE_RETURN_REQUIRED",
    );
  });
  it("returns to source even when a different target location has become unavailable", async () => {
    const w = await storedWorld();
    const zoneId = await w.t.run(async (ctx) => {
      const zone = await ctx.db.get(w.zoneId);
      const { _id: oldId, _creationTime: oldTime, ...fields } = zone!;
      void oldId;
      void oldTime;
      return ctx.db.insert("storageZones", {
        ...fields,
        code: "TARGET",
        label: "Target",
        xMm: 5000,
      });
    });
    const moveId = id(
      await call(w, workflow.reserveMove, { ...w.prepare, zoneId }),
    );
    const args = { ...w.base, moveId };
    id(
      await call(w, workflow.startMove, {
        ...args,
        requestId: "start",
        code: "P-000001",
        method: "MANUAL",
        physicalConfirmed: true,
      }),
    );
    await w.t.run((ctx) => ctx.db.patch(zoneId, { status: "INACTIVE" }));
    error(
      await call(w, workflow.verifyMoveDestination, {
        ...args,
        requestId: "verify",
        code: "TARGET",
        method: "MANUAL",
      }),
      "LOCATION_UNAVAILABLE",
    );
    id(
      await call(w, workflow.returnMove, {
        ...args,
        requestId: "return",
        code: "BLDG-A-F01-Z01",
        method: "MANUAL",
        physicalConfirmed: true,
      }),
    );
    expect(
      (
        await w.t.run((ctx) =>
          ctx.db.get(w.sourcePlacementId as Id<"finishedGoodsPlacements">),
        )
      )?.status,
    ).toBe("STORED");
  });
  it("rejects a source changed since preparation and still records the unresolved issue", async () => {
    const w = await preparedWorld();
    await w.t.run(async (ctx) => {
      const source = await ctx.db.get(
        w.sourcePlacementId as Id<"finishedGoodsPlacements">,
      );
      await ctx.db.patch(source!._id, { updatedAt: source!.updatedAt + 1 });
    });
    error(await start(w), "MOVE_SOURCE_CHANGED");
    id(
      await call(w, workflow.reportMoveIssue, {
        ...w.args,
        requestId: "report-stale",
        issue: "Source needs investigation",
      }),
    );
    expect((await placementState(w)).move).toMatchObject({
      status: "RESERVED",
      issue: "Source needs investigation",
    });
  });
  it("does not transfer ownership by replaying another operator's successful request", async () => {
    const w = await preparedWorld();
    const actor = await seedSecondActorForOrgA(w, "ORG_ADMIN");
    const result = await w.t
      .withIdentity({ subject: actor.clerkUserId, org_id: "org_fixture_a" })
      .run((ctx) =>
        (workflow.reserveMove as unknown as RuntimeFunction)._handler(
          ctx as GenericMutationCtx<DataModel>,
          w.prepare,
        ),
      );
    expect(value(result as Record<string, unknown>)).toMatchObject({
      written: false,
    });
    expect((await placementState(w)).move?.ownerUserId).toBe(w.userA);
  });
  it("allows a read-only operator to inspect movement but not mutate it", async () => {
    const w = await preparedWorld();
    const actor = await seedSecondActorForOrgA(w, "SUPERVISOR");
    const harness = w.t.withIdentity({
      subject: actor.clerkUserId,
      org_id: "org_fixture_a",
    });
    const detail = await harness.run((ctx) =>
      (workflow.getPallet as unknown as RuntimeFunction)._handler(
        ctx as GenericMutationCtx<DataModel>,
        w.base,
      ),
    );
    expect(value(detail as Record<string, unknown>)).toMatchObject({
      activeMove: { isOwner: false, status: "RESERVED" },
    });
    const result = await harness.run((ctx) =>
      (workflow.cancelMove as unknown as RuntimeFunction)._handler(
        ctx as GenericMutationCtx<DataModel>,
        { ...w.args, requestId: "readonly-cancel" },
      ),
    );
    expect(result).toMatchObject({ ok: false });
    expect((await placementState(w)).move?.status).toBe("RESERVED");
  });
});

describe("paged movement history", () => {
  type HistoryPage = {
    status: string;
    items: { _id: string; status: string; reason?: string }[];
    isDone: boolean;
    continueCursor: string;
    scanCursor?: string;
  };
  /** Seed finished moves directly: the history is read-only presentation. */
  async function withHistory(count: number) {
    const w = await storedWorld();
    const ids = await w.t.run(async (ctx) => {
      const pallet = (await ctx.db.get(
        w.palletId as Id<"finishedGoodsPallets">,
      ))!;
      const source = w.sourcePlacementId as Id<"finishedGoodsPlacements">;
      const ids: string[] = [];
      for (let n = 0; n < count; n++)
        ids.push(
          await ctx.db.insert("finishedGoodsMoves", {
            orgId: w.orgA,
            warehouseId: w.warehouseId,
            palletId: pallet._id,
            sourcePlacementId: source,
            targetPlacementId: source,
            sourceUpdatedAt: 0,
            palletUpdatedAt: 0,
            targetUpdatedAt: 0,
            ownerUserId: w.userA,
            status: n % 3 ? "COMPLETED" : "CANCELLED",
            reason: `history-${n}`,
            createdAt: n,
            createdByUserId: w.userA,
            updatedAt: n,
            updatedByUserId: w.userA,
          }),
        );
      return ids;
    });
    return { w, ids };
  }
  async function measured(
    w: Awaited<ReturnType<typeof storedWorld>>,
    fn: unknown,
    args: Record<string, unknown>,
  ) {
    const paginated: number[] = [];
    let moveReads = 0;
    const result = await w.t.withIdentity(identity).run(async (ctx) => {
      const tracked = trackDocumentReads(ctx.db);
      const db = new Proxy(tracked.db, {
        get(target, key, receiver) {
          const member = Reflect.get(target, key, receiver);
          if (key === "query")
            return (table: string) => {
              const query = Reflect.apply(member, target, [table]) as object;
              const wrap = (q: object): object =>
                new Proxy(q, {
                  get(t, k, r) {
                    const m = Reflect.get(t, k, r);
                    if (typeof m !== "function") return m;
                    return (...input: unknown[]) => {
                      if (k === "paginate")
                        paginated.push(
                          (input[0] as { numItems: number }).numItems,
                        );
                      if (
                        table === "finishedGoodsMoves" &&
                        (k === "take" || k === "collect")
                      )
                        moveReads += 1;
                      const out = Reflect.apply(m, t, input);
                      return out &&
                        typeof out === "object" &&
                        !(out instanceof Promise)
                        ? wrap(out)
                        : out;
                    };
                  },
                });
              return wrap(query);
            };
          return typeof member === "function" ? member.bind(target) : member;
        },
      });
      return (fn as RuntimeFunction)._handler(
        { ...ctx, db } as GenericMutationCtx<DataModel>,
        args,
      );
    });
    return { result: result as Record<string, unknown>, paginated, moveReads };
  }

  it.each([20, 50])(
    "pages every finished move newest first at page size %i, excluding the active move",
    async (pageSize) => {
      const { w, ids } = await withHistory(121);
      const active = id(await call(w, workflow.reserveMove, w.prepare));
      const seen: string[] = [];
      let cursor: string | null = null;
      let requests = 0;
      for (let page = 0; page < 20; page++) {
        let scanCursor: string | undefined;
        let body: HistoryPage;
        do {
          const step = await measured(w, history.palletMoveHistory, {
            ...w.base,
            pageSize,
            cursor,
            ...(scanCursor ? { scanCursor } : {}),
          });
          requests++;
          expect(step.paginated.length).toBeLessThanOrEqual(1);
          expect(step.paginated.every((n) => n <= pageSize + 1)).toBe(true);
          body = value(step.result) as unknown as HistoryPage;
          scanCursor = body.scanCursor;
        } while (body.status === "scanning");
        expect(body.status).toBe("ready");
        seen.push(...body.items.map((item) => item._id));
        if (body.isDone) break;
        cursor = body.continueCursor;
      }
      expect(seen).toEqual([...ids].reverse());
      expect(seen).not.toContain(active);
      expect(requests).toBeLessThanOrEqual(Math.ceil(121 / pageSize) + 2);
    },
  );

  it("keeps the old 20-move preview bounded and lets current clients skip it", async () => {
    const { w, ids } = await withHistory(45);
    const legacy = await measured(w, workflow.getPallet, w.base);
    const detail = value(legacy.result) as {
      moveHistory: { _id: string }[];
    };
    expect(detail.moveHistory.map((move) => move._id)).toEqual(
      [...ids].reverse().slice(0, 20),
    );
    const current = await measured(w, workflow.getPallet, {
      ...w.base,
      includeMoveHistory: false,
    });
    expect(value(current.result)).not.toHaveProperty("moveHistory");
    // Only the two active-status lookups touch the move table.
    expect(current.moveReads).toBe(2);
  });

  it("refuses foreign pallets, unsupported sizes and another pallet's cursor", async () => {
    const { w } = await withHistory(30);
    const first = value(
      await call(w, history.palletMoveHistory, { ...w.base, pageSize: 20 }),
    ) as unknown as HistoryPage;
    expect(first).toMatchObject({ status: "ready", isDone: false });
    expect(
      value(
        await call(w, history.palletMoveHistory, { ...w.base, pageSize: 25 }),
      ),
    ).toBeNull();
    const other = await w.t.run(async (ctx) => {
      const pallet = (await ctx.db.get(
        w.palletId as Id<"finishedGoodsPallets">,
      ))!;
      const { _id, _creationTime, ...fields } = pallet;
      void _id;
      void _creationTime;
      return ctx.db.insert("finishedGoodsPallets", { ...fields, code: "P-X" });
    });
    expect(
      value(
        await call(w, history.palletMoveHistory, {
          ...w.base,
          palletId: other,
          pageSize: 20,
          cursor: first.continueCursor,
        }),
      ),
    ).toMatchObject({ status: "reset", items: [] });
    // Warehouse scope is enforced before any history is read.
    await expect(
      call(w, history.palletMoveHistory, {
        warehouseId: w.warehouses.bravoA,
        palletId: w.palletId,
        pageSize: 20,
      }),
    ).rejects.toThrow(/WAREHOUSE_OUT_OF_SCOPE/);
  });
});
