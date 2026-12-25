import { CODE } from "../model/authorization/featureRegistry";
import { pageArgs as cataloguePageArgs, createUnitReader } from "./catalogue";
import {
  paginatedScan,
  remainingScanCapacity,
} from "../lib/cataloguePagination";
import {
  finishedGoodsGeneration,
  summaryReadiness,
} from "../lib/finishedGoodsSummary";
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { inventoryWriter } from "../lib/inventoryWriter";
import { shippingRefusal } from "../lib/stockGuards";
import {
  quantityToMinor,
  validatePacking,
  MAX_FG_PACKAGES,
  type PackedUnit,
} from "../model/finishedGoods/packing";
import { validDimension } from "../model/finishedGoods/placement";
import {
  palletRetirementPatch,
  palletStatusPatch,
} from "../model/finishedGoods/palletLifecycle";
import { lotKey } from "../model/stock/receiving";
import {
  canReadCustomers,
  projectProductCustomerFields,
} from "../customers/warehouseScope";
import { command, compact, created, failure, stamp } from "./commands";
import {
  firstActiveMove,
  isHere,
  nextCode,
  palletOf,
  productOf,
} from "./records";
const READ = "masterData.storageLayout.read";
const OPERATE = CODE.finishedGoodsOperations.update;
const format = v.union(
  v.literal("PALLET"),
  v.literal("BOX"),
  v.literal("OTHER"),
);
const packageFields = v.object({
  quantity: v.optional(v.number()),
  lengthMm: v.optional(v.number()),
  widthMm: v.optional(v.number()),
  heightMm: v.optional(v.number()),
  weightKg: v.optional(v.number()),
  fillPercent: v.optional(v.number()),
  dimensionsChecked: v.boolean(),
});
const writeFields = {
  warehouseId: v.id("warehouses"),
  productId: v.id("finishedGoodsProducts"),
  requestId: v.string(),
  simplePacking: v.optional(v.boolean()),
  sameSize: v.optional(v.boolean()),
  batchId: v.optional(v.id("finishedGoodsBatches")),
  expectedRevision: v.optional(v.number()),
  totalQuantity: v.optional(v.number()),
  storageFormat: format,
  lot: v.optional(v.string()),
  splitMode: v.optional(
    v.union(v.literal("CAPACITY"), v.literal("EQUAL"), v.literal("MANUAL")),
  ),
  capacity: v.optional(v.number()),
  unitCount: v.optional(v.number()),
  packages: v.array(packageFields),
};
const _writeValidator = v.object(writeFields);
type BatchInput = Infer<typeof _writeValidator>;
async function batchOf(
  ctx: TenantFunctionContext,
  warehouseId: string,
  batchId: string,
) {
  const batch = await ctx.tenantDb.get<Doc<"finishedGoodsBatches">>(
    "finishedGoodsBatches",
    batchId,
  );
  return batch?.warehouseId === warehouseId ? batch : null;
}
export async function currentBatchUnits(
  ctx: TenantFunctionContext,
  batchId: Id<"finishedGoodsBatches">,
) {
  // A batch creates at most 50 current units. Retired replacements belong to
  // immutable revision history and must not enlarge the current-state read.
  return ctx.tenantDb
    .byIndex<Doc<"finishedGoodsPallets">>(
      "finishedGoodsPallets",
      "by_orgId_preparationBatchId_retiredAt",
      [
        { field: "preparationBatchId", value: batchId },
        { field: "retiredAt", value: undefined, missing: true },
      ],
    )
    .all(MAX_FG_PACKAGES);
}
/** Goods that are packed again still wait in the building they waited in. */
export function buildingWhenRepacked(
  units: readonly Doc<"finishedGoodsPallets">[],
) {
  const [first, ...others] = units.map((p) => p.waitingBuildingId);
  return others.every((id) => id === first) ? first : undefined;
}
/**
 * Goods keep their lot and its date when they are packed again: the storage
 * map may have given them these later, to some of them only. Null: goods of
 * several lots, which nobody may mix.
 */
