/** What we expect from suppliers: asking, ordering, changing and closing it. */
import type { Doc, Id } from "../_generated/dataModel";
import { created, stamp } from "../finishedGoods";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  PROCUREMENT_ENTRY_PERMISSION_CODES,
  PROCUREMENT_PERMISSION,
} from "../model/authorization/navigationPermissions";
import { addDays, isIsoDate } from "../model/hr/calendar";
import { wantedOf } from "../model/stock/ordering";
import { dueOf } from "../model/stock/receiving";
import { roundPieces } from "../model/stock/shipping";
import type { StockChange } from "./command";
import { comingTo, NOTHING, stockIn } from "./productsLevels";
import { tooLong, typed } from "./productsShared";
import { productReader, stockProductRow, unitOf } from "./rules";
import {
  buildingOf,
  dayOf,
  MAX_NOTE,
  MAX_PALLETS,
  nextNumbers,
  refused,
  rowOf,
  type StockRefusal,
} from "./shared";
import { lineProblem, MAX_LINES } from "./shipmentsPlanning";

type Delivery = Doc<"stockDeliveries">;
type Line = Delivery["lines"][number];
type Supplier = Pick<Delivery, "supplierName" | "supplierId">;
/** Goods asked for because they run low are wanted within a week. */
const NEEDED_WITHIN = 7;

/** A delivery that can still be changed, or why not. */
export async function openDelivery(
  ctx: TenantFunctionContext,
  warehouseId: string,
  deliveryId: string,
): Promise<{ delivery: Delivery } | StockRefusal> {
  const delivery = await rowOf<Delivery>(
    ctx,
    "stockDeliveries",
    warehouseId,
    deliveryId,
  );
  if (!delivery) return refused("DELIVERY_NOT_FOUND");
  return delivery.status === "REQUESTED" || delivery.status === "EXPECTED"
    ? { delivery }
    : refused(
        delivery.status === "DONE" ? "DELIVERY_DONE" : "DELIVERY_CANCELLED",
        { number: delivery.number },
      );
}

const planned = (
  delivery: Pick<Delivery, "_id" | "buildingId" | "number" | "supplierName">,
  key: string,
  values: Readonly<Record<string, string | number>> = {},
): StockChange => ({
  documentId: delivery._id,
  event: {
    buildingId: delivery.buildingId,
    kind: "PLANNED",
    key: `flows.${key}`,
    values: { number: delivery.number, ...values },
    ...(delivery.supplierName ? { party: delivery.supplierName } : {}),
  },
});

export interface DeliveryInput {
  readonly warehouseId: Id<"warehouses">;
  readonly buildingId: Id<"storageBuildings">;
  readonly deliveryId?: Id<"stockDeliveries"> | undefined;
  readonly rev?: number | undefined;
  readonly asked: boolean;
  readonly supplierName: string;
  readonly supplierId?: Id<"procurementSuppliers"> | undefined;
  readonly expectedOn: string;
  readonly reference?: string | undefined;
  readonly purchaseOrderId?: Id<"procurementOrders"> | undefined;
  readonly note?: string | undefined;
  readonly lines: readonly {
    readonly productId: Id<"finishedGoodsProducts">;
    readonly quantity: number;
  }[];
}

/** The supplier with the name it has today, if this person may link it. */
export async function supplierOf(
  ctx: TenantFunctionContext,
  input: Pick<DeliveryInput, "supplierName" | "supplierId">,
  was?: Partial<Supplier>,
): Promise<Supplier | StockRefusal> {
  const supplierName = typed(input.supplierName) ?? "";
  const { supplierId } = input;
  if (!supplierId)
    return (
      tooLong({ supplierName }) ?? {
        supplierName,
      }
    );
  if (supplierId === was?.supplierId)
    return { supplierName: was.supplierName ?? supplierName, supplierId };
  const may = await grantedPermissionsAmong(
    ctx,
    PROCUREMENT_ENTRY_PERMISSION_CODES,
  );
  const row = may.length
    ? await ctx.tenantDb.get<Doc<"procurementSuppliers">>(
        "procurementSuppliers",
        supplierId,
      )
    : null;
  return row?.status === "ACTIVE"
    ? { supplierName: row.name, supplierId }
    : refused("SUPPLIER_NOT_FOUND", undefined, "supplierId");
}

