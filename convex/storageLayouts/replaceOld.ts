/**
 * Once, then delete this file (docs/plans/remove-old-layout-code.md): lets the
 * buildings that were drawn before layouts were code follow the code, with the
 * same ids, so printed labels keep working and job tickets stay where they are.
 *
 * `run` first does what `plans.apply` cannot and then applies every plan:
 * - the hall was saved under another code;
 * - a rack was one area with exact spots, and each spot is a place now;
 * - blocked areas were rows of their own at the old coordinates. The drawing
 *   has them now, and an old one would block a spot that is free.
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { internalAction, internalMutation } from "../_generated/server";
import { inventoryWriter } from "../lib/inventoryWriter";
import { appendDomainAudit } from "../lib/masterDataStore";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { writeContextOf } from "../lib/writeEnvelope";
import { CODE } from "../model/authorization/featureRegistry";
import { compilePlan } from "../model/storageMap/plans";
import { asMember, member } from "./plans";
import { archivePlace } from "./plansApply";
import { exactPositions, IN_STOCK, LIVE, warehousePlans } from "./plansState";

/** The code each building had, by the plan it follows now. */
const OLD_CODES: Readonly<Record<string, string>> = { "main-hall": "F1-F2-SB" };
/** With their areas they stay below the 60 zones one mutation may refresh. */
const SPOTS_PER_STEP = 40;
const MAX_ROWS = 1_000;

const equals = (field: string, value: unknown) => ({ field, value });

/** What stands there names the area of a spot, so the area has to be empty. */
async function isEmpty(
  { tenantDb: db }: TenantFunctionContext,
  zoneId: string,
) {
  const at = equals("zoneId", zoneId);
  const found = await Promise.all([
    ...["RESERVED", "STORED"].map((status) =>
      db
        .byIndex("finishedGoodsPlacements", "by_orgId_zoneId_status", [
          at,
          equals("status", status),
        ])
        .first(),
    ),
    db
      .byIndex(
        "finishedGoodsJobScans",
        "by_orgId_zoneId_voided_shippedAt_createdAt",
        [at, LIVE, IN_STOCK],
      )
      .first(),
  ]);
  return found.every((row) => row === null);
}