export function lotWhenRepacked(units: readonly Doc<"finishedGoodsPallets">[]) {
  const codes = new Set(units.map(({ lot }) => lotKey(lot ?? "")));
  const ids = new Set(units.flatMap(({ lotId }) => lotId ?? []));
  const days = new Set(units.flatMap(({ expiresOn }) => expiresOn ?? []));
  if (codes.size > 1 || ids.size > 1 || days.size > 1) return null;
  const [lotId] = ids;
  const [expiresOn] = days;
  const { lot } = units.find((p) => p.lotId) ?? units[0] ?? {};
  return { lot, lotId, expiresOn };
}
/** A batch's `packages` describe its live units once they exist. */
export function packagesOf(units: readonly Doc<"finishedGoodsPallets">[]) {
  return units.map((p) => ({
    ...compact({
      quantity: p.quantity,
      lengthMm: p.lengthMm,
      widthMm: p.widthMm,
      heightMm: p.heightMm,
      weightKg: p.weightKg,
      fillPercent: p.fillPercent,
    }),
    dimensionsChecked: Boolean(p.lengthMm && p.widthMm && p.heightMm),
  }));
}
/**
 * Units of a packing batch left or came back outside the packing screens. The
 * total stays what is here plus what left: `shippedQuantity` takes what left,
 * and pieces that were found on top of the batch raise its total. An editor
 * that still has the old total cannot replace the units then. `packages`
 * describes the live units again.
 */
