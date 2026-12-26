/**
 * Layouts in code: what applying the newest one would change, applying it in
 * steps, and the sizes measured on site. There is no editor: the team changes
 * a layout under `model/storageMap/layouts` and somebody with the right to
 * change building layouts applies it.
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  internalAction,
  internalMutation,
  type MutationCtx,
} from "../_generated/server";
import {
  fingerprintArguments,
  resultIdentityDigest,
  writeIdempotencyRecord,
} from "../lib/idempotency";
import { inventoryWriter } from "../lib/inventoryWriter";
import {
  appendDomainAudit,
  replayTenantWriteIfPresent,
} from "../lib/masterDataStore";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { tenantHandler } from "../lib/tenantRegistry";
import { writeContextOf } from "../lib/writeEnvelope";
import { CODE } from "../model/authorization/featureRegistry";
import { movedOrResized, onlyDetails } from "../model/storageMap/planChange";
import type { MeasuredSizes } from "../model/storageMap/plans";
import { applyPlanStep } from "./plansApply";
import {
  assessPlan,
  isStockBlock,
  warehouseLocations,
  warehousePlans,
  type PlanAssessment,
  type PlanBlock,
} from "./plansState";
import {
  applyOutcome,
  measuredOutcome,
  measureValues,
  planSummary,
  triedSizes,
} from "./plansWire";

const EDIT_LAYOUT = CODE.buildingLayouts.update;
/** Longer lists say nothing more; the count beside them is always complete. */
const MAX_LISTED = 100;
/** What a tape measure can say, in metres. */
const SIZE = { min: 0.05, max: 500 };

const site = { warehouseId: v.id("warehouses") };

const blocksOf = (blocks: readonly PlanBlock[]) => ({
  blocks: blocks.slice(0, MAX_LISTED),
  blockCount: blocks.length,
});

function countsOf(drawn: PlanAssessment["drawn"]) {
  const change = drawn?.change;
  return {
    added: change?.added.length ?? 0,
    changed: change?.changed.filter(movedOrResized).length ?? 0,
    details: change?.changed.filter(onlyDetails).length ?? 0,
    removed: change?.removed.length ?? 0,
  };
}

async function findPlan(
  ctx: TenantFunctionContext,
  args: { readonly warehouseId: Id<"warehouses">; readonly key: string },
  given?: (saved: MeasuredSizes) => MeasuredSizes,
) {
  const plan = warehousePlans(ctx).find(({ key }) => key === args.key);
  return plan
    ? assessPlan(
        ctx,
        args.warehouseId,
        plan,
        await warehouseLocations(ctx.tenantDb, args.warehouseId),
        given,
      )
    : null;
}

export const list = queryWithOrg({
  args: site,
  returns: v.array(planSummary),
  permissionCode: EDIT_LAYOUT,
  target: { table: "storageBuildings" },
  warehouseId: ({ warehouseId }) => warehouseId,
  handler: async (ctx, args) => {
    const plans = warehousePlans(ctx);
    if (!plans.length) return [];
    const locations = await warehouseLocations(ctx.tenantDb, args.warehouseId);
    return Promise.all(
      plans.map(async (plan) => {
        const assessment = await assessPlan(
          ctx,
          args.warehouseId,
          plan,
          locations,
        );
        const { drawn, stored } = assessment;
        const { building } = stored;
        const sizes = new Map(
          stored.measurements.map((row) => [row.measureId, row]),
        );
        // A plan that cannot be drawn still lists its sizes, as last applied.
        const measures =
          drawn?.rows.drawing.measures ?? stored.drawing?.measures ?? [];
        return {
          key: plan.key,
          buildingCode: plan.buildingCode,
          name: plan.name,
          ...(building ? { buildingId: building._id } : {}),
          inApp: building?.status === "ACTIVE",
          upToDate: drawn?.change.upToDate ?? false,
          ...(drawn ? { revision: drawn.rows.revision } : {}),
          ...(building?.layoutPlan?.key === plan.key
            ? { appliedAt: building.layoutPlan.appliedAt }
            : {}),
          places: drawn?.rows.places.length ?? 0,
          ...countsOf(drawn),
          ...blocksOf(assessment.blocks),
          measures: measures.map((measure) => {
            const size = sizes.get(measure.id);
            return {
              ...measure,
              ...(size
                ? { measured: size.value, measuredAt: size.updatedAt }
                : {}),
            };
          }),
        };
      }),
    );
  },
});

/**
 * One step of at most 60 places. Call it again until `done`. `revision` is the
 * version the person looked at, so nobody applies one they did not see.
 */
