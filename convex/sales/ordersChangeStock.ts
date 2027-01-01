/**
 * What a change of a running order does to the boxes it has booked in stock. A
 * delivery that stays as it is keeps its shipment. Another day or place moves
 * the shipment with its pallets; fewer pieces give the last pallets back, and
 * more are booked beside it. What left or stands on a truck stays as it is.
 * Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { canAccessWarehouse } from "../customers";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { ok, type Result } from "../model/result";
import { amountOf, piecesOf } from "../model/sales/orders";
import {
  changeShipment,
  dropShipment,
  freeStock,
  planShipment,
  productForJob,
  shipmentProgress,
} from "../stock";
import { amountIn } from "./ordersProgress";
import { shortText } from "./ordersContent";
import { aboutGone, type Order, type OrderRefusal } from "./ordersShared";
import {
  goesTo,
  lessStock,
  ofStock,
  readShipments,
  type AgreedLine,
  type PlannedShipment,
} from "./ordersWork";
import { refuse } from "./shared";

type Shipment = Doc<"stockShipments">;
type Delivery = AgreedLine["deliveries"][number];
/** A shipment of an order as it is now. All amounts in thousandths. */
export interface OrderStock {
  readonly row: Doc<"salesOrderShipments">;
  readonly shipment: Shipment;
  readonly left: number;
  /** Booked and not on a truck, and what stands on one. */
  readonly here: number;
  readonly fixed: number;
  /** Pallets that are booked for it. */
  readonly pallets: number;
}
export async function stockNow(
  ctx: Pick<TenantFunctionContext, "tenantDb">,
  orderId: Id<"salesOrders">,
): Promise<OrderStock[]> {
  return Promise.all(
    (await readShipments(ctx, orderId)).map(async (row) => {
      const [shipment, now] = await Promise.all([
        ctx.tenantDb.getX<Shipment>("stockShipments", row.shipmentId),
        shipmentProgress(ctx, row.warehouseId, row.shipmentId, row.productId),
      ]);
      const here = amountIn(now?.here ?? 0);
      const onTruck = now?.loaded === true || shipment.status === "LOADING";
      return {
        row,
        shipment,
        left: amountIn(now?.left ?? 0),
        here: onTruck ? 0 : here,
        fixed: onTruck ? here : 0,
        pallets: now?.pallets ?? 0,
      };
    }),
  );
}

export const lessThan = (
  packed: number,
  field: string,
): { readonly ok: false; readonly error: OrderRefusal } => ({
  ok: false,
  error: { code: "LESS_THAN_PACKED", field, packed: piecesOf(packed) },
});

/** Somebody changed it on the storage map since the order booked it. */
export interface StockByHand {
  readonly line: number;
  readonly delivery: number;
  readonly shipment: Shipment;
  readonly told: { readonly pieces: number; readonly on: string };
}
export interface StockStep {
  readonly line: number;
  readonly delivery: number;
  readonly now: OrderStock;
  /** Pieces that still leave with it. 0: it is not sent any more. */
  readonly pieces: number;
  readonly on: string;
  readonly siteId?: Id<"customerSites"> | undefined;
}
export interface PlannedStock {
  readonly steps: readonly StockStep[];
  /** What is booked beside it. */
  readonly takes: readonly PlannedShipment[];
  /** Boxes that wait with the job of an item, by its number. */
  readonly keeps: ReadonlyMap<
    number,
    {
      readonly warehouseId: Id<"warehouses">;
      readonly palletIds: readonly Id<"finishedGoodsPallets">[];
      readonly pieces: number;
    }
  >;
  readonly byHand: readonly StockByHand[];
  /** What a delivery had from stock, and what it has then. */
  readonly told: (delivery: number) => number;
  readonly booked: (delivery: number) => number;
}

/**
 * Pallets that one change frees, moves or books. With more of them it would
 * read more than Convex allows in one go, in a warehouse with many places.
 */
const MAX_MOVED = 200;

const sum = (all: readonly number[]) => all.reduce((a, b) => a + b, 0);
const productOf = (line: AgreedLine | undefined) =>
  line?.make?.productId ?? line?.productId;
const stockOf = (delivery: Delivery | undefined) =>
  delivery?.fromStock ? amountOf(delivery.fromStock) : 0;

