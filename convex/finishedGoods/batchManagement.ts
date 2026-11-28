import { currentBatchUnits as activeUnits } from "./batches";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { inventoryWriter } from "../lib/inventoryWriter";
import { IDEMPOTENCY_RETENTION_MS } from "../lib/idempotency";
import {
  quantityToMinor,
  validatePacking,
  MAX_FG_PACKAGES,
} from "../model/finishedGoods/packing";
import {
  canReadCustomers,
  projectProductCustomerFields,
} from "../customers/warehouseScope";
import { command, compact, created, failure, stamp } from "./commands";
import { measured, validDimension } from "../model/finishedGoods/placement";
import {
  firstActiveMove,
  hasHeldPlacement,
  nextCode,
  productOf,
} from "./records";

const scope = {
  warehouseId: v.id("warehouses"),
  batchId: v.id("finishedGoodsBatches"),
};
/** A physical hold takes precedence over the convenience unit status. */
async function unitState(
  ctx: TenantFunctionContext,
  unit: Doc<"finishedGoodsPallets">,
) {
  // Only held placements and active moves decide the lock; released
  // placements and finished moves are history and are not read here.
  const [placements, children, move] = await Promise.all([
    hasHeldPlacement(ctx, { field: "palletId", value: unit._id }),
    hasHeldPlacement(ctx, { field: "supportPalletId", value: unit._id }),
    firstActiveMove(ctx, unit._id),
  ]);
  const reason = children
    ? "SUPPORTING"
    : move
      ? "MOVING"
      : unit.status === "STORED"
        ? "STORED"
        : unit.status === "RESERVED" || placements
          ? "RESERVED"
          : null;
  return {
    ...unit,
    editable: reason === null,
    lockReason: reason,
    ...(move ? { moveStatus: move.status } : {}),
  };
}
export const get = queryWithOrg({
  args: scope,
  returns: v.any(),
  permissionCode: "masterData.storageLayout.read",
  target: { table: "finishedGoodsBatches" },
  warehouseId: (a) => a.warehouseId,
  handler: async (ctx, args) => {
    const batch = await ctx.tenantDb.get<Doc<"finishedGoodsBatches">>(
      "finishedGoodsBatches",
      args.batchId,
    );
    if (!batch || batch.warehouseId !== args.warehouseId) return null;
    const product = await productOf(ctx, batch);
    if (!product) return null;
    const units = await Promise.all(
      (await activeUnits(ctx, batch._id)).map((p) => unitState(ctx, p)),
    );
    return {
      batch,
      product: projectProductCustomerFields(
        product,
        await canReadCustomers(ctx),
      ),
      units,
    };
  },
});
export const repackAvailable = mutationWithOrg({
  writer: inventoryWriter,
  args: {
    ...scope,
    requestId: v.string(),
    expectedRevision: v.number(),
    simplePacking: v.optional(v.boolean()),
    sameSize: v.optional(v.boolean()),
    unitIds: v.array(v.id("finishedGoodsPallets")),
    packages: v.array(
      v.object({
        quantity: v.number(),
        lengthMm: v.optional(v.number()),
        widthMm: v.optional(v.number()),
        heightMm: v.optional(v.number()),
        fillPercent: v.optional(v.number()),
        weightKg: v.optional(v.number()),
        dimensionsChecked: v.boolean(),
      }),
    ),
  },
  returns: v.any(),
  permissionCode: "masterData.storageLayout.manage",
  target: { table: "finishedGoodsBatches" },
  warehouseId: (a) => a.warehouseId,
  handler: async (ctx, args) =>
    command(
      ctx,
      args,
      "finishedGoods.batch.repackAvailable",
      "finishedGoodsBatchRevisions",
      async () => {
        const batch = await ctx.tenantDb.get<Doc<"finishedGoodsBatches">>(
          "finishedGoodsBatches",
          args.batchId,
        );
        if (!batch || batch.warehouseId !== args.warehouseId)
          return failure("NOT_FOUND");
        if (
          batch.status !== "CREATED" ||
          batch.revision !== args.expectedRevision
        )
          return failure("STALE_REVISION");
        const product = await productOf(ctx, batch);
        if (!product) return failure("NOT_FOUND");
        if (product.status !== "ACTIVE") return failure("PRODUCT_DRAFT");
        const units = await activeUnits(ctx, batch._id);
        const chosen = new Set(args.unitIds);
        if (!chosen.size || chosen.size !== args.unitIds.length)
          return failure("FIELD_INVALID");
        const replacing = units.filter((p) => chosen.has(p._id));
        if (replacing.length !== chosen.size) return failure("STALE_REVISION");
        for (const unit of replacing)
          if (!(await unitState(ctx, unit)).editable)
            return failure("BATCH_NOT_EDITABLE");
        const retained = units.filter((p) => !chosen.has(p._id));
        if (retained.length + args.packages.length > MAX_FG_PACKAGES)
          return failure("PACKAGE_COUNT_INVALID");
        const selectedMinor = replacing.reduce(
          (sum, p) => sum + (quantityToMinor(p.quantity, product.unit) ?? NaN),
          0,
        );
        const invalid = validatePacking(
          selectedMinor / 1000,
          args.packages,
          product.unit,
          (args.simplePacking ?? batch.simplePacking) ? "SIMPLE" : "GEOMETRIC",
        );
        if (invalid) return failure(invalid);
        const fullMinor = units.reduce(
          (sum, p) => sum + (quantityToMinor(p.quantity, product.unit) ?? NaN),
          0,
        );
        if (
          fullMinor !==
          quantityToMinor(batch.totalQuantity ?? NaN, product.unit)
        )
          return failure("BATCH_TOTAL_LOCKED");
        const revision = batch.revision + 1;
        const newIds: Id<"finishedGoodsPallets">[] = [];
        for (const unit of replacing)
          await ctx.tenantDb.patch("finishedGoodsPallets", unit._id, {
            retiredAt: Date.now(),
            retirementReason: `Replaced by preparation batch revision ${revision}`,
            ...stamp(ctx),
          });
        for (const row of args.packages) {
          const id = await ctx.tenantDb.insert("finishedGoodsPallets", {
            warehouseId: batch.warehouseId,
            productId: batch.productId,
            preparationBatchId: batch._id,
            batchRevision: revision,
            storageFormat: batch.storageFormat,
            code: await nextCode(ctx, batch.warehouseId, "pallet"),
            quantity: row.quantity,
            ...compact({
              lengthMm: row.lengthMm,
              widthMm: row.widthMm,
              heightMm: row.heightMm,
              weightKg: row.weightKg,
              lot: batch.lot,
              sameSize: args.sameSize ?? batch.sameSize,
              fillPercent: row.fillPercent,
            }),
            status: "AWAITING_PLACEMENT",
            ...created(ctx),
          });
          newIds.push(id as Id<"finishedGoodsPallets">);
        }
        // Receipt is a complete snapshot of this revision, including unchanged physical units.
        const packages = [
          ...retained.map((p) => ({
            ...compact({
              quantity: p.quantity,
              lengthMm: p.lengthMm,
              widthMm: p.widthMm,
              heightMm: p.heightMm,
              weightKg: p.weightKg,
              fillPercent: p.fillPercent,
            }),
            dimensionsChecked: Boolean(p.lengthMm && p.widthMm && p.heightMm),
          })),
          ...args.packages,
        ];
        const fields = {
          warehouseId: batch.warehouseId,
          productId: batch.productId,
          revision,
          status: "CREATED" as const,
          totalQuantity: batch.totalQuantity,
          storageFormat: batch.storageFormat,
          simplePacking: args.simplePacking ?? batch.simplePacking,
          sameSize: args.sameSize ?? batch.sameSize,
          lot: batch.lot,
          splitMode: "MANUAL" as const,
          packages,
          ...stamp(ctx),
        };
        await ctx.tenantDb.patch("finishedGoodsBatches", batch._id, {
          ...fields,
          capacity: undefined,
          unitCount: undefined,
        });
        const receipt = await ctx.tenantDb.insert(
          "finishedGoodsBatchRevisions",
          {
            ...compact(fields),
            ...created(ctx),
            batchId: batch._id,
            requestId: args.requestId,
            palletIds: [...retained.map((p) => p._id), ...newIds],
          },
        );
        return { documentId: receipt };
      },
    ),
});

