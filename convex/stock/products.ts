/** Stock settings of a product and the least stock to keep in a building. */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { created, stamp } from "../finishedGoods";
import { inventoryWriter } from "../lib/inventoryWriter";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import type { IsoDate } from "../model/hr/calendar";
import { amountOk } from "../model/stock/amounts";
import { isLow, lastsDays, wantedOf } from "../model/stock/ordering";
import { palletCount } from "../model/stock/receiving";
import { isExpired, roundPieces } from "../model/stock/shipping";
import { stockCommand, type StockChange } from "./command";
import { minimumOf, supplierOf } from "./deliveriesPlanning";
import { sizeOk } from "./handlingPallets";
import {
  comingTo,
  dailyUse,
  livePallets,
  NOTHING,
  stockIn,
  type LivePallet,
} from "./productsLevels";
import {
  bookOf,
  buildingReader,
  isCount,
  MAX_PIECES,
  labelReader,
  todayArg,
  todayOf,
} from "./productsShared";
import { productReader, stockProductRow } from "./rules";
import {
  buildingArgs,
  buildingOf,
  ofWarehouse,
  refused,
  rowOf,
  writeArgs,
  type StockRefusal,
} from "./shared";
import { maySeeCosts } from "./people";

const MAX_SHELF_LIFE = 3_650;
const MAX_COST = 10_000_000;
const MAX_MINIMUMS = 500;
const MAX_SHIPMENTS = 100;

const productId = v.id("finishedGoodsProducts");
const orNull = <T extends ReturnType<typeof v.number>>(value: T) =>
  v.optional(v.union(value, v.null()));

const amountOf = (items: readonly LivePallet[]) => ({
  pallets: items.length,
  pieces: roundPieces(items.reduce((sum, i) => sum + i.pallet.quantity, 0)),
});

/** What of these pallets can be shipped, and why the others cannot. */
function shareOut(items: readonly LivePallet[], today: IsoDate) {
  const of = (test: (pallet: LivePallet["pallet"]) => boolean) =>
    amountOf(items.filter(({ pallet }) => test(pallet)));
  const expired = ({ expiresOn }: LivePallet["pallet"]) =>
    isExpired({ expires: expiresOn }, today);
  return {
    ...amountOf(items),
    free: of(
      (p) =>
        p.status === "STORED" &&
        p.shipmentId === undefined &&
        p.holdReason === undefined &&
        !expired(p),
    ),
    booked: of((p) => p.shipmentId !== undefined),
    onHold: of((p) => p.holdReason !== undefined),
    expired: of(expired),
    waiting: of((p) => p.status !== "STORED"),
    notMeasured: of((p) => p.status === "AWAITING_MEASUREMENT"),
  };
}

const groupBy = <K, T>(items: readonly T[], keyOf: (item: T) => K) => {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
};

async function readProduct(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly buildingId: Id<"storageBuildings">;
    readonly productId: Id<"finishedGoodsProducts">;
  },
  today: IsoDate,
) {
  const { warehouseId, buildingId } = args;
  const known = await productReader(ctx, warehouseId)(args.productId);
  if (!known) return null;
  const [row, live, minimum, use, comingAll, costs] = await Promise.all([
    stockProductRow(ctx, args.productId),
    livePallets(ctx, warehouseId, args.productId),
    minimumOf(ctx, buildingId, args.productId),
    dailyUse(ctx, buildingId, args.productId, today),
    comingTo(ctx, buildingId),
    maySeeCosts(ctx),
  ]);
  const building = buildingReader(ctx);
  const here = live.items.filter((item) => item.buildingId === buildingId);
  const share = shareOut(here, today);
  const coming = comingAll.sums.get(args.productId) ?? 0;
  const level = minimum && {
    least: minimum.least,
    orderUpTo: minimum.orderUpTo,
    here: share.pieces,
    coming,
    perPallet: known.perPallet,
  };
  const lots = [...groupBy(here, ({ pallet }) => pallet.lot ?? "")].map(
    ([code, items]) => ({
      id: items.find(({ pallet }) => pallet.lotId)?.pallet.lotId ?? null,
      code,
      expiresOn: items[0]!.pallet.expiresOn ?? null,
      since: Math.min(
        ...items.map(({ pallet }) => pallet.arrivedAt ?? pallet.createdAt),
      ),
      ...amountOf(items),
    }),
  );
  return {
    product: await labelReader(ctx, warehouseId)(args.productId),
    condition: known.condition,
    settings: {
      piecesPerPallet: known.perPallet ?? null,
      size: known.size
        ? {
            widthMm: known.size[0],
            depthMm: known.size[1],
            heightMm: known.size[2],
          }
        : null,
      shelfLifeDays: known.shelfLifeDays ?? null,
      supplierName: row?.supplierName ?? null,
      supplierId: row?.supplierId ?? null,
      ...(costs ? { unitCost: row?.unitCost ?? null } : {}),
    },
    here: share,
    buildings: await Promise.all(
      [
        ...groupBy(
          live.items.filter((item) => item.buildingId !== null),
          (item) => item.buildingId!,
        ),
      ].map(async ([id, items]) => ({
        ...(await building(id)),
        ...shareOut(items, today),
      })),
    ),
    /** Between two buildings. */
    onTheWay: amountOf(
      live.items.filter(({ pallet }) => pallet.transferId !== undefined),
    ),
    lots,
    minimum: minimum && {
      least: minimum.least,
      orderUpTo: minimum.orderUpTo ?? null,
    },
    usePerDay: use,
    lastsDays: lastsDays(share.pieces, use),
    coming,
    wanted: level ? wantedOf(level) : 0,
    shipments: await shipmentsWith(ctx, args, here),
    more: live.more || comingAll.more,
  };
}