export const apply = mutationWithOrg({
  writer: inventoryWriter,
  args: {
    ...site,
    key: v.string(),
    revision: v.optional(v.string()),
    /** Rename places of other buildings that use a code of this plan. */
    renameOld: v.optional(v.boolean()),
  },
  returns: applyOutcome,
  permissionCode: EDIT_LAYOUT,
  target: { table: "storageBuildings" },
  warehouseId: ({ warehouseId }) => warehouseId,
  handler: async (ctx, args) => {
    const refuse = (code: string, blocks: readonly PlanBlock[] = []) => ({
      written: false as const,
      error: { code },
      ...blocksOf(blocks),
    });
    const assessment = await findPlan(ctx, args);
    if (!assessment) return refuse("NOT_FOUND");
    const { drawn } = assessment;
    if (
      drawn &&
      args.revision !== undefined &&
      args.revision !== drawn.rows.revision
    )
      return refuse("PLAN_CHANGED");
    const blocks = args.renameOld
      ? assessment.blocks.filter(({ kind }) => kind !== "CODE_USED")
      : assessment.blocks;
    if (!drawn || blocks.length) return refuse("BLOCKED", blocks);
    return {
      written: true as const,
      ...(await applyPlanStep(ctx, assessment, drawn, args.warehouseId)),
    };
  },
});

type MeasureValue = {
  readonly measureId: string;
  readonly value: number | null;
};

/** The saved sizes with these on top; `null` goes back to the plan's value. */
const withValues =
  (values: readonly MeasureValue[]) =>
  (saved: MeasuredSizes): MeasuredSizes => {
    const next = new Map(Object.entries(saved));
    for (const { measureId, value } of values)
      if (value === null) next.delete(measureId);
      else next.set(measureId, value);
    return Object.fromEntries(next);
  };
const badValue = (values: readonly MeasureValue[]) =>
  values.find(
    ({ value }) => value !== null && !(value >= SIZE.min && value <= SIZE.max),
  );

/** What measured sizes would do, before anybody saves them. */
export const tryMeasures = queryWithOrg({
  args: { ...site, key: v.string(), values: measureValues },
  returns: triedSizes,
  permissionCode: EDIT_LAYOUT,
  target: { table: "storageMeasurements" },
  warehouseId: ({ warehouseId }) => warehouseId,
  handler: async (ctx, args) => {
    const wrong = badValue(args.values);
    if (wrong)
      return {
        drawn: false as const,
        code: "SIZE_INVALID" as const,
        measureId: wrong.measureId,
      };
    const assessment = await findPlan(ctx, args, withValues(args.values));
    if (!assessment)
      return { drawn: false as const, code: "NOT_FOUND" as const };
    const { drawn, blocks } = assessment;
    if (!drawn) return { drawn: false as const, code: "CANNOT_DRAW" as const };
    const stock = blocks.filter(isStockBlock);
    const { w, d, h, floors, places, areas, racks, signs } = drawn.layout;
    return {
      drawn: true as const,
      layout: { w, d, h, floors, places, areas, racks, signs },
      canSave: stock.length === 0,
      ...countsOf(drawn),
      ...blocksOf(stock),
      problems: drawn.problems.slice(0, MAX_LISTED),
      problemCount: drawn.problems.length,
    };
  },
});

/**
 * Saves sizes measured on site. The plan is drawn with them from now on, so
 * it is no longer up to date until somebody applies it.
 */