const measurementArgs = {
  ...scope,
  requestId: v.string(),
  expectedRevision: v.number(),
  lengthMm: v.number(),
  widthMm: v.number(),
  heightMm: v.number(),
  /** Present only when the operator explicitly opts into setting weight. */
  weightKg: v.optional(v.number()),
  dimensionsChecked: v.boolean(),
  /**
   * When the operator reviewed this command (client clock, ms). The server
   * refuses it once it is older than the replay window, so a request whose
   * idempotency receipt may have expired can never run as a fresh write.
   */
  reviewedAt: v.optional(v.number()),
};
/**
 * Receipts live IDEMPOTENCY_RETENTION_MS from commit. A review accepted up to
 * one day in the future (clock skew) and refused one day before retention ends
 * keeps every accepted retry inside the life of an earlier receipt.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
export const MEASUREMENT_REVIEW_WINDOW_MS = IDEMPOTENCY_RETENTION_MS - DAY_MS;
type MeasurementInput = {
  warehouseId: Id<"warehouses">;
  batchId: Id<"finishedGoodsBatches">;
  requestId: string;
  expectedRevision: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  weightKg?: number | undefined;
  dimensionsChecked: boolean;
  reviewedAt?: number | undefined;
};
/** Shared physical measurement validation; null when the values are usable. */
function measurementRefusal(args: MeasurementInput) {
  for (const field of ["lengthMm", "widthMm", "heightMm"] as const)
    if (!validDimension(args[field])) return failure("FIELD_INVALID", field);
  if (
    args.weightKg !== undefined &&
    (!Number.isFinite(args.weightKg) ||
      args.weightKg <= 0 ||
      args.weightKg > 1_000_000)
  )
    return failure("FIELD_INVALID", "weightKg");
  if (!args.dimensionsChecked) return failure("DIMENSIONS_UNCHECKED");
  if (args.reviewedAt !== undefined) {
    const now = Date.now();
    if (
      !Number.isSafeInteger(args.reviewedAt) ||
      args.reviewedAt > now + DAY_MS ||
      now - args.reviewedAt > MEASUREMENT_REVIEW_WINDOW_MS
    )
      return failure("REVIEW_EXPIRED", "reviewedAt");
  }
  return null;
}
/** The created batch at exactly the revision the operator reviewed. */
async function reviewedBatch(
  ctx: TenantFunctionContext,
  args: MeasurementInput,
) {
  const batch = await ctx.tenantDb.get<Doc<"finishedGoodsBatches">>(
    "finishedGoodsBatches",
    args.batchId,
  );
  if (!batch || batch.warehouseId !== args.warehouseId)
    return failure("NOT_FOUND");
  if (batch.status !== "CREATED" || batch.revision !== args.expectedRevision)
    return failure("STALE_REVISION");
  return batch;
}
/**
 * Writes the measurement onto `targets` in place, advances the batch revision
 * once and records a complete revision receipt carrying `provenance`.
 */