export async function batchUnitsChanged(
  ctx: TenantFunctionContext,
  batchId: Id<"finishedGoodsBatches">,
  leftQuantity: number,
) {
  const batch = await ctx.tenantDb.get<Doc<"finishedGoodsBatches">>(
    "finishedGoodsBatches",
    batchId,
  );
  if (!batch) return;
  const gone =
    Math.round((batch.shippedQuantity ?? 0) * 1000) +
    Math.round(leftQuantity * 1000);
  await ctx.tenantDb.patch("finishedGoodsBatches", batch._id, {
    shippedQuantity: Math.max(0, gone) / 1000,
    ...(gone < 0 && batch.totalQuantity !== undefined
      ? {
          totalQuantity: (Math.round(batch.totalQuantity * 1000) - gone) / 1000,
        }
      : {}),
    packages: packagesOf(await currentBatchUnits(ctx, batch._id)),
    ...stamp(ctx),
  });
}
/** Every physical hold is inspected independently of the convenience pallet status. */
async function editableUnit(
  ctx: TenantFunctionContext,
  unit: Doc<"finishedGoodsPallets">,
  activeMove?: Doc<"finishedGoodsMoves"> | null,
) {
  if (!isHere(unit) || shippingRefusal(unit)) return false;
  if (unit.status === "RESERVED" || unit.status === "STORED") return false;
  for (const status of ["RESERVED", "STORED"] as const) {
    for (const field of ["supportPalletId", "palletId"] as const) {
      const placement = await ctx.tenantDb
        .byIndex<Doc<"finishedGoodsPlacements">>(
          "finishedGoodsPlacements",
          `by_orgId_${field}_status`,
          [
            { field, value: unit._id },
            { field: "status", value: status },
          ],
        )
        .first();
      if (placement) return false;
    }
  }
  // Detail already selects a move for display. Mutations keep their early exits.
  if (activeMove !== undefined) return activeMove === null;
  for (const status of ["RESERVED", "IN_TRANSIT"] as const) {
    const move = await ctx.tenantDb
      .byIndex<Doc<"finishedGoodsMoves">>(
        "finishedGoodsMoves",
        "by_orgId_palletId_status",
        [
          { field: "palletId", value: unit._id },
          { field: "status", value: status },
        ],
      )
      .first();
    if (move) return false;
  }
  return true;
}
async function editableUnits(
  ctx: TenantFunctionContext,
  units: readonly Doc<"finishedGoodsPallets">[],
) {
  for (const unit of units) {
    if (!(await editableUnit(ctx, unit))) return false;
  }
  return true;
}
async function detail(
  ctx: TenantFunctionContext,
  batch: Doc<"finishedGoodsBatches">,
) {
  const units = await currentBatchUnits(ctx, batch._id);
  const managedUnits = await Promise.all(
    units.map(async (unit) => {
      const move = await firstActiveMove(ctx, unit._id);
      return {
        ...unit,
        ...(move ? { moveStatus: move.status, activeMoveId: move._id } : {}),
        editable: await editableUnit(ctx, unit, move ?? null),
      };
    }),
  );
  // Whole-batch replacement is refused once any unit has shipped out.
  const shipped = Boolean(batch.shippedQuantity);
  const editable = !shipped && managedUnits.every((unit) => unit.editable);
  return {
    batch,
    units: managedUnits,
    editable,
    ...(!editable
      ? { blockedReason: shipped ? "BATCH_SHIPPED" : "BATCH_NOT_EDITABLE" }
      : {}),
  };
}
function validateDraft(args: BatchInput, unit: string) {
  if (args.packages.length > MAX_FG_PACKAGES) return "PACKAGE_COUNT_INVALID";
  if (
    args.totalQuantity !== undefined &&
    quantityToMinor(args.totalQuantity, unit) === null
  )
    return "QUANTITY_INVALID";
  if (
    args.capacity !== undefined &&
    quantityToMinor(args.capacity, unit) === null
  )
    return "QUANTITY_INVALID";
  if (
    args.unitCount !== undefined &&
    (!Number.isInteger(args.unitCount) ||
      args.unitCount < 1 ||
      args.unitCount > MAX_FG_PACKAGES)
  )
    return "PACKAGE_COUNT_INVALID";
  if ((args.lot?.length ?? 0) > 100) return "FIELD_INVALID";
  for (const row of args.packages) {
    if (
      row.fillPercent !== undefined &&
      (!Number.isInteger(row.fillPercent) ||
        row.fillPercent < 1 ||
        row.fillPercent > 100)
    )
      return "FILL_PERCENT_INVALID";
    if (
      row.quantity !== undefined &&
      quantityToMinor(row.quantity, unit) === null
    )
      return "QUANTITY_INVALID";
    if (
      [row.lengthMm, row.widthMm, row.heightMm].some(
        (n) => n !== undefined && !validDimension(n),
      )
    )
      return "DIMENSIONS_INVALID";
    if (
      row.weightKg !== undefined &&
      (!Number.isFinite(row.weightKg) ||
        row.weightKg <= 0 ||
        row.weightKg > 1_000_000)
    )
      return "WEIGHT_INVALID";
  }
  return null;
}
async function save(
  ctx: TenantFunctionContext,
  args: BatchInput,
  commit: boolean,
) {
  const result = await command(
    ctx,
    args,
    commit ? "finishedGoods.batch.commit" : "finishedGoods.batch.draft",
    "finishedGoodsBatchRevisions",
    async () => {
      const product = await productOf(ctx, args);
      if (!product) return failure("NOT_FOUND");
      if (product.status !== "ACTIVE") return failure("PRODUCT_DRAFT");
      const before = args.batchId
        ? await batchOf(ctx, args.warehouseId, args.batchId)
        : null;
      if (args.batchId && (!before || before.productId !== args.productId))
        return failure("NOT_FOUND");
      if (before && args.expectedRevision !== before.revision)
        return failure("STALE_REVISION");
      if (before?.status === "CREATED" && !commit)
        return failure("BATCH_ALREADY_CREATED");
      const error = validateDraft(args, product.unit);
      if (error) return failure(error);
      if (commit) {
        if (args.totalQuantity === undefined)
          return failure("QUANTITY_INVALID");
        const invalid = validatePacking(
          args.totalQuantity,
          args.packages as PackedUnit[],
          product.unit,
          args.simplePacking ? "SIMPLE" : "GEOMETRIC",
        );
        if (invalid) return failure(invalid);
      }
      const oldUnits = before ? await currentBatchUnits(ctx, before._id) : [];
      if (before?.status === "CREATED") {
        // Shipped units are gone; replacing the whole batch would recreate
        // them. Repack the remaining units instead (`repackAvailable`).
        if (before.shippedQuantity) return failure("BATCH_SHIPPED");
        if (
          quantityToMinor(args.totalQuantity!, product.unit) !==
          quantityToMinor(before.totalQuantity!, product.unit)
        )
          return failure("BATCH_TOTAL_LOCKED");
        if (!(await editableUnits(ctx, oldUnits)))
          return failure("BATCH_NOT_EDITABLE");
      }
      const typedLot = args.lot?.trim();
      const kept = lotWhenRepacked(oldUnits);
      // The page shows the lot of the batch, not one the map gave its units:
      // typing that one is no other lot either.
      const newLot =
        !oldUnits.length ||
        ((typedLot || "") !== (before?.lot || "") &&
          !(kept?.lotId && lotKey(kept.lot ?? "") === lotKey(typedLot ?? "")));
      if (!kept && !newLot) return failure("LOTS_DIFFER");
      const goods: Partial<NonNullable<typeof kept>> =
        newLot || !kept ? { lot: typedLot } : kept;
      const revision = (before?.revision ?? 0) + 1;
      const fields = {
        warehouseId: args.warehouseId,
        productId: args.productId,
        revision,
        status: commit ? ("CREATED" as const) : ("DRAFT" as const),
        totalQuantity: args.totalQuantity,
        storageFormat: args.storageFormat,
        simplePacking: args.simplePacking,
        sameSize: args.sameSize,
        lot: typedLot,
        splitMode: args.splitMode,
        capacity: args.capacity,
        unitCount: args.unitCount,
        packages: args.packages,
        ...stamp(ctx),
      };
      const batchId = before
        ? before._id
        : ((await ctx.tenantDb.insert("finishedGoodsBatches", {
            ...compact(fields),
            ...created(ctx),
          })) as Id<"finishedGoodsBatches">);
      if (before)
        await ctx.tenantDb.patch("finishedGoodsBatches", batchId, fields);
      const palletIds: Id<"finishedGoodsPallets">[] = [];
      if (commit) {
        for (const unit of oldUnits)
          await ctx.tenantDb.patch("finishedGoodsPallets", unit._id, {
            ...palletRetirementPatch(
              "REPACKED",
              Date.now(),
              `Replaced by preparation batch revision ${revision}`,
            ),
            ...stamp(ctx),
          });
        for (const row of args.packages) {
          const palletId = await ctx.tenantDb.insert("finishedGoodsPallets", {
            warehouseId: args.warehouseId,
            productId: args.productId,
            preparationBatchId: batchId,
            batchRevision: revision,
            storageFormat: args.storageFormat,
            code: await nextCode(ctx, args.warehouseId, "pallet"),
            quantity: row.quantity!,
            ...compact({
              lengthMm: row.lengthMm,
              widthMm: row.widthMm,
              heightMm: row.heightMm,
              weightKg: row.weightKg,
              lot: goods.lot,
              lotId: goods.lotId,
              expiresOn: goods.expiresOn,
              waitingBuildingId: buildingWhenRepacked(oldUnits),
              sameSize: args.sameSize,
              fillPercent: row.fillPercent,
            }),
            ...palletStatusPatch("AWAITING_PLACEMENT", Date.now()),
            ...created(ctx),
          });
          palletIds.push(palletId as Id<"finishedGoodsPallets">);
        }
      }
      const receipt = await ctx.tenantDb.insert("finishedGoodsBatchRevisions", {
        ...compact(fields),
        ...created(ctx),
        batchId,
        requestId: args.requestId,
        palletIds,
      });
      return { documentId: receipt };
    },
  );
  if (!result.written) return result;
  const receipt = await ctx.tenantDb.get<Doc<"finishedGoodsBatchRevisions">>(
    "finishedGoodsBatchRevisions",
    result.documentId,
  );
  if (!receipt) return failure("REPLAY_RESULT_UNVERIFIABLE");
  return {
    ...result,
    documentId: receipt.batchId,
    batchId: receipt.batchId,
    revision: receipt.revision,
    palletIds: receipt.palletIds,
  };
}
export const saveBatchDraft = mutationWithOrg({
  writer: inventoryWriter,
  args: writeFields,
  returns: v.any(),
  permissionCode: OPERATE,
  target: { table: "finishedGoodsBatches" },
  warehouseId: (a) => a.warehouseId,
  handler: (ctx, args) => save(ctx, args, false),
});
export const commitBatch = mutationWithOrg({
  writer: inventoryWriter,
  args: writeFields,
  returns: v.any(),
  permissionCode: OPERATE,
  target: { table: "finishedGoodsBatches" },
  warehouseId: (a) => a.warehouseId,
  handler: (ctx, args) => save(ctx, args, true),
});
export const getBatch = queryWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    batchId: v.id("finishedGoodsBatches"),
  },
  returns: v.any(),
  permissionCode: READ,
  target: { table: "finishedGoodsBatches" },
  warehouseId: (a) => a.warehouseId,
  handler: async (ctx, args) => {
    const batch = await batchOf(ctx, args.warehouseId, args.batchId);
    if (!batch) return null;
    const product = await productOf(ctx, batch);
    if (!product) return null;
    return {
      ...(await detail(ctx, batch)),
      product: projectProductCustomerFields(
        product,
        await canReadCustomers(ctx),
      ),
    };
  },
});
/** Immutable revision rows are fetched only when history is opened. */
export const pageBatchRevisions = queryWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    batchId: v.id("finishedGoodsBatches"),
    pageSize: v.number(),
    cursor: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: READ,
  target: { table: "finishedGoodsBatchRevisions" },
  warehouseId: (a) => a.warehouseId,
  handler: async (ctx, args) => {
    if (
      !Number.isInteger(args.pageSize) ||
      args.pageSize < 1 ||
      args.pageSize > 25
    )
      throw new Error("Invalid history page size");
    if (!(await batchOf(ctx, args.warehouseId, args.batchId))) return null;
    return ctx.tenantDb
      .byIndex<Doc<"finishedGoodsBatchRevisions">>(
        "finishedGoodsBatchRevisions",
        "by_orgId_batchId_revision",
        [{ field: "batchId", value: args.batchId }],
      )
      .page({ limit: args.pageSize, cursor: args.cursor, order: "desc" });
  },
});
export const cancelLegacyUnit = mutationWithOrg({
  writer: inventoryWriter,
  args: {
    warehouseId: v.id("warehouses"),
    palletId: v.id("finishedGoodsPallets"),
    reason: v.string(),
    expectedUpdatedAt: v.number(),
    requestId: v.string(),
  },
  returns: v.any(),
  permissionCode: OPERATE,
  target: { table: "finishedGoodsPallets" },
  warehouseId: (a) => a.warehouseId,
  handler: (ctx, args) =>
    command(
      ctx,
      args,
      "finishedGoods.legacy.cancel",
      "finishedGoodsPallets",
      async () => {
        const unit = await palletOf(ctx, args);
        if (!unit) return failure("NOT_FOUND");
        if (unit.preparationBatchId) return failure("LEGACY_UNIT_REQUIRED");
        if (unit.updatedAt !== args.expectedUpdatedAt)
          return failure("STALE_REVISION");
        if (!args.reason.trim() || args.reason.length > 2000)
          return failure("REASON_REQUIRED");
        if (!(await editableUnits(ctx, [unit])))
          return failure("BATCH_NOT_EDITABLE");
        await ctx.tenantDb.patch("finishedGoodsPallets", unit._id, {
          ...palletRetirementPatch("CANCELLED", Date.now(), args.reason.trim()),
          ...stamp(ctx),
        });
        return { documentId: unit._id };
      },
    ),
});