/** Links only an order that this person may receive here. */
async function orderProblem(
  ctx: TenantFunctionContext,
  { warehouseId, purchaseOrderId }: DeliveryInput,
  was: Delivery | undefined,
) {
  if (!purchaseOrderId || purchaseOrderId === was?.purchaseOrderId) return null;
  const may = await grantedPermissionsAmong(ctx, [
    PROCUREMENT_PERMISSION.receiptRecord,
  ]);
  const order = may.length
    ? await ctx.tenantDb.get<Doc<"procurementOrders">>(
        "procurementOrders",
        purchaseOrderId,
      )
    : null;
  return order?.destinationWarehouseId === warehouseId &&
    order.status === "ACTIVE"
    ? null
    : refused("ORDER_NOT_FOUND", undefined, "purchaseOrderId");
}

/** The new lines with what came already; never below that. */
async function linesOf(
  ctx: TenantFunctionContext,
  input: DeliveryInput,
  was: readonly Line[],
): Promise<Line[] | StockRefusal> {
  const wanted = new Map(input.lines.map((line) => [line.productId, line]));
  const product = productReader(ctx, input.warehouseId);
  for (const { productId, received, refused: bad } of was) {
    const left = wanted.get(productId);
    if (left ? left.quantity >= received : !received && !bad) continue;
    const known = await product(productId);
    return refused(
      "BELOW_RECEIVED",
      {
        product: known?.name ?? "—",
        pieces: received,
        unit: known?.unit ?? "",
      },
      "lines",
    );
  }
  return input.lines.map(({ productId, quantity }) => {
    const before = was.find((line) => line.productId === productId);
    return {
      productId,
      quantity,
      received: before?.received ?? 0,
      refused: before?.refused ?? 0,
    };
  });
}

export async function saveDelivery(
  ctx: TenantFunctionContext,
  input: DeliveryInput,
): Promise<StockRefusal | StockChange> {
  const { warehouseId, buildingId, expectedOn } = input;
  if (!(await buildingOf(ctx, input))) return refused("BUILDING_NOT_FOUND");
  let was: Delivery | undefined;
  if (input.deliveryId) {
    const found = await openDelivery(ctx, warehouseId, input.deliveryId);
    if ("written" in found) return found;
    was = found.delivery;
    if (was.buildingId !== buildingId) return refused("DELIVERY_NOT_FOUND");
    if (input.rev !== undefined && input.rev !== was.updatedAt)
      return refused("PLAN_CHANGED_MEANWHILE", { number: was.number });
  }
  if (!isIsoDate(expectedOn))
    return refused("DATE_INVALID", undefined, "expectedOn");
  if (expectedOn < dayOf(ctx) && expectedOn !== was?.expectedOn)
    return refused("DATE_IN_THE_PAST", undefined, "expectedOn");
  if (!input.lines.length) return refused("NOTHING_CHOSEN", undefined, "lines");
  const problem =
    tooLong({ reference: input.reference }) ??
    tooLong({ note: input.note }, MAX_NOTE) ??
    (await lineProblem(
      ctx,
      warehouseId,
      input.lines.map((line) => ({ ...line, unit: "PIECES" as const })),
    )) ??
    (await orderProblem(ctx, input, was));
  if (problem) return problem;
  const supplier = await supplierOf(ctx, input, was);
  if ("written" in supplier) return supplier;
  // What was ordered stays ordered.
  const asked = input.asked && was?.status !== "EXPECTED";
  if (!asked && !supplier.supplierName)
    return refused("SUPPLIER_NEEDED", undefined, "supplierName");
  const lines = await linesOf(ctx, input, was?.lines ?? []);
  if ("written" in lines) return lines;

  const status = asked
    ? ("REQUESTED" as const)
    : lines.every((line) => !dueOf(line))
      ? ("DONE" as const)
      : ("EXPECTED" as const);
  const reference = typed(input.reference);
  const note = typed(input.note);
  const { purchaseOrderId } = input;
  const values = { day: expectedOn };
  if (was) {
    await ctx.tenantDb.patch("stockDeliveries", was._id, {
      status,
      supplierName: supplier.supplierName,
      supplierId: supplier.supplierId,
      expectedOn,
      reference,
      purchaseOrderId,
      note,
      lines,
      ...stamp(ctx),
    });
    return planned(
      { ...was, ...supplier },
      asked
        ? "requestChanged"
        : was.status === "REQUESTED"
          ? "ordered"
          : "deliveryChanged",
      { ...values, from: supplier.supplierName },
    );
  }
  const [number] = await nextNumbers(ctx, warehouseId, "DELIVERY");
  const id = (await ctx.tenantDb.insert("stockDeliveries", {
    warehouseId,
    buildingId,
    number: number!,
    status,
    ...supplier,
    expectedOn,
    ...(reference ? { reference } : {}),
    ...(purchaseOrderId ? { purchaseOrderId } : {}),
    ...(note ? { note } : {}),
    lines,
    ...created(ctx),
  })) as Id<"stockDeliveries">;
  return planned(
    { _id: id, buildingId, number: number!, ...supplier },
    asked ? "asked" : "deliveryExpected",
    asked
      ? {
          ...values,
          products: lines.length,
          pieces: roundPieces(
            lines.reduce((sum, { quantity }) => sum + quantity, 0),
          ),
          unit: await unitOf(
            ctx,
            warehouseId,
            lines.map(({ productId }) => productId),
          ),
        }
      : { ...values, from: supplier.supplierName },
  );
}