async function recordMeasurement(
  ctx: TenantFunctionContext,
  args: MeasurementInput,
  batch: Doc<"finishedGoodsBatches">,
  units: readonly Doc<"finishedGoodsPallets">[],
  targets: ReadonlySet<string>,
  provenance: (
    revision: number,
  ) => Pick<
    Doc<"finishedGoodsBatchRevisions">,
    "measurementDefault" | "measurementOverride"
  >,
) {
  const revision = batch.revision + 1;
  const next = units.map((unit) =>
    targets.has(unit._id)
      ? {
          ...unit,
          lengthMm: args.lengthMm,
          widthMm: args.widthMm,
          heightMm: args.heightMm,
          weightKg: args.weightKg ?? unit.weightKg,
        }
      : unit,
  );
  for (const unit of units)
    if (targets.has(unit._id))
      await ctx.tenantDb.patch("finishedGoodsPallets", unit._id, {
        lengthMm: args.lengthMm,
        widthMm: args.widthMm,
        heightMm: args.heightMm,
        ...compact({ weightKg: args.weightKg }),
        measurementBatchRevision: revision,
        status: "AWAITING_PLACEMENT",
        ...stamp(ctx),
        // Pallet-scoped edits compare this as their version token.
        updatedAt: Math.max(Date.now(), unit.updatedAt + 1),
      });
  const packages = next.map((p) => ({
    ...compact({
      quantity: p.quantity,
      lengthMm: p.lengthMm,
      widthMm: p.widthMm,
      heightMm: p.heightMm,
      weightKg: p.weightKg,
      fillPercent: p.fillPercent,
    }),
    dimensionsChecked: measured(p),
  }));
  const fields = {
    warehouseId: batch.warehouseId,
    productId: batch.productId,
    revision,
    status: "CREATED" as const,
    totalQuantity: batch.totalQuantity,
    storageFormat: batch.storageFormat,
    simplePacking: batch.simplePacking,
    sameSize: batch.sameSize,
    lot: batch.lot,
    splitMode: batch.splitMode,
    capacity: batch.capacity,
    unitCount: batch.unitCount,
    packages,
    ...stamp(ctx),
  };
  await ctx.tenantDb.patch("finishedGoodsBatches", batch._id, {
    revision,
    packages,
    ...stamp(ctx),
  });
  return {
    revision,
    receipt: await ctx.tenantDb.insert("finishedGoodsBatchRevisions", {
      ...compact(fields),
      ...created(ctx),
      batchId: batch._id,
      requestId: args.requestId,
      palletIds: units.map((p) => p._id),
      ...provenance(revision),
    }),
  };
}
async function receiptOf(ctx: TenantFunctionContext, id: string) {
  return ctx.tenantDb.get<Doc<"finishedGoodsBatchRevisions">>(
    "finishedGoodsBatchRevisions",
    id,
  );
}

