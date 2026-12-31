/**
 * What the pages about arrivals read: the trucks of which nobody said yet what
 * arrived, and one truck with its customers. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { businessDayStart } from "../model/finishedGoods/dailyHistory";
import { addDays, type IsoDate } from "../model/hr/calendar";
import {
  arrivedOf,
  backOf,
  missingOf,
  OFFERED_DAYS,
} from "../model/stock/arrivals";
import { holding } from "../model/stock/palletParts";
import { roundPieces } from "../model/stock/shipping";
import type { Left } from "./comingBack";
import { customerIdOf, floorReader, type FloorReader } from "./customerFloor";
import { signedCustomerReader } from "./jobsReading";
import { jobLinesOf } from "./palletJobs";
import { peopleReader } from "./people";
import { labelReader } from "./productsShared";
import { rowOf } from "./shared";

type Dispatch = Doc<"stockDispatches">;
type Shipment = Doc<"stockShipments">;
type Warehouse = Id<"warehouses">;

/**
 * Sendings that wait: the newest of them, as those that nobody is asked about
 * any more are older. There can be more, and that is said.
 */
const MAX_WAITING = 99;
/** More customers than one truck has. */
const MAX_SENDINGS = 99;

const sumOf = (pallets: readonly Left[], of: (pallet: Left) => number) =>
  roundPieces(pallets.reduce((sum, pallet) => sum + of(pallet), 0));

/**
 * What was said of a sending, or whether somebody is asked. `can`: people may
 * say it now, also of one that left before the rule was switched on.
 */
export async function arrivalView(
  ctx: TenantFunctionContext,
  floor: FloorReader,
  { to, arrival, pallets }: Dispatch,
) {
  if (!arrival) {
    const asked = await floor.arrival(to);
    return { said: null, can: asked !== "off", must: asked === "must" };
  }
  return {
    said: {
      at: arrival.at,
      by: await peopleReader(ctx)(arrival.byUserId),
      pieces: sumOf(pallets, arrivedOf),
      pallets: pallets.filter((one) => arrivedOf(one) > 0).length,
      missing: sumOf(pallets, missingOf),
      back: pallets.filter((one) => backOf(one) > 0).length,
    },
    can: false,
    must: false,
  };
}

/**
 * The trucks of which nobody said yet what arrived, the oldest first: all of
 * those where it is a must, and those of the last days where it only can be.
 * `more` can be true without any: then nobody may say that nothing waits.
 */
export async function waitingTrucks(
  ctx: TenantFunctionContext,
  { warehouseId }: { readonly warehouseId: Warehouse },
  today: IsoDate,
) {
  const db = ctx.tenantDb;
  const since = businessDayStart(
    ctx.tenant.organization.settings.timezone,
    addDays(today, 1 - OFFERED_DAYS),
  );
  const waiting = async (awaits: "must" | "skip") => {
    const rows = await db
      .byIndex<Dispatch>(
        "stockDispatches",
        "by_orgId_warehouseId_awaits_sentAt",
        [
          { field: "warehouseId", value: warehouseId },
          { field: "awaits", value: awaits },
        ],
        awaits === "skip"
          ? { field: "sentAt", lower: { value: since, inclusive: true } }
          : undefined,
      )
      .take(MAX_WAITING + 1, "desc");
    return {
      rows: rows.slice(0, MAX_WAITING).reverse(),
      truncated: rows.length > MAX_WAITING,
    };
  };
  const found = await Promise.all([waiting("must"), waiting("skip")]);
  const floor = floorReader(ctx, warehouseId);
  const customer = signedCustomerReader(ctx);
  const trucks = new Map<
    Id<"stockShipments">,
    (Dispatch & { must: boolean })[]
  >();
  for (const row of found.flatMap(({ rows }) => rows)) {
    if (row.undoneAt !== undefined) continue;
    // The rule can be another one since, and then nobody is asked.
    const asked = await floor.arrival(row.to);
    if (asked === "off") continue;
    const must = asked === "must" && row.awaits === "must";
    if (!must && row.sentAt < since) continue;
    trucks.set(row.shipmentId, [
      ...(trucks.get(row.shipmentId) ?? []),
      { ...row, must },
    ]);
  }
  const items = await Promise.all(
    [...trucks].map(async ([id, rows]) => {
      const load = await db.get<Shipment>("stockShipments", id);
      const ids = new Set(rows.map(({ to }) => customerIdOf(to)));
      return {
        id,
        number: load?.number ?? rows[0]!.number,
        leftAt: rows[0]!.sentAt,
        /** Only customers of whom nobody said it yet. */
        waiting: rows.length,
        must: rows.some(({ must }) => must),
        pallets: rows.reduce((sum, { pallets }) => sum + pallets.length, 0),
        customers: await Promise.all(
          [...ids].flatMap((one) => (one ? [customer(one)] : [])),
        ),
      };
    }),
  );
  return {
    items: items.sort((a, b) => a.leftAt - b.leftAt),
    more: found.some(({ truncated }) => truncated),
  };
}