/** Planned shipments that ask for the product or have some of it booked. */
async function shipmentsWith(
  ctx: TenantFunctionContext,
  args: {
    readonly buildingId: Id<"storageBuildings">;
    readonly productId: Id<"finishedGoodsProducts">;
  },
  here: readonly LivePallet[],
) {
  const { rows } = await ctx.tenantDb
    .byIndex<Doc<"stockShipments">>(
      "stockShipments",
      "by_orgId_buildingId_status_leavesOn",
      [
        { field: "buildingId", value: args.buildingId },
        { field: "status", value: "PLANNED" },
      ],
    )
    .upTo(MAX_SHIPMENTS);
  return rows.flatMap((row) => {
    const booked = here.filter(({ pallet }) => pallet.shipmentId === row._id);
    const line = row.lines.find((item) => item.productId === args.productId);
    return booked.length || line
      ? [
          {
            id: row._id,
            number: row.number,
            to: row.to ?? null,
            leavesOn: row.leavesOn,
            line: line ? { unit: line.unit, quantity: line.quantity } : null,
            pallets: booked.length,
          },
        ]
      : [];
  });
}

export const detail = queryWithOrg({
  args: { ...buildingArgs, productId, ...todayArg },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "finishedGoodsProducts", id: (args) => args.productId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) =>
    (await buildingOf(ctx, args))
      ? readProduct(ctx, args, todayOf(ctx, args))
      : null,
});

/** Products with less here than their minimum, the shortest first. */
export const low = queryWithOrg({
  args: buildingArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "storageBuildings", id: (args) => args.buildingId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    if (!(await buildingOf(ctx, args))) return null;
    const { rows, truncated } = await ctx.tenantDb
      .byIndex<Doc<"stockMinimums">>(
        "stockMinimums",
        "by_orgId_buildingId_productId",
        [{ field: "buildingId", value: args.buildingId }],
      )
      .upTo(MAX_MINIMUMS);
    const minimums = rows.filter(({ least }) => least > 0);
    if (!minimums.length) return { items: [], more: truncated };
    const [here, coming] = await Promise.all([
      stockIn(ctx, args),
      comingTo(ctx, args.buildingId),
    ]);
    const product = productReader(ctx, args.warehouseId);
    const label = labelReader(ctx, args.warehouseId);
    const items = await Promise.all(
      minimums.map(async (row) => {
        const amount = here.sums.get(row.productId) ?? NOTHING;
        if (!isLow({ least: row.least, here: amount.pieces })) return [];
        const known = await product(row.productId);
        if (!known) return [];
        const due = coming.sums.get(row.productId) ?? 0;
        const pieces = wantedOf({
          least: row.least,
          orderUpTo: row.orderUpTo,
          here: amount.pieces,
          coming: due,
          perPallet: known.perPallet,
        });
        return [
          {
            product: await label(row.productId),
            least: row.least,
            orderUpTo: row.orderUpTo ?? null,
            here: amount.pieces,
            coming: due,
            wanted: {
              pieces,
              pallets: known.perPallet
                ? palletCount(pieces, known.perPallet)
                : null,
            },
            supplierName: known.supplier ?? null,
          },
        ];
      }),
    );
    return {
      items: items.flat().sort((a, b) => a.here / a.least - b.here / b.least),
      more: truncated || here.more || coming.more,
    };
  },
});

