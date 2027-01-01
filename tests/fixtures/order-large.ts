/**
 * The largest orders there are, written straight to the tables, and what one
 * function reads for them. Convex stops a call after 4,096 index ranges.
 */
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { backfillProductSummaries } from "../../convex/lib/finishedGoodsSummary";
import { createTenantDocumentAccess } from "../../convex/lib/tenantDb";
import { createMutationTenantStorage } from "../../convex/lib/tenantStorage";
import { DELIVERY_LIMITS } from "../../convex/model/sales/deliveries";
import { ORDER_LIMITS } from "../../convex/model/sales/orders";
import { run as deriveOccupancy } from "../../convex/storageLayouts/zoneOccupancyBackfill";
import { dashboardRows, jobScan } from "./dashboard-world";
import type { OrderStockWorld } from "./order-stock";
import { day, pieces } from "./order-world";
import { usualPallet } from "./pack-jobs";

type ProductId = Id<"finishedGoodsProducts">;
type OrderId = Id<"salesOrders">;

/** What one call read and wrote, as Convex counts it. */
export interface Cost {
  readonly ranges: number;
  readonly documents: number;
  readonly megabytes: number;
  readonly written: number;
}
interface Metrics {
  readonly databaseQueries: { readonly used: number };
  readonly documentsRead: { readonly used: number };
  readonly bytesRead: { readonly used: number };
  readonly documentsWritten: { readonly used: number };
}
type Registered = {
  readonly _handler: (ctx: unknown, args: unknown) => Promise<unknown>;
};