/** One truck: what each of its customers should have got, and did. */
export async function truckArrival(
  ctx: TenantFunctionContext,
  args: { readonly warehouseId: Warehouse; readonly shipmentId: string },
) {
  const load = await rowOf<Shipment>(
    ctx,
    "stockShipments",
    args.warehouseId,
    args.shipmentId,
  );
  if (!load) return null;
  const sendings = (
    await ctx.tenantDb
      .byIndex<Dispatch>("stockDispatches", "by_orgId_shipmentId", [
        { field: "shipmentId", value: load._id },
      ])
      .take(MAX_SENDINGS, "desc")
  )
    .filter(
      ({ undoneAt, to }) => undoneAt === undefined && to?.kind !== "BUILDING",
    )
    .reverse();
  const floor = floorReader(ctx, args.warehouseId);
  const customer = signedCustomerReader(ctx);
  const palletOf = palletReader(ctx, args.warehouseId);
  return {
    id: load._id,
    number: load.number,
    leftAt: sendings.at(-1)?.sentAt ?? null,
    sendings: await Promise.all(
      sendings.map(async (row) => {
        const id = customerIdOf(row.to);
        return {
          id: row._id,
          customer: id ? await customer(id) : null,
          /** A name that somebody typed, when it is no customer we know. */
          name: row.to?.name ?? null,
          pieces: sumOf(row.pallets, ({ pieces }) => pieces),
          ...(await arrivalView(ctx, floor, row)),
          pallets: await Promise.all(row.pallets.map(palletOf)),
        };
      }),
    ),
  };
}

function palletReader(ctx: TenantFunctionContext, warehouseId: Warehouse) {
  const label = labelReader(ctx, warehouseId);
  return async (left: Left) => {
    const { palletId, code, pieces, returned } = left;
    const jobs = holding(left.jobs ?? []);
    const lines = jobs.length > 1 ? await jobLinesOf(ctx, palletId) : [];
    return {
      id: palletId,
      code,
      pieces,
      product: await label(left.productId),
      arrived: arrivedOf(left),
      missing: missingOf(left),
      back: backOf(left),
      /** Of what arrived: the customer brought them back since. */
      returned: roundPieces(returned - backOf(left)),
      /** The jobs that share it, to say of which job pieces are missing. */
      shares:
        jobs.length > 1
          ? await Promise.all(
              jobs.map(async (part) => {
                const job = await ctx.tenantDb.getX<Doc<"stockPackJobs">>(
                  "stockPackJobs",
                  part.jobId,
                );
                return {
                  id: part.jobId,
                  number: job.number,
                  deliveryOn: job.deliveryOn ?? null,
                  no: lines.find(({ jobId }) => jobId === part.jobId)?.no ?? 0,
                  pieces: part.pieces,
                };
              }),
            )
          : [],
    };
  };
}