export const setMeasures = mutationWithOrg({
  args: {
    ...site,
    key: v.string(),
    requestId: v.string(),
    values: measureValues,
  },
  returns: measuredOutcome,
  permissionCode: EDIT_LAYOUT,
  target: { table: "storageMeasurements" },
  warehouseId: ({ warehouseId }) => warehouseId,
  handler: async (ctx, args) => {
    const refuse = (
      code: string,
      field?: string,
      blocks: readonly PlanBlock[] = [],
    ) => ({
      written: false as const,
      error: { code, ...(field === undefined ? {} : { field }) },
      ...blocksOf(blocks),
    });
    if (!args.requestId.trim() || args.requestId.length > 200)
      return refuse("REQUEST_IDENTITY_INVALID", "requestId");
    const wrong = badValue(args.values);
    if (wrong) return refuse("SIZE_INVALID", wrong.measureId);
    const hash = await fingerprintArguments(args);
    if (!hash.ok) return refuse(hash.error.code);
    const context = writeContextOf(ctx, {
      table: "storageBuildings",
      operation: "storageLayout.plan.measure",
      requestId: args.requestId,
      warehouseId: args.warehouseId,
    });
    const replay = await replayTenantWriteIfPresent({
      ...context,
      fingerprint: args,
    });
    if (!replay.ok) return refuse(replay.error.code);
    if (replay.value) return { written: true as const, replayed: true };

    const assessment = await findPlan(ctx, args, withValues(args.values));
    if (!assessment) return refuse("NOT_FOUND");
    const { drawn, stored, blocks } = assessment;
    if (!stored.building) return refuse("NOT_IN_APP");
    if (!drawn) return refuse("CANNOT_DRAW");
    const known = new Set(drawn.layout.measures.map(({ id }) => id));
    const unknown = args.values.find(({ measureId }) => !known.has(measureId));
    if (unknown) return refuse("SIZE_UNKNOWN", unknown.measureId);
    const stock = blocks.filter(isStockBlock);
    if (stock.length) return refuse("STOCK_DOES_NOT_FIT", undefined, stock);

    const buildingId = stored.building._id;
    const rows = new Map<string, Doc<"storageMeasurements">>(
      stored.measurements.map((row) => [row.measureId, row]),
    );
    const changes = [];
    // The last value counts when a size is listed twice.
    for (const [measureId, value] of new Map(
      args.values.map((entry) => [entry.measureId, entry.value]),
    )) {
      const row = rows.get(measureId);
      if ((row?.value ?? null) === value) continue;
      const fields = {
        value,
        updatedAt: context.now,
        updatedByUserId: ctx.tenant.actor._id,
      };
      if (value === null)
        await ctx.tenantDb.delete("storageMeasurements", row!._id);
      else if (row)
        await ctx.tenantDb.patch("storageMeasurements", row._id, fields);
      else
        await ctx.tenantDb.insert("storageMeasurements", {
          ...fields,
          warehouseId: args.warehouseId,
          buildingId,
          measureId,
        });
      changes.push({
        field: measureId,
        ...(row ? { from: String(row.value) } : {}),
        ...(value === null ? {} : { to: String(value) }),
      });
    }
    await appendDomainAudit(context, {
      entityTable: "storageBuildings",
      entityId: buildingId,
      changes,
    });
    await writeIdempotencyRecord({
      tenantDb: ctx.tenantDb,
      operation: context.operation,
      requestId: args.requestId,
      requestHash: hash.value,
      resultRef: buildingId,
      resultHash: await resultIdentityDigest("storageBuildings", buildingId),
      actorUserId: ctx.tenant.actor._id,
      now: context.now,
    });
    return { written: true as const, replayed: false };
  },
});

export const member = {
  ...site,
  clerkUserId: v.string(),
  clerkOrganizationId: v.string(),
};

/** Runs functions as this member and with their rights, without a browser. */
export function asMember(
  ctx: MutationCtx,
  member: {
    readonly clerkUserId: string;
    readonly clerkOrganizationId: string;
  },
) {
  const identity = {
    subject: member.clerkUserId,
    org_id: member.clerkOrganizationId,
    issuer: "layout-plans",
    tokenIdentifier: `layout-plans|${member.clerkUserId}`,
  };
  const source = { auth: { getUserIdentity: async () => identity } };
  return async <Value>(ref: object, input: object) => {
    const result = (await tenantHandler(ref)(ctx, source, input)) as
      { ok: true; value: Value } | { ok: false };
    if (!result.ok) throw new Error("This member may not change layouts");
    return result.value;
  };
}

/** The next step of the first plan that is not up to date. */
export const applyNextAs = internalMutation({
  args: member,
  returns: v.union(v.null(), v.object({ key: v.string(), left: v.number() })),
  handler: async (ctx: MutationCtx, args) => {
    const { warehouseId } = args;
    const run = asMember(ctx, args);
    const plans = await run<{ key: string; upToDate: boolean }[]>(list, {
      warehouseId,
    });
    const next = plans.find(({ upToDate }) => !upToDate);
    if (!next) return null;
    const step = await run<
      | { written: true; left: number }
      | { written: false; error: { code: string }; blocks: unknown[] }
    >(apply, { warehouseId, key: next.key });
    if (!step.written)
      throw new Error(
        `${next.key}: ${step.error.code} ${JSON.stringify(step.blocks)}`,
      );
    return { key: next.key, left: step.left };
  },
});

/** Applies every plan of the warehouse to the end. Used by `pnpm dev:seed`. */
export const applyAllAs = internalAction({
  args: member,
  returns: v.object({ steps: v.number() }),
  handler: async (ctx, args): Promise<{ steps: number }> => {
    let steps = 0;
    while (
      await ctx.runMutation(internal.storageLayouts.plans.applyNextAs, args)
    )
      steps++;
    return { steps };
  },
});