/** Catalogue pages intentionally omit unit detail and revision history. */
export const pageProductBatches = queryWithOrg({
  args: { ...cataloguePageArgs, productId: v.id("finishedGoodsProducts") },
  returns: v.any(),
  permissionCode: READ,
  target: { table: "finishedGoodsBatches" },
  warehouseId: (a) => a.warehouseId,
  handler: async (ctx, args) => {
    const generation = async () =>
      finishedGoodsGeneration(
        ctx.tenantDb,
        args.warehouseId,
        (await summaryReadiness(ctx.tenantDb, args.warehouseId))?.generation ??
          0,
      );
    return paginatedScan(ctx, {
      scope: ["batches", args.warehouseId, args.productId],
      generation,
      pageSize: args.pageSize,
      cursor: args.cursor,
      scanCursor: args.scanCursor,
      read: (cursor, endCursor) =>
        ctx.tenantDb
          .byIndex<Doc<"finishedGoodsBatches">>(
            "finishedGoodsBatches",
            "by_orgId_warehouseId_productId_updatedAt",
            [
              { field: "warehouseId", value: args.warehouseId },
              { field: "productId", value: args.productId },
            ],
          )
          .page({
            limit: remainingScanCapacity(args.scanCursor, args.pageSize),
            cursor,
            endCursor,
            order: "desc",
          }),
      get: async (id) => {
        const row = await batchOf(ctx, args.warehouseId, id);
        return row?.productId === args.productId ? row : null;
      },
      hydrate: async (batch) => {
        const { packages, ...header } = batch;
        return {
          _id: batch._id,
          batch: header,
          unitCount: batch.status === "CREATED" ? packages.length : 0,
        };
      },
      matches: () => true,
    });
  },
});
export const pageLegacyUnits = queryWithOrg({
  args: { ...cataloguePageArgs, productId: v.id("finishedGoodsProducts") },
  returns: v.any(),
  permissionCode: READ,
  target: { table: "finishedGoodsPallets" },
  warehouseId: (a) => a.warehouseId,
  handler: async (ctx, args) => {
    const generation = async () =>
      finishedGoodsGeneration(
        ctx.tenantDb,
        args.warehouseId,
        (await summaryReadiness(ctx.tenantDb, args.warehouseId))?.generation ??
          0,
      );
    return paginatedScan(ctx, {
      scope: ["legacy-units", args.warehouseId, args.productId],
      generation,
      pageSize: args.pageSize,
      cursor: args.cursor,
      scanCursor: args.scanCursor,
      read: (cursor, endCursor) =>
        ctx.tenantDb
          .byIndex<Doc<"finishedGoodsPallets">>(
            "finishedGoodsPallets",
            "by_orgId_warehouseId_productId_updatedAt",
            [
              { field: "warehouseId", value: args.warehouseId },
              { field: "productId", value: args.productId },
            ],
          )
          .page({
            limit: remainingScanCapacity(args.scanCursor, args.pageSize),
            cursor,
            endCursor,
            order: "desc",
          }),
      get: async (id) => {
        const row = await palletOf(ctx, {
          warehouseId: args.warehouseId,
          palletId: id,
        });
        return row?.productId === args.productId ? row : null;
      },
      hydrate: createUnitReader(ctx),
      matchesDocument: (unit) =>
        !unit.preparationBatchId && unit.retiredAt === undefined,
      matches: () => true,
    });
  },
});
export const resolveUnitBatch = queryWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    productId: v.id("finishedGoodsProducts"),
    palletId: v.id("finishedGoodsPallets"),
  },
  returns: v.any(),
  permissionCode: READ,
  target: { table: "finishedGoodsPallets" },
  warehouseId: (a) => a.warehouseId,
  handler: async (ctx, args) => {
    const unit = await palletOf(ctx, args);
    if (!unit || unit.productId !== args.productId) return null;
    const batch = unit.preparationBatchId
      ? await batchOf(ctx, args.warehouseId, unit.preparationBatchId)
      : null;
    if (
      unit.preparationBatchId &&
      (!batch || batch.productId !== args.productId)
    )
      return null;
    return {
      batchId: batch?._id ?? null,
      editable: await editableUnits(ctx, [unit]),
      unit: await createUnitReader(ctx)(unit),
    };
  },
});