interface One {
  readonly warehouseId: Id<"warehouses">;
  readonly deliveryId: Id<"stockDeliveries">;
}

/** A request was ordered, so its goods are expected from now on. */
export async function orderDelivery(
  ctx: TenantFunctionContext,
  args: One & {
    readonly expectedOn?: string | undefined;
    readonly reference?: string | undefined;
    readonly supplierName?: string | undefined;
    readonly supplierId?: Id<"procurementSuppliers"> | undefined;
  },
): Promise<StockRefusal | StockChange> {
  const found = await openDelivery(ctx, args.warehouseId, args.deliveryId);
  if ("written" in found) return found;
  const { delivery } = found;
  if (delivery.status !== "REQUESTED")
    return refused("ORDERED_ALREADY", { number: delivery.number });
  const expectedOn = args.expectedOn ?? delivery.expectedOn;
  if (!isIsoDate(expectedOn))
    return refused("DATE_INVALID", undefined, "expectedOn");
  if (args.expectedOn && expectedOn < dayOf(ctx))
    return refused("DATE_IN_THE_PAST", undefined, "expectedOn");
  const long = tooLong({ reference: args.reference });
  if (long) return long;
  const supplier =
    args.supplierId || typed(args.supplierName)
      ? await supplierOf(
          ctx,
          {
            supplierName: args.supplierName ?? "",
            supplierId: args.supplierId,
          },
          delivery,
        )
      : delivery;
  if ("written" in supplier) return supplier;
  const { supplierName, supplierId } = supplier;
  if (!supplierName)
    return refused("SUPPLIER_NEEDED", undefined, "supplierName");
  await ctx.tenantDb.patch("stockDeliveries", delivery._id, {
    status: "EXPECTED",
    supplierName,
    supplierId,
    expectedOn,
    reference: typed(args.reference) ?? delivery.reference,
    ...stamp(ctx),
  });
  return planned({ ...delivery, supplierName }, "ordered", {
    day: expectedOn,
    from: supplierName,
  });
}

export async function cancelDelivery(
  ctx: TenantFunctionContext,
  args: One,
): Promise<StockRefusal | StockChange> {
  const found = await openDelivery(ctx, args.warehouseId, args.deliveryId);
  if ("written" in found) return found;
  const { delivery } = found;
  // Its receipts have to keep the delivery they belong to.
  if (delivery.lines.some((line) => line.received || line.refused))
    return refused("SOMETHING_CAME", { number: delivery.number });
  await ctx.tenantDb.patch("stockDeliveries", delivery._id, {
    status: "CANCELLED",
    ...stamp(ctx),
  });
  return planned(
    delivery,
    delivery.status === "REQUESTED" ? "requestCancelled" : "deliveryCancelled",
  );
}

/** The supplier will not send the rest. */
export async function closeRest(
  ctx: TenantFunctionContext,
  args: One & { readonly reason: string },
): Promise<StockRefusal | StockChange> {
  const found = await openDelivery(ctx, args.warehouseId, args.deliveryId);
  if ("written" in found) return found;
  const { delivery } = found;
  if (delivery.status === "REQUESTED")
    return refused("NOT_ORDERED_YET", { number: delivery.number });
  const reason = typed(args.reason);
  if (!reason) return refused("REASON_NEEDED", undefined, "reason");
  const long = tooLong({ reason }, MAX_NOTE);
  if (long) return long;
  await ctx.tenantDb.patch("stockDeliveries", delivery._id, {
    status: "DONE",
    closedReason: reason,
    ...stamp(ctx),
  });
  const change = planned(delivery, "restClosed", { note: reason });
  return { ...change, event: { ...change.event!, reason } };
}