/**
 * Applies one verified same-size measurement to selected current units in
 * place (UX-148). IDs, labels, quantities, existing measurements and, unless
 * a weight is supplied, existing weights are preserved. Units that are held,
 * moving, already measured or no longer current are skipped and recorded on
 * the revision receipt; eligible units change together in one transaction.
 */
export const applyMeasurementDefault = mutationWithOrg({
  writer: inventoryWriter,
  args: {
    ...measurementArgs,
    unitIds: v.array(v.id("finishedGoodsPallets")),
    /**
     * Each reviewed unit's version (updatedAt). A unit that changed since
     * review is skipped as CHANGED, so a retried request whose earlier answer
     * was lost can never apply to a unit the operator did not see in that state.
     */
    expectedUnitVersions: v.optional(
      v.array(
        v.object({
          unitId: v.id("finishedGoodsPallets"),
          updatedAt: v.number(),
        }),
      ),
    ),
  },
  returns: v.any(),
  permissionCode: "masterData.storageLayout.manage",
  target: { table: "finishedGoodsBatches" },
  warehouseId: (a) => a.warehouseId,
  handler: async (ctx, args) => {
    const outcome = await command(
      ctx,
      args,
      "finishedGoods.batch.applyMeasurementDefault",
      "finishedGoodsBatchRevisions",
      async () => {
        const invalid = measurementRefusal(args);
        if (invalid) return invalid;
        if (
          !args.unitIds.length ||
          args.unitIds.length > MAX_FG_PACKAGES ||
          new Set(args.unitIds).size !== args.unitIds.length
        )
          return failure("FIELD_INVALID", "unitIds");
        const versions = args.expectedUnitVersions
          ? new Map(
              args.expectedUnitVersions.map((v) => [v.unitId, v.updatedAt]),
            )
          : null;
        if (
          versions &&
          (versions.size !== args.expectedUnitVersions!.length ||
            args.unitIds.some((id) => !versions.has(id)) ||
            versions.size !== args.unitIds.length)
        )
          return failure("FIELD_INVALID", "expectedUnitVersions");
        const batch = await reviewedBatch(ctx, args);
        if ("written" in batch) return batch;
        const units = await activeUnits(ctx, batch._id);
        const applied: Id<"finishedGoodsPallets">[] = [];
        const skipped: {
          unitId: Id<"finishedGoodsPallets">;
          reason: string;
        }[] = [];
        for (const unitId of args.unitIds) {
          const unit = units.find((u) => u._id === unitId);
          const reason = !unit
            ? "NOT_CURRENT"
            : versions && versions.get(unitId) !== unit.updatedAt
              ? "CHANGED"
              : ((await unitState(ctx, unit)).lockReason ??
                (measured(unit)
                  ? "ALREADY_MEASURED"
                  : unit.status === "AWAITING_PLACEMENT" ||
                      unit.status === "AWAITING_MEASUREMENT"
                    ? null
                    : "UNAVAILABLE"));
          if (reason) skipped.push({ unitId, reason });
          else applied.push(unitId);
        }
        // Nothing is written; the refusal still names every unit's reason.
        if (!applied.length)
          return failure(
            "NO_ELIGIBLE_UNITS",
            "unitIds",
            JSON.stringify(skipped),
          );
        const { revision, receipt } = await recordMeasurement(
          ctx,
          args,
          batch,
          units,
          new Set<string>(applied),
          () => ({
            measurementDefault: {
              lengthMm: args.lengthMm,
              widthMm: args.widthMm,
              heightMm: args.heightMm,
              ...compact({ weightKg: args.weightKg }),
              appliedUnitIds: applied,
              skipped,
            },
          }),
        );
        return {
          documentId: receipt,
          changes: [
            {
              field: "revision",
              from: String(batch.revision),
              to: String(revision),
            },
            { field: "appliedUnitCount", to: String(applied.length) },
            { field: "skippedUnitCount", to: String(skipped.length) },
          ],
        };
      },
      // Refusals are final: an exact replay repeats them, never re-evaluates,
      // and only for the operator who sent the request.
      { recordRefusals: true, bindActor: true },
    );
    if (!outcome.written) return outcome;
    // Initial and replayed requests report the same immutable receipt.
    const receipt = await receiptOf(ctx, outcome.documentId);
    if (!receipt?.measurementDefault)
      return failure("REPLAY_RESULT_UNVERIFIABLE");
    return {
      ...outcome,
      revision: receipt.revision,
      applied: receipt.measurementDefault.appliedUnitIds,
      skipped: receipt.measurementDefault.skipped,
    };
  },
});