const prepare = mutationWithOrg({
  writer: inventoryWriter,
  args: { warehouseId: v.id("warehouses") },
  returns: v.object({ left: v.number(), stop: v.optional(v.string()) }),
  permissionCode: CODE.buildingLayouts.update,
  target: { table: "storageBuildings" },
  warehouseId: ({ warehouseId }) => warehouseId,
  handler: async (ctx, { warehouseId }) => {
    const db = ctx.tenantDb;
    const now = Date.now();
    const actor = ctx.tenant.actor._id;
    const stamp = { updatedAt: now, updatedByUserId: actor };
    const saved = (code: string) =>
      db
        .byIndex<Doc<"storageBuildings">>(
          "storageBuildings",
          "by_orgId_warehouseId_code",
          [equals("warehouseId", warehouseId), equals("code", code)],
        )
        .unique();
    const work = [];
    for (const plan of warehousePlans(ctx)) {
      const old = OLD_CODES[plan.key];
      const before = old ? await saved(old) : null;
      const applied = await saved(plan.buildingCode);
      // Somebody applied the plan as a new building beside the old one.
      if (before && applied)
        return { left: 0, stop: `${old} and ${plan.buildingCode} both exist` };
      const building = applied ?? before;
      if (!building) continue;
      const codes = new Set(
        compilePlan(plan)?.places.map((place) => place.code),
      );
      const zones = await db
        .byIndex<Doc<"storageZones">>(
          "storageZones",
          "by_orgId_buildingId_code",
          [equals("buildingId", building._id)],
        )
        .all(MAX_ROWS);
      const racks = [];
      for (const zone of zones) {
        if (zone.status !== "ACTIVE" || (zone.mode ?? "SIMPLE") === "SIMPLE")
          continue;
        const spots = (await exactPositions(db, zone._id)).filter((spot) =>
          codes.has(spot.code),
        );
        if (!spots.length) continue;
        // Before anything is written, for the steps are kept one by one.
        if (!(await isEmpty(ctx, zone._id)))
          return { left: 0, stop: `${zone.code} holds pallets or tickets` };
        racks.push({ zone, spots });
      }
      work.push({ plan, building, racks });
    }

    let taken = 0;
    let left = 0;
    for (const { plan, building, racks } of work) {
      const changes: { field: string; from?: string; to?: string }[] = [];
      if (building.code !== plan.buildingCode) {
        await db.patch("storageBuildings", building._id, {
          code: plan.buildingCode,
          version: building.version + 1,
          ...stamp,
        });
        changes.push({
          field: "code",
          from: building.code,
          to: plan.buildingCode,
        });
      }

      const floors = await db
        .byIndex<Doc<"storageFloors">>(
          "storageFloors",
          "by_orgId_buildingId_floorNumber",
          [equals("buildingId", building._id)],
        )
        .all(MAX_ROWS);
      let blocks = 0;
      for (const floor of floors)
        for (const block of await db
          .byIndex<Doc<"storageFloorReservedBlocks">>(
            "storageFloorReservedBlocks",
            "by_orgId_floorId",
            [equals("floorId", floor._id)],
          )
          .all(MAX_ROWS)) {
          await db.delete("storageFloorReservedBlocks", block._id);
          blocks++;
        }
      if (blocks) changes.push({ field: "blockedAreas", from: String(blocks) });

      const places: string[] = [];
      for (const { zone, spots } of racks) {
        if (taken + spots.length > SPOTS_PER_STEP && taken) {
          left += spots.length;
          continue;
        }
        for (const spot of spots) {
          const { locationId, code, label, qrValue, floorId } = spot;
          const at = { buildingId: building._id, floorId };
          await db.patch("locations", locationId, {
            ...at,
            locationType: "FLOOR_BLOCK",
          });
          // The size is only for the moment: the plan has its own.
          const zoneId = await db.insert("storageZones", {
            ...at,
            warehouseId,
            locationId,
            code,
            label,
            qrValue,
            mode: "SIMPLE",
            xMm: spot.xMm ?? zone.xMm,
            yMm: spot.yMm ?? zone.yMm,
            widthMm: spot.widthMm ?? zone.widthMm,
            depthMm: spot.depthMm ?? zone.depthMm,
            maxStackHeightMm: spot.usableHeightMm ?? zone.maxStackHeightMm,
            storageCondition: zone.storageCondition,
            status: "ACTIVE",
            version: 1,
            createdAt: now,
            createdByUserId: actor,
            ...stamp,
          });
          await db.patch("storagePositions", spot._id, {
            zoneId,
            kind: "DEFAULT",
            isDefault: true,
            usableHeightMm: undefined,
            heightSource: undefined,
            fixtureCode: undefined,
            bayIndex: undefined,
            levelIndex: undefined,
            slotIndex: undefined,
            elevationMm: undefined,
            version: (spot.version ?? 0) + 1,
            ...stamp,
          });
          places.push(code);
        }
        // Its other spots are not in the plan. Without this the empty rack
        // would still take goods until the plan is applied.
        await archivePlace(ctx, zone);
        taken += spots.length;
      }
      if (places.length)
        changes.push({ field: "places", to: places.join(", ") });
      if (changes.length)
        await appendDomainAudit(
          writeContextOf(ctx, {
            table: "storageBuildings",
            operation: "storageLayout.plan.replaceOld",
            requestId: ctx.requestId,
            warehouseId,
          }),
          {
            entityTable: "storageBuildings",
            entityId: building._id,
            changes,
          },
        );
    }
    return { left };
  },
});

export const prepareNextAs = internalMutation({
  args: member,
  returns: v.object({ left: v.number() }),
  handler: async (ctx, args) => {
    const { left, stop } = await asMember(ctx, args)<{
      left: number;
      stop?: string;
    }>(prepare, { warehouseId: args.warehouseId });
    // Thrown out here, so the text arrives and the whole step is undone.
    if (stop) throw new Error(stop);
    return { left };
  },
});

export const run = internalAction({
  args: member,
  returns: v.object({ steps: v.number() }),
  handler: async (ctx, args): Promise<{ steps: number }> => {
    const next = internal.storageLayouts.replaceOld.prepareNextAs;
    while ((await ctx.runMutation(next, args)).left > 0);
    return await ctx.runAction(internal.storageLayouts.plans.applyAllAs, args);
  },
});
