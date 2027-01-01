/**
 * How far a running order is, from its jobs and shipments as they are now.
 * Nothing about it is kept a second time, so what somebody changes on the Jobs
 * page or the storage map shows here by itself. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  DELIVERY_LIMITS,
  NOTHING,
  shareOut,
  stateOf,
  together,
  type DeliveryState,
  type Progress,
} from "../model/sales/deliveries";
import { amountOf, ORDER_LIMITS as LIMITS } from "../model/sales/orders";
import { shipmentProgress } from "../stock";
import { readGoods } from "./ordersContent";
import type { Order } from "./ordersShared";
import { readJobs, readShipments } from "./ordersWork";

type Tenant = Pick<TenantFunctionContext, "tenantDb">;
export type Job = Doc<"stockPackJobs">;
export type Send = Doc<"salesOrderSends">;
type Line = Doc<"salesOrderLines">;
type Delivery = Doc<"salesOrderDeliveries">;
type Shipment = NonNullable<Awaited<ReturnType<typeof shipmentProgress>>>;

/** Pieces of the stock as an amount in thousandths. */
export const amountIn = (pieces: number) =>
  Math.round(pieces * 10 ** LIMITS.quantityScale);

/** One delivery with a day, or some that was sent of the rest. */
export interface Part {
  readonly kind: "DELIVERY" | "SEND";
  readonly no: number;
  readonly amount: number;
  readonly on: string;
  readonly of: Delivery | Send;
  readonly state: DeliveryState;
  readonly progress: Progress;
  /** No job and no shipment has these: somebody changed or ended one. */
  readonly short: number;
  readonly jobs: readonly Job[];
  readonly shipments: readonly (Shipment & {
    readonly shipmentId: Id<"stockShipments">;
    readonly warehouseId: Id<"warehouses">;
  })[];
}
export interface LineProgress {
  readonly line: Line;
  readonly amount: number;
  /** The app knows how far it is: it is made or comes from stock. */
  readonly tracked: boolean;
  readonly parts: readonly Part[];
  /** What the customer has not asked for yet. */
  readonly waits: number;
  /** What the Planner was asked about. The same jobs keep it. */
  readonly asked: number;
  /** More has a day than is left: other boxes of it went along on a truck. */
  readonly over: number;
  /** Of what waits: here, and still to make by the jobs that keep it. */
  readonly here: number;
  readonly toMake: number;
  /** The jobs that keep it, as they are now; closed ones too. */
  readonly keeping: readonly Job[];
  readonly left: number;
  readonly arrived: number;
  /** Of what left: the customer sent it back. It still counts as sent. */
  readonly returned: number;
}

/** In pieces, as the stock says it. */
type Went = Pick<Progress, "arrived" | "returned">;
export const readSends = (
  { tenantDb }: Tenant,
  orderId: Id<"salesOrders">,
): Promise<readonly Send[]> =>
  tenantDb
    .byIndex<Send>("salesOrderSends", "by_orgId_orderId_no", [
      { field: "orderId", value: orderId },
    ])
    .all(DELIVERY_LIMITS.sends);

/** What a job still has to deliver, packed or not. */
export const restOf = (job: Job) =>
  job.status === "CLOSED"
    ? 0
    : Math.max(0, amountIn(job.ordered) - amountIn(job.left));
/** What is still to pack of it. */
export const toMakeOf = (job: Job) =>
  Math.max(0, restOf(job) - amountIn(job.here));
/**
 * An open job of what waits: it keeps boxes for the customer. Also when
 * somebody gave it a day on the Jobs page: the customer still said none.
 */
export const isKeeping = (job: Job) => job.status === "OPEN";

const sum = (all: readonly number[]) => all.reduce((a, b) => a + b, 0);