/** Works it out for all items together: they share what is free. */
export async function planStock(
  ctx: TenantFunctionContext,
  now: readonly OrderStock[],
  before: readonly AgreedLine[],
  after: readonly AgreedLine[],
  {
    makeMissing,
    today,
  }: { readonly makeMissing: boolean; readonly today: string },
): Promise<Result<PlannedStock, OrderRefusal>> {
  const steps: StockStep[] = [];
  const byHand: StockByHand[] = [];
  const told = new Map<number, number>();
  const booked = new Map<number, number>();
  const stocks = new Map<string, ReturnType<typeof freeStock>>();
  /** Those of which something comes free or is taken. */
  const products = new Set([
    ...now.map(({ row }) => row.productId),
    ...after
      .filter(({ deliveries }) => deliveries.some((one) => one.fromStock))
      .map(productOf),
  ]).size;
  const stockIn = (warehouseId: Id<"warehouses">) => {
    const known =
      stocks.get(warehouseId) ??
      freeStock(ctx, warehouseId, { products, today });
    stocks.set(warehouseId, known);
    return known;
  };
  /** What has to come from free stock besides. `on` missing: it is kept. */
  const more: {
    readonly line: AgreedLine;
    readonly delivery: Delivery;
    readonly amount: number;
    readonly field: string;
  }[] = [];

  const lines = new Set([...before, ...after].map(({ no }) => no));
  for (const no of lines) {
    const was = before.find((line) => line.no === no);
    const index = after.findIndex((line) => line.no === no);
    const is = after[index];
    const same = productOf(was) === productOf(is);
    const numbers = new Set([
      ...(was?.deliveries.map((one) => one.no) ?? []),
      ...(is?.deliveries.map((one) => one.no) ?? []),
    ]);
    for (const delivery of numbers) {
      const old = was?.deliveries.find((one) => one.no === delivery);
      const at = is?.deliveries.findIndex((one) => one.no === delivery) ?? -1;
      const next = is?.deliveries[at];
      const field =
        index < 0
          ? "lines"
          : at < 0
            ? `lines.${index}.deliveries`
            : `lines.${index}.deliveries.${at}.fromStock`;
      const name = index < 0 && was ? shortText(was.text) : undefined;
      const own = now.filter(({ row }) => row.delivery === delivery);
      const had = sum(own.map(({ row }) => amountIn(row.pieces)));
      told.set(delivery, had);
      // What waited with its job goes along with it, so only the rest is new.
      const kept = same && old && !old.on ? stockOf(old) : 0;
      const wanted =
        !next || !is
          ? 0
          : !next.on
            ? 0
            : same && old?.on && stockOf(old) === stockOf(next)
              ? had
              : Math.max(0, stockOf(next) - kept);
      const keeps = next && !next.on ? Math.max(0, stockOf(next) - kept) : 0;
      if (keeps > 0)
        more.push({ line: is!, delivery: next!, amount: keeps, field });
      booked.set(delivery, wanted);
      const moves =
        next !== undefined &&
        (next.on !== old?.on || next.siteId !== old?.siteId);
      if (same && wanted === had && !(moves && own.length > 0)) continue;

      const gone = sum(own.map(({ left }) => left));
      const onTruck = sum(own.map(({ fixed }) => fixed));
      if (onTruck > 0 && (moves || !same || wanted < gone + onTruck))
        return aboutGone(name, refuse("ON_A_TRUCK", field));
      if (wanted < gone) return aboutGone(name, lessThan(gone, field));
      let rest = wanted - gone - onTruck;
      const live = sum(own.map(({ here }) => here)) + gone + onTruck;
      for (const one of own) {
        const { row, shipment, here } = one;
        const { warehouseId, productId } = row;
        if (!(await canAccessWarehouse(ctx, warehouseId)))
          return aboutGone(name, refuse("WAREHOUSE_NOT_YOURS", field));
        // Only one that the change does something to, or counts otherwise
        // than the order booked it, has to be looked at.
        const step = (does: Pick<StockStep, "pieces" | "on" | "siteId">) => {
          steps.push({ line: no, delivery, now: one, ...does });
          if (
            live !== had ||
            (shipment.status !== "SENT" &&
              shipment.status !== "CANCELLED" &&
              shipment.leavesOn !== old?.on)
          )
            byHand.push({
              line: no,
              delivery,
              shipment,
              told: { pieces: row.pieces, on: old?.on ?? shipment.leavesOn },
            });
        };
        if (one.fixed > 0 || shipment.status !== "PLANNED") {
          // What left or stands on a truck stays, and is counted as it is.
          if (amountIn(row.pieces) !== one.left + one.fixed)
            step({ pieces: piecesOf(one.fixed), on: shipment.leavesOn });
          continue;
        }
        const gets = same ? Math.min(here, rest) : 0;
        rest -= gets;
        const pieces = piecesOf(gets);
        const plan = await planShipment(ctx, {
          warehouseId,
          shipmentId: shipment._id,
          productId,
          pieces,
        });
        if ("written" in plan)
          return aboutGone(name, ofStock(plan.error.code, field));
        stockIn(warehouseId).release(plan);
        const on = next?.on ?? shipment.leavesOn;
        if (gets > 0 && on < today && on !== shipment.leavesOn)
          return ofStock("DATE_IN_THE_PAST", field);
        const stays =
          gets === amountIn(row.pieces) - one.left &&
          gets === here &&
          on === shipment.leavesOn &&
          next?.siteId === old?.siteId;
        if (!stays) step({ pieces, on, siteId: next?.siteId });
      }
      if (rest > 0) {
        booked.set(delivery, wanted - rest);
        more.push({ line: is!, delivery: next!, amount: rest, field });
      }
    }
  }

  const takes: PlannedShipment[] = [];
  const keeps = new Map<
    number,
    {
      warehouseId: Id<"warehouses">;
      palletIds: Id<"finishedGoodsPallets">[];
      pieces: number;
    }
  >();
  // The first day takes first: what stands on top leaves first.
  for (const { line, delivery, amount, field } of more.sort((a, b) =>
    (a.delivery.on ?? "~") < (b.delivery.on ?? "~") ? -1 : 1,
  )) {
    const { on } = delivery;
    const productId = productOf(line);
    const found = productId && (await productForJob(ctx, productId));
    if (!found) return ofStock("PRODUCT_NOT_FOUND", field);
    const { warehouseId } = found.product;
    if (!(await canAccessWarehouse(ctx, warehouseId)))
      return refuse("WAREHOUSE_NOT_YOURS", field);
    if (on !== undefined && on < today)
      return ofStock("DATE_IN_THE_PAST", field);
    const wanted = piecesOf(amount);
    const taken = await stockIn(warehouseId).take(productId, wanted, {
      whole: on === undefined,
    });
    const less = lessStock(
      taken,
      wanted,
      field,
      makeMissing && line.make !== undefined,
    );
    if (!less.ok) return less;
    if (taken.pieces <= 0) continue;
    if (on === undefined) {
      const has = keeps.get(line.no);
      const palletIds = taken.buildings.flatMap(({ pallets }) =>
        pallets.map(({ palletId }) => palletId),
      );
      keeps.set(line.no, {
        warehouseId,
        palletIds: [...(has?.palletIds ?? []), ...palletIds],
        pieces: piecesOf(amountIn(has?.pieces ?? 0) + amountIn(taken.pieces)),
      });
      continue;
    }
    booked.set(
      delivery.no,
      (booked.get(delivery.no) ?? 0) + amountIn(taken.pieces),
    );
    takes.push({
      ...{ line: line.no, delivery: delivery.no, productId, warehouseId, on },
      siteId: delivery.siteId,
      taken,
    });
  }
  const moved =
    sum(steps.map(({ now: { pallets } }) => pallets)) +
    sum(
      takes
        .flatMap(({ taken }) => taken.buildings)
        .map(({ pallets }) => pallets.length),
    ) +
    sum([...keeps.values()].map(({ palletIds }) => palletIds.length));
  if (moved > MAX_MOVED) return refuse("TOO_MANY_PALLETS", "lines");
  return ok({
    steps,
    takes,
    keeps,
    byHand,
    told: (delivery) => told.get(delivery) ?? 0,
    booked: (delivery) => booked.get(delivery) ?? 0,
  });
}

/** Everything that comes free does so before anything is booked. */
export async function applyStock(
  ctx: TenantFunctionContext,
  order: Pick<Order, "customerId">,
  { steps }: Pick<PlannedStock, "steps">,
) {
  for (const { now, pieces, on, siteId } of steps) {
    const { row, shipment, left, fixed } = now;
    const { warehouseId, productId } = row;
    if (shipment.status === "PLANNED" && fixed === 0)
      if (pieces > 0)
        await changeShipment(ctx, {
          ...{ warehouseId, shipmentId: shipment._id, productId, pieces },
          leavesOn: on,
          to: await goesTo(ctx, order, siteId),
        });
      else await dropShipment(ctx, warehouseId, shipment._id);
    await toldPieces(ctx, row, piecesOf(amountIn(pieces) + left));
  }
}
/** What the order has of it now. Without anything it is not the order's. */
export const toldPieces = (
  ctx: Pick<TenantFunctionContext, "tenantDb">,
  { _id }: Pick<OrderStock["row"], "_id">,
  pieces: number,
) =>
  pieces > 0
    ? ctx.tenantDb.patch("salesOrderShipments", _id, { pieces })
    : ctx.tenantDb.delete("salesOrderShipments", _id);