interface SettingsInput {
  readonly warehouseId: Id<"warehouses">;
  readonly productId: Id<"finishedGoodsProducts">;
  readonly buildingId?: Id<"storageBuildings"> | undefined;
  readonly piecesPerPallet?: number | undefined;
  readonly size?:
    | {
        readonly widthMm: number;
        readonly depthMm: number;
        readonly heightMm: number;
      }
    | null
    | undefined;
  readonly shelfLifeDays?: number | null | undefined;
  readonly supplierName?: string | undefined;
  readonly supplierId?: Id<"procurementSuppliers"> | undefined;
  readonly unitCost?: number | null | undefined;
}

/** Four decimals: some goods cost less than a satang a piece. */
export const costProblem = async (
  ctx: TenantFunctionContext,
  unitCost: number | null | undefined,
) => {
  if (unitCost === undefined) return null;
  if (!(await maySeeCosts(ctx)))
    return refused("COST_RIGHT_NEEDED", undefined, "unitCost");
  return unitCost === null || (unitCost >= 0 && unitCost <= MAX_COST)
    ? null
    : refused("COST_INVALID", undefined, "unitCost");
};
export const roundCost = (cost: number) => Math.round(cost * 10_000) / 10_000;

async function saveSettings(
  ctx: TenantFunctionContext,
  input: SettingsInput,
): Promise<StockRefusal | StockChange> {
  const { warehouseId, size, shelfLifeDays, piecesPerPallet, unitCost } = input;
  const known = await productReader(ctx, warehouseId)(input.productId);
  if (!known) return refused("PRODUCT_NOT_FOUND");
  if (
    piecesPerPallet !== undefined &&
    !amountOk(piecesPerPallet, known.unit, MAX_PIECES)
  )
    return refused(
      "PER_PALLET_INVALID",
      { product: known.name },
      "piecesPerPallet",
    );
  if (size && !sizeOk(size)) return refused("SIZE_INVALID", undefined, "size");
  if (
    shelfLifeDays !== undefined &&
    shelfLifeDays !== null &&
    !isCount(shelfLifeDays, MAX_SHELF_LIFE)
  )
    return refused(
      "SHELF_LIFE_INVALID",
      { most: MAX_SHELF_LIFE },
      "shelfLifeDays",
    );
  const cost = await costProblem(ctx, unitCost);
  if (cost) return cost;
  const row = await stockProductRow(ctx, input.productId);
  const changesSupplier =
    input.supplierName !== undefined || input.supplierId !== undefined;
  const supplier = changesSupplier
    ? await supplierOf(
        ctx,
        {
          supplierName: input.supplierName ?? "",
          supplierId: input.supplierId,
        },
        row ?? undefined,
      )
    : null;
  if (supplier && "written" in supplier) return supplier;
  const buildingId = await bookOf(ctx, warehouseId, input.buildingId);
  if (!buildingId) return refused("BUILDING_NOT_FOUND");

  const fields = {
    ...(piecesPerPallet === undefined ? {} : { piecesPerPallet }),
    ...(size === undefined
      ? {}
      : {
          palletWidthMm: size?.widthMm,
          palletDepthMm: size?.depthMm,
          palletHeightMm: size?.heightMm,
        }),
    ...(shelfLifeDays === undefined
      ? {}
      : { shelfLifeDays: shelfLifeDays ?? undefined }),
    ...(supplier
      ? {
          supplierName: supplier.supplierName || undefined,
          supplierId: supplier.supplierId,
        }
      : {}),
    ...(unitCost === undefined
      ? {}
      : { unitCost: unitCost === null ? undefined : roundCost(unitCost) }),
  };
  const before: Partial<Doc<"stockProducts">> = row ?? {};
  if (
    Object.entries(fields).every(
      ([field, value]) => before[field as keyof typeof before] === value,
    )
  )
    return refused("NOTHING_CHANGED");
  if (row)
    await ctx.tenantDb.patch("stockProducts", row._id, {
      ...fields,
      ...stamp(ctx),
    });
  else
    await ctx.tenantDb.insert("stockProducts", {
      warehouseId,
      productId: input.productId,
      ...Object.fromEntries(
        Object.entries(fields).filter(([, value]) => value !== undefined),
      ),
      ...created(ctx),
    });
  return {
    documentId: input.productId,
    event: {
      buildingId,
      kind: "SETTINGS",
      key: "flows.productSaved",
      values: { product: known.name },
    },
  };
}