export async function readProgress(
  ctx: Tenant,
  order: Pick<Order, "_id" | "versionId">,
  /** What became of what left. Left out: it only left. */
  wentOf: (job: Job) => Promise<Went> = () =>
    Promise.resolve({ arrived: 0, returned: 0 }),
): Promise<LineProgress[]> {
  if (order.versionId === undefined) return [];
  const [{ lines, deliveries }, sends, jobRows, shipmentRows] =
    await Promise.all([
      readGoods(ctx, order.versionId),
      readSends(ctx, order._id),
      readJobs(ctx, order._id).then((rows) => rows.filter(({ over }) => !over)),
      readShipments(ctx, order._id),
    ]);
  const jobs = await Promise.all(
    jobRows.map(async (row) => ({
      row,
      job: await ctx.tenantDb.getX<Job>("stockPackJobs", row.jobId),
    })),
  );
  const shipments = await Promise.all(
    shipmentRows.map(async (row) => ({
      row,
      now: await shipmentProgress(
        ctx,
        row.warehouseId,
        row.shipmentId,
        row.productId,
      ),
    })),
  );
  // One after the other: they share how many pallets one read looks at.
  const went = new Map<string, Went>();
  for (const { job } of jobs) went.set(job._id, await wentOf(job));
  const ofJobs = (all: readonly Job[]): Progress =>
    together(
      all.map((job) => ({
        here: amountIn(job.here),
        left: amountIn(job.left),
        arrived: amountIn(went.get(job._id)!.arrived),
        returned: amountIn(went.get(job._id)!.returned),
      })),
    );
  /** What jobs answer for, also when more was packed than ordered. */
  const covered = (all: readonly Job[]) =>
    sum(
      all.map((job) =>
        job.closedBecause === "CANCELLED"
          ? 0
          : Math.max(
              amountIn(job.ordered),
              amountIn(job.here) + amountIn(job.left),
            ),
      ),
    );

  return lines.map((line): LineProgress => {
    const amount = amountOf(line.quantity);
    const own = jobs.filter(({ row }) => row.line === line.no);
    const stock = shipments.filter(({ row }) => row.line === line.no);
    const tracked = line.make !== undefined || stock.length + own.length > 0;

    const part = (
      kind: Part["kind"],
      of: Delivery | Send,
      on: string,
      state: DeliveryState | null,
      mine: readonly Job[],
      made: { readonly progress: Progress; readonly covered: number },
    ): Part => {
      const booked = stock.filter(({ row }) =>
        kind === "SEND" ? row.send === of.no : row.delivery === of.no,
      );
      const progress = together([
        made.progress,
        ...booked.map(({ now }) =>
          now
            ? {
                here: amountIn(now.here),
                left: amountIn(now.left),
                arrived: amountIn(now.arrived),
                returned: amountIn(now.returned),
              }
            : NOTHING,
        ),
      ]);
      const whole = amountOf(of.quantity);
      const fromStock = sum(
        booked.map(({ now }) =>
          now ? amountIn(now.here) + amountIn(now.left) : 0,
        ),
      );
      return {
        kind,
        no: of.no,
        amount: whole,
        on,
        of,
        progress,
        state: state ?? stateOf(whole, progress),
        short:
          tracked && state === null
            ? Math.max(0, whole - fromStock - made.covered)
            : 0,
        jobs: mine,
        shipments: booked.flatMap(({ row, now }) =>
          now
            ? [
                {
                  ...now,
                  shipmentId: row.shipmentId,
                  warehouseId: row.warehouseId,
                },
              ]
            : [],
        ),
      };
    };

    // Deliveries of one day share a job, the first one first.
    const dated = deliveries.filter(
      (one) => one.line === line.no && one.on !== undefined,
    );
    const parts = [...new Set(dated.map(({ on }) => on!))].flatMap((on) => {
      const same = dated.filter((one) => one.on === on);
      const mine = own
        .filter(({ row }) => row.send === undefined && row.deliveryOn === on)
        .map(({ job }) => job);
      const makes = same.map(({ no, quantity }) => {
        const booked = sum(
          stock
            .filter(({ row }) => row.delivery === no)
            .map(({ row }) => amountIn(row.pieces)),
        );
        return Math.max(0, amountOf(quantity) - booked);
      });
      const shares = shareOut(ofJobs(mine), makes);
      let has = covered(mine);
      return same.map((one, index) => {
        const gets = Math.min(has, makes[index]!);
        has -= gets;
        return part("DELIVERY", one, on, null, mine, {
          progress: shares[index]!,
          covered: gets,
        });
      });
    });
    const keeping = own
      .filter(({ row }) => row.send === undefined && !row.deliveryOn)
      .map(({ job }) => job);
    // The jobs keep an asked delivery too, until the Planner says yes. What
    // is packed goes with it first.
    const open = keeping.filter(isKeeping);
    let [here, toMake] = [
      sum(open.map((job) => amountIn(job.here))),
      sum(open.map(toMakeOf)),
    ];
    let asked = 0;
    for (const send of sends) {
      if (send.line !== line.no || send.state === "TAKEN_BACK") continue;
      const wanted = amountOf(send.quantity);
      if (send.state === "ASKED") {
        const packed = Math.min(wanted, here);
        here -= packed;
        toMake = Math.max(0, toMake - (wanted - packed));
        asked += wanted;
        parts.push(
          part("SEND", send, send.on, "ASKED", [], {
            progress: { ...NOTHING, here: packed },
            covered: 0,
          }),
        );
        continue;
      }
      const mine = own
        .filter(({ row }) => row.send === send.no)
        .map(({ job }) => job);
      parts.push(
        part("SEND", send, send.on, null, mine, {
          progress: shareOut(ofJobs(mine), [wanted])[0]!,
          covered: covered(mine),
        }),
      );
    }
    const gone = ofJobs(keeping);
    const free =
      (line.kind === "PRODUCT" ? amount : 0) -
      sum(parts.map((one) => one.amount)) -
      gone.left;
    return {
      line,
      amount,
      tracked,
      parts: parts.sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0)),
      waits: Math.max(0, free),
      asked,
      over: Math.max(0, -free),
      here,
      toMake,
      keeping,
      left: gone.left + sum(parts.map(({ progress }) => progress.left)),
      arrived:
        gone.arrived + sum(parts.map(({ progress }) => progress.arrived)),
      returned:
        gone.returned + sum(parts.map(({ progress }) => progress.returned)),
    };
  });
}