/**
 * Corrects one current unit's measurement in place (UX-148 override, v1). The
 * unit keeps its ID, label and quantity; a held placement, active move, stack
 * support, stored or reserved state refuses the correction. The replaced
 * values are recorded on the revision receipt.
 */
export const overrideUnitMeasurement = mutationWithOrg({
  writer: inventoryWriter,
  args: {
    ...measurementArgs,
    unitId: v.id("finishedGoodsPallets"),
    /** The unit's reviewed version (updatedAt); any later change refuses. */
    expectedUnitVersion: v.number(),
    contractVersion: v.literal(1),
  },
  returns: v.any(),
  permissionCode: "masterData.storageLayout.manage",
  target: { table: "finishedGoodsBatches" },
  warehouseId: (a) => a.warehouseId,
  handler: async (ctx, args) => {
    const outcome = await command(
      ctx,
      args,
      "finishedGoods.batch.overrideUnitMeasurement.v1",
      "finishedGoodsBatchRevisions",
      async () => {
        const invalid = measurementRefusal(args);
        if (invalid) return invalid;
        const batch = await reviewedBatch(ctx, args);
        if ("written" in batch) return batch;
        const units = await activeUnits(ctx, batch._id);
        const unit = units.find((u) => u._id === args.unitId);
        if (!unit) return failure("NOT_FOUND", "unitId", "NOT_CURRENT");
        if (unit.updatedAt !== args.expectedUnitVersion)
          return failure("UNIT_CHANGED", "unitId", "CHANGED");
        const { lockReason } = await unitState(ctx, unit);
        if (lockReason)
          return failure("BATCH_NOT_EDITABLE", "unitId", lockReason);
        if (
          unit.status !== "AWAITING_PLACEMENT" &&
          unit.status !== "AWAITING_MEASUREMENT"
        )
          return failure("BATCH_NOT_EDITABLE", "unitId", "UNAVAILABLE");
        const { revision, receipt } = await recordMeasurement(
          ctx,
          args,
          batch,
          units,
          new Set<string>([unit._id]),
          () => ({
            measurementOverride: {
              version: 1 as const,
              unitId: unit._id,
              lengthMm: args.lengthMm,
              widthMm: args.widthMm,
              heightMm: args.heightMm,
              ...compact({ weightKg: args.weightKg }),
              previous: compact({
                lengthMm: unit.lengthMm,
                widthMm: unit.widthMm,
                heightMm: unit.heightMm,
                weightKg: unit.weightKg,
                measurementBatchRevision: unit.measurementBatchRevision,
              }),
            },
          }),
        );
        return {
          documentId: receipt,
          changes: [
            {
              field: "revision",
              from: String(batch.revision),
              to: String(revision),
            },
            { field: "overriddenUnitId", to: unit._id },
          ],
        };
      },
      // Refusals are final: an exact replay repeats them, never re-evaluates,
      // and only for the operator who sent the request.
      { recordRefusals: true, bindActor: true },
    );
    if (!outcome.written) return outcome;
    const receipt = await receiptOf(ctx, outcome.documentId);
    if (!receipt?.measurementOverride)
      return failure("REPLAY_RESULT_UNVERIFIABLE");
    return {
      ...outcome,
      revision: receipt.revision,
      applied: [receipt.measurementOverride.unitId],
      skipped: [],
    };
  },
});