export function largeOrders(w: OrderStockWorld) {
  const { world, warehouseId } = w;
  const stamps = {
    createdAt: 1,
    createdByUserId: world.userA,
    updatedAt: 1,
    updatedByUserId: world.userA,
  };
  const own = { orgId: world.orgA, warehouseId, ...stamps };

  /** Runs a function with its rights in one transaction, and counts. */
  const cost = async <T>(
    fn: unknown,
    args: object,
    as = w.nok.as,
  ): Promise<{ readonly value: T; readonly cost: Cost }> =>
    as.run(async (ctx) => {
      const value = (await (fn as Registered)._handler(ctx, args)) as T;
      const used = (await (
        ctx as unknown as {
          meta: { getTransactionMetrics(): Promise<Metrics> };
        }
      ).meta.getTransactionMetrics()) as Metrics;
      return {
        value,
        cost: {
          ranges: used.databaseQueries.used,
          documents: used.documentsRead.used,
          megabytes: Math.round(used.bytesRead.used / 104_857.6) / 10,
          written: used.documentsWritten.used,
        },
      };
    });

  /** What the hourly jobs keep of the pallets and of each place is in step. */
  const derive = async () => {
    const requestId = "large-orders";
    await world.t.run(async (ctx) => {
      for (const { _id } of await ctx.db
        .query("finishedGoodsSummaryReadiness")
        .collect())
        await ctx.db.delete(_id);
    });
    for (let isDone = false; !isDone;)
      ({ isDone } = await world.t.run((ctx) =>
        backfillProductSummaries(
          createTenantDocumentAccess(
            { orgId: world.orgA, requestId },
            createMutationTenantStorage(ctx, requestId),
          ),
          warehouseId,
        ),
      ));
    let page: {
      continueCursor: string;
      isDone: boolean;
      runId: string;
    } | null = null;
    while (!page?.isDone) {
      const args: object = page
        ? { warehouseId, cursor: page.continueCursor, runId: page.runId }
        : { warehouseId, restart: true };
      page = (await world.t.run((ctx) =>
        (deriveOccupancy as unknown as Registered)._handler(ctx, args),
      )) as NonNullable<typeof page>;
    }
  };

  /** A building of places for one pallet, and who puts one on each. */
  const racks = (name: string) =>
    world.t.run(async (ctx) => dashboardRows(ctx, world).building(name));
  const stand = (
    floor: Awaited<ReturnType<typeof racks>>,
    name: string,
    pallets: readonly {
      readonly productId: ProductId;
      readonly quantity: number;
      readonly job?: Doc<"stockPackJobs">;
    }[],
  ) =>
    world.t.run(async (ctx) => {
      const rows = dashboardRows(ctx, world);
      const size = { widthMm: 1_100, depthMm: 1_000, heightMm: 1_000 };
      for (const [at, { productId, quantity, job }] of pallets.entries()) {
        const code = `${name}${String(at).padStart(3, "0")}`;
        const { zoneId, locationId } = await rows.zone(floor, code, {
          mode: "SIMPLE",
          load: { ...size, high: 1, columns: 1, rows: 1 },
        });
        const palletId = await ctx.db.insert("finishedGoodsPallets", {
          ...own,
          productId,
          code: `BIG-${code}`,
          quantity,
          widthMm: size.widthMm,
          lengthMm: size.depthMm,
          heightMm: size.heightMm,
          arrivedAt: 1 + at,
          storedAt: 1 + at,
          status: "STORED",
          ...(job ? { ofJob: true, packedAt: 1 } : {}),
        });
        const placementId = await ctx.db.insert("finishedGoodsPlacements", {
          ...own,
          ...size,
          palletId,
          buildingId: floor.buildingId,
          floorId: floor.floorId,
          zoneId,
          locationId,
          positionCode: code,
          qrValue: `ISAS:FG-POSITION:1:${code}`,
          mode: "GEOMETRIC",
          slot: { c: 0, l: 0 },
          xMm: 0,
          yMm: 0,
          zMm: 0,
          rotation: 0,
          status: "STORED",
        });
        await ctx.db.patch(palletId, { placementId });
        if (!job) continue;
        const now = (await ctx.db.get(job._id))!;
        await ctx.db.insert("stockPalletLines", {
          orgId: world.orgA,
          warehouseId,
          palletId,
          jobId: job._id,
          no: now.lastNo + 1,
          pieces: quantity,
          left: 0,
          packedAt: 1,
          here: true,
        });
        await ctx.db.patch(job._id, {
          lastNo: now.lastNo + 1,
          here: now.here + quantity,
          palletsHere: now.palletsHere + 1,
          firstPackedAt: 1,
        });
      }
    });

  /** Products of which one pallet stands on each of so many places. */
  const stored = async (products: number, places: number, each: number) => {
    const ids: ProductId[] = [];
    for (let index = 0; index < products; index += 1) {
      const id = await w.product(`BIG-${index}`, `Item ${index}`);
      await usualPallet(world, id);
      ids.push(id);
    }
    await stand(
      await racks("RACKS"),
      "R",
      Array.from({ length: places }, (_, at) => ({
        productId: ids[at % products]!,
        quantity: each,
      })),
    );
    await derive();
    return ids;
  };

  /** One more product, on places of its own. */
  const more = async (places: number, each: number) => {
    const id = await w.product("WIDE", "Wide item");
    await usualPallet(world, id);
    await stand(
      await racks("WIDE"),
      "W",
      Array.from({ length: places }, () => ({ productId: id, quantity: each })),
    );
    await derive();
    return [id];
  };

  /** So many pallets of 10 that are packed for the jobs of an order. */
  const packed = async (orderId: OrderId, count: number) => {
    const jobs = (await w.jobs()).filter((job) => job.orderId === orderId);
    await stand(
      await racks("PACKED"),
      "P",
      Array.from({ length: count }, (_, at) => {
        const job = jobs[at % jobs.length]!;
        return { productId: job.productId!, quantity: 10, job };
      }),
    );
    await derive();
  };

  /** Paper sheets from before their number was kept as one reads it. */
  const oldSheets = (count: number) =>
    world.t.run(async (ctx) => {
      for (let no = 0; no < count; no += 1)
        await ctx.db.insert("finishedGoodsJobScans", {
          orgId: world.orgA,
          version: 1,
          ...jobScan(world, `OLD-${no}`, 1 + no),
        });
    });

  /**
   * The most items and deliveries an order may have. Each delivery is of 200,
   * and `pallets` of 10 pieces come from stock over all of them.
   */
  const { lines, deliveries } = ORDER_LIMITS;
  const items = (products: readonly ProductId[], pallets: number, from = 5) =>
    products.map((productId, index) => {
      const count = deliveries / lines;
      return w.line(
        productId,
        count * 200 + 50,
        Array.from({ length: count }, (_, at) => {
          const no = index + at * products.length;
          const gets = Math.ceil((pallets - no) / deliveries);
          return {
            quantity: pieces(200),
            wantedOn: day(from + at),
            ...(gets > 0 ? { fromStock: pieces(gets * 10) } : {}),
          };
        }),
      );
    });

  /** Deliveries that came later, by default all there may be, each with a job. */
  const sendAll = async (
    orderId: OrderId,
    count: number = DELIVERY_LIMITS.sends,
  ) => {
    const model = (await w.jobs()).find((job) => job.orderId === orderId)!;
    await world.t.run(async (ctx) => {
      const order = (await ctx.db.get(orderId))!;
      const { _id: _job, _creationTime: _at, ...job } = model;
      for (let no = 1; no <= count; no += 1) {
        const number = `LATER-${no}`;
        const jobId = await ctx.db.insert("stockPackJobs", {
          ...job,
          number,
          numberKey: number,
          ordered: 1,
          here: 0,
          lastNo: 0,
          palletsHere: 0,
          deliveryOn: day(20),
        });
        const line = 1 + (no % lines);
        const row = { orgId: world.orgA, orderId, line, at: 1 };
        await ctx.db.insert("salesOrderJobs", {
          ...row,
          send: no,
          jobId,
          warehouseId,
        });
        await ctx.db.insert("salesOrderSends", {
          ...row,
          no,
          quantity: pieces(1),
          wantedOn: day(20),
          on: day(20),
          state: "GOES",
          byUserId: world.userA,
        });
      }
      await ctx.db.patch(order._id, { lastSend: count });
    });
  };
  return { cost, more, stored, packed, oldSheets, items, sendAll };
}