/** One request per supplier for the products that run low here. */
export async function askForAll(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly buildingId: Id<"storageBuildings">;
    readonly productIds: readonly Id<"finishedGoodsProducts">[];
  },
): Promise<StockRefusal | StockChange> {
  const { warehouseId, buildingId } = args;
  if (!(await buildingOf(ctx, args))) return refused("BUILDING_NOT_FOUND");
  const productIds = [...new Set(args.productIds)];
  if (productIds.length > MAX_PALLETS)
    return refused("TOO_MANY_PRODUCTS", { most: MAX_PALLETS });
  const product = productReader(ctx, warehouseId);
  const [here, coming] = await Promise.all([
    stockIn(ctx, args),
    comingTo(ctx, buildingId),
  ]);
  // Half a sum would order goods that are here already.
  if (here.more || coming.more) return refused("TOO_MUCH_TO_ADD_UP");
  const bySupplier = new Map<string, Supplier & { lines: Line[] }>();
  for (const productId of productIds) {
    const known = await product(productId);
    if (!known) return refused("PRODUCT_NOT_FOUND");
    const minimum = await minimumOf(ctx, buildingId, productId);
    if (!minimum) continue;
    const quantity = wantedOf({
      least: minimum.least,
      orderUpTo: minimum.orderUpTo,
      here: (here.sums.get(productId) ?? NOTHING).pieces,
      coming: coming.sums.get(productId) ?? 0,
      perPallet: known.perPallet,
    });
    if (!quantity) continue;
    const more = await stockProductRow(ctx, productId);
    const supplierName = more?.supplierName ?? "";
    const key = more?.supplierId ?? supplierName.toLowerCase();
    const group = bySupplier.get(key) ?? {
      supplierName,
      ...(more?.supplierId ? { supplierId: more.supplierId } : {}),
      lines: [],
    };
    group.lines.push({ productId, quantity, received: 0, refused: 0 });
    bySupplier.set(key, group);
  }
  const groups = [...bySupplier.values()].flatMap(({ lines, ...supplier }) =>
    Array.from({ length: Math.ceil(lines.length / MAX_LINES) }, (_, i) => ({
      ...supplier,
      lines: lines.slice(i * MAX_LINES, (i + 1) * MAX_LINES),
    })),
  );
  if (!groups.length) return refused("NOTHING_NEEDED");
  const expectedOn = addDays(dayOf(ctx), NEEDED_WITHIN);
  const numbers = await nextNumbers(
    ctx,
    warehouseId,
    "DELIVERY",
    groups.length,
  );
  const deliveryIds: string[] = [];
  for (const [i, group] of groups.entries())
    deliveryIds.push(
      await ctx.tenantDb.insert("stockDeliveries", {
        warehouseId,
        buildingId,
        number: numbers[i]!,
        status: "REQUESTED",
        ...group,
        expectedOn,
        ...created(ctx),
      }),
    );
  const lines = groups.flatMap((group) => group.lines);
  return {
    documentId: deliveryIds[0]!,
    answer: { deliveryIds },
    event: {
      buildingId,
      kind: "PLANNED",
      key: "flows.askedForAll",
      values: {
        requests: groups.length,
        products: lines.length,
        pieces: roundPieces(
          lines.reduce((sum, { quantity }) => sum + quantity, 0),
        ),
        unit: await unitOf(
          ctx,
          warehouseId,
          lines.map(({ productId }) => productId),
        ),
      },
    },
  };
}

/** The least stock to keep here, or null. A least of 0 means none is set. */
export async function minimumOf(
  ctx: TenantFunctionContext,
  buildingId: string,
  productId: string,
) {
  const row = await ctx.tenantDb
    .byIndex<Doc<"stockMinimums">>(
      "stockMinimums",
      "by_orgId_buildingId_productId",
      [
        { field: "buildingId", value: buildingId },
        { field: "productId", value: productId },
      ],
    )
    .unique();
  return row && row.least > 0 ? row : null;
}