/** Immutable revision receipt: retired labels map to the complete replacement group. */
export const replacementLabels = queryWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    receiptId: v.optional(v.id("finishedGoodsBatchRevisions")),
    batchId: v.optional(v.id("finishedGoodsBatches")),
    revision: v.optional(v.number()),
  },
  returns: v.any(),
  permissionCode: "masterData.storageLayout.read",
  target: { table: "finishedGoodsBatchRevisions" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const receipt = args.receiptId
      ? await ctx.tenantDb.get<Doc<"finishedGoodsBatchRevisions">>(
          "finishedGoodsBatchRevisions",
          args.receiptId,
        )
      : args.batchId && args.revision
        ? await ctx.tenantDb
            .byIndex<Doc<"finishedGoodsBatchRevisions">>(
              "finishedGoodsBatchRevisions",
              "by_orgId_batchId_revision",
              [
                { field: "batchId", value: args.batchId },
                { field: "revision", value: args.revision },
              ],
            )
            .first()
        : null;
    if (!receipt || receipt.warehouseId !== args.warehouseId) return null;
    const previous = await ctx.tenantDb
      .byIndex<Doc<"finishedGoodsBatchRevisions">>(
        "finishedGoodsBatchRevisions",
        "by_orgId_batchId_revision",
        [
          { field: "batchId", value: receipt.batchId },
          { field: "revision", value: receipt.revision - 1 },
        ],
      )
      .first();
    const before = new Set(previous?.palletIds ?? []);
    const after = new Set(receipt.palletIds);
    const describe = async (id: string) => {
      const unit = await ctx.tenantDb.get<Doc<"finishedGoodsPallets">>(
        "finishedGoodsPallets",
        id,
      );
      return unit
        ? { id: unit._id, code: unit.code, quantity: unit.quantity }
        : null;
    };
    const retired = await Promise.all(
      [...before].filter((id) => !after.has(id)).map(describe),
    );
    const replacements = await Promise.all(
      [...after].filter((id) => !before.has(id)).map(describe),
    );
    return {
      revision: receipt.revision,
      retired: retired.filter((item) => item !== null),
      replacements: replacements.filter((item) => item !== null),
    };
  },
});