/** What is left out stays as it is; null clears it. */
export const save = mutationWithOrg({
  args: {
    ...writeArgs,
    productId,
    /** Whose history it goes into. Without one: the first building's. */
    buildingId: v.optional(v.id("storageBuildings")),
    piecesPerPallet: v.optional(v.number()),
    size: v.optional(
      v.union(
        v.object({
          widthMm: v.number(),
          depthMm: v.number(),
          heightMm: v.number(),
        }),
        v.null(),
      ),
    ),
    shelfLifeDays: orNull(v.number()),
    supplierName: v.optional(v.string()),
    supplierId: v.optional(v.id("procurementSuppliers")),
    unitCost: orNull(v.number()),
  },
  returns: v.any(),
  permissionCode: CODE.stock.changePlaces,
  target: { table: "finishedGoodsProducts", id: (args) => args.productId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.products.save",
      "finishedGoodsProducts",
      (inner) => saveSettings(inner, args),
    ),
});

async function saveMinimum(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly buildingId: Id<"storageBuildings">;
    readonly productId: Id<"finishedGoodsProducts">;
    readonly least: number | null;
    readonly orderUpTo?: number | null | undefined;
  },
): Promise<StockRefusal | StockChange> {
  const { warehouseId, buildingId } = args;
  if (!(await buildingOf(ctx, args))) return refused("BUILDING_NOT_FOUND");
  const product = await rowOf<Doc<"finishedGoodsProducts">>(
    ctx,
    "finishedGoodsProducts",
    warehouseId,
    args.productId,
  );
  if (!product) return refused("PRODUCT_NOT_FOUND");
  const { least } = args;
  const orderUpTo = args.orderUpTo ?? undefined;
  const isAmount = (value: number) => amountOk(value, product.unit, MAX_PIECES);
  if (least !== null && !isAmount(least))
    return refused("QUANTITY_INVALID", { product: product.name }, "least");
  if (
    least !== null &&
    orderUpTo !== undefined &&
    (!isAmount(orderUpTo) || orderUpTo < least)
  )
    return refused(
      "ORDER_LEVEL_TOO_LOW",
      { pieces: least, unit: product.unit },
      "orderUpTo",
    );
  const row = await ctx.tenantDb
    .byIndex<Doc<"stockMinimums">>(
      "stockMinimums",
      "by_orgId_buildingId_productId",
      [
        { field: "buildingId", value: buildingId },
        { field: "productId", value: product._id },
      ],
    )
    .unique();
  // Rows of the book are never removed: a least of 0 stands for no minimum.
  const fields = least
    ? { least, orderUpTo }
    : { least: 0, orderUpTo: undefined };
  if ((row?.least ?? 0) === fields.least && row?.orderUpTo === fields.orderUpTo)
    return refused("NOTHING_CHANGED");
  if (row)
    await ctx.tenantDb.patch("stockMinimums", row._id, {
      ...fields,
      ...stamp(ctx),
    });
  else
    await ctx.tenantDb.insert("stockMinimums", {
      warehouseId,
      buildingId,
      productId: product._id,
      least: fields.least,
      ...(fields.orderUpTo === undefined
        ? {}
        : { orderUpTo: fields.orderUpTo }),
      ...created(ctx),
    });
  return {
    documentId: product._id,
    event: {
      buildingId,
      kind: "SETTINGS",
      key: least ? "flows.minimumSet" : "flows.minimumRemoved",
      values: {
        product: product.name,
        ...(least ? { pieces: least, unit: product.unit } : {}),
      },
    },
  };
}

/** The least to keep in one building; null removes it. */
export const setMinimum = mutationWithOrg({
  args: {
    ...writeArgs,
    buildingId: v.id("storageBuildings"),
    productId,
    least: v.union(v.number(), v.null()),
    orderUpTo: orNull(v.number()),
  },
  returns: v.any(),
  permissionCode: CODE.stock.changePlaces,
  target: { table: "finishedGoodsProducts", id: (args) => args.productId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.products.setMinimum",
      "finishedGoodsProducts",
      (inner) => saveMinimum(inner, args),
    ),
});
