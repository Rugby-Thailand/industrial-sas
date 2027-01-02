/**
 * What the pages about the road read: the sendings to customers that are late,
 * on their way, or delivered without a word about what arrived, and one of
 * them. No list here knows the time. The page that shows it does, so nothing
 * is read again only because a minute passed. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantIndexRange } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { businessDayStart } from "../model/finishedGoods/dailyHistory";
import { addDays, type IsoDate } from "../model/hr/calendar";
import { carrierPage } from "../model/stock/carriers";
import { FOLLOWED_DAYS, OFFERED_DAYS } from "../model/stock/road";
import { roundPieces } from "../model/stock/shipping";
import { arrivalView, palletReader } from "./arrivalsReading";
import { sentTo } from "./arrivalsWriting";
import { customerIdOf, floorReader, type FloorReader } from "./customerFloor";
import { trucksOf } from "./dayChecksRules";
import { mayAlso } from "./handlingPallets";
import { signedCustomerReader } from "./jobsReading";
import { peopleReader } from "./people";
import { questionView } from "./question";
import { rowOf } from "./shared";

type Dispatch = Doc<"stockDispatches">;
type Shipment = Doc<"stockShipments">;
type Warehouse = Id<"warehouses">;

/** Of each kind. There can be more, and that is said. */
const MAX_OF_A_KIND = 50;
/** More late ones than this is "99 and more". */
const MAX_LATE = 99;
/** More customers than one truck has. */
const MAX_SENDINGS = 99;

const INDEX = "by_orgId_warehouseId_awaits_deliveredAt_expectedAt";
const AWAITS = ["must", "skip"] as const;
type Awaits = (typeof AWAITS)[number];

const without = (field: string) => ({
  field,
  value: undefined,
  missing: true as const,
});

/**
 * Sendings whose customer nobody asked yet, in one order of the index. By the
 * time they should be there the oldest come first, so that none that is late
 * is left out for one of next week. Of the others, the newest. Where it only
 * can be asked, those from before `since` are not offered any more.
 */
async function unasked(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  awaits: Awaits,
  {
    where,
    by,
    since,
    until,
    most,
  }: {
    readonly where: readonly ReturnType<typeof without>[];
    readonly by: "deliveredAt" | "expectedAt" | "_creationTime";
    readonly since: number;
    readonly until?: number;
    readonly most: number;
  },
) {
  const range: TenantIndexRange = {
    field: by,
    // A must waits for as long as it takes. 0: one without the time has none.
    lower: { value: awaits === "must" ? 0 : since, inclusive: true },
    ...(until === undefined
      ? {}
      : { upper: { value: until, inclusive: false } }),
  };
  const rows = await ctx.tenantDb
    .byIndex<Dispatch>(
      "stockDispatches",
      INDEX,
      [
        { field: "warehouseId", value: warehouseId },
        { field: "awaits", value: awaits },
        ...where,
      ],
      range,
    )
    .take(most + 1, by === "expectedAt" ? "asc" : "desc");
  return { rows: rows.slice(0, most), next: rows[most] };
}

/** When the first one that was not read should be there. Null: all were. */
function firstUnread(
  found: readonly { readonly next?: Dispatch | undefined }[],
) {
  const times = found.flatMap(({ next }) =>
    next?.deliveredAt === undefined ? (next?.expectedAt ?? []) : [],
  );
  return times.length ? Math.min(...times) : null;
}

/** The rule can be another one since it left, and then nobody is asked. */
async function stillAsked(floor: FloorReader, rows: readonly Dispatch[]) {
  const asked = await Promise.all(rows.map(({ to }) => floor.arrival(to)));
  return rows.filter((_, i) => asked[i] !== "off");
}

const daysAgo = (ctx: TenantFunctionContext, today: IsoDate, days: number) =>
  businessDayStart(
    ctx.tenant.organization.settings.timezone,
    addDays(today, 1 - days),
  );

/**
 * One row for each customer of a truck who did not say yet what arrived: all
 * of those where it is a must, and those of the last days where it only can
 * be. `more` can be true without any: then nobody may say that nothing waits.
 */
export async function onTheRoad(
  ctx: TenantFunctionContext,
  { warehouseId }: { readonly warehouseId: Warehouse },
  today: IsoDate,
) {
  const followed = daysAgo(ctx, today, FOLLOWED_DAYS);
  const offered = daysAgo(ctx, today, OFFERED_DAYS);
  const out = without("deliveredAt");
  const most = MAX_OF_A_KIND;
  const found = await Promise.all(
    AWAITS.flatMap((awaits) => [
      unasked(ctx, warehouseId, awaits, {
        ...{ where: [out], by: "expectedAt", since: followed, most },
      }),
      unasked(ctx, warehouseId, awaits, {
        where: [out, without("expectedAt")],
        ...{ by: "_creationTime", since: offered, most },
      }),
      unasked(ctx, warehouseId, awaits, {
        ...{ where: [], by: "deliveredAt", since: followed, most },
      }),
    ]),
  );
  const rows = await stillAsked(
    floorReader(ctx, warehouseId),
    found.flatMap(({ rows }) => rows),
  );
  return {
    items: await Promise.all(rows.map(rowReader(ctx))),
    more: found.some(({ next }) => next),
    /** There are more late ones than these once this has passed. */
    moreAt: firstUnread(found),
  };
}

/**
 * When those that should be there by the end of today should have been, and
 * nobody said that they are. The page counts the ones that passed.
 */
export async function dueToday(
  ctx: TenantFunctionContext,
  { warehouseId }: { readonly warehouseId: Warehouse },
  today: IsoDate,
) {
  const found = await Promise.all(
    AWAITS.map((awaits) =>
      unasked(ctx, warehouseId, awaits, {
        where: [without("deliveredAt")],
        by: "expectedAt",
        since: daysAgo(ctx, today, FOLLOWED_DAYS),
        until: daysAgo(ctx, today, 0),
        most: MAX_LATE,
      }),
    ),
  );
  const rows = await stillAsked(
    floorReader(ctx, warehouseId),
    found.flatMap(({ rows }) => rows),
  );
  return {
    times: rows.flatMap(({ expectedAt }) => expectedAt ?? []),
    /** The first time that is not in `times`. There are more late ones then. */
    moreAt: firstUnread(found),
  };
}

/** A sending as a list shows it, with no more than is in the row itself. */
function rowReader(ctx: TenantFunctionContext) {
  const customer = signedCustomerReader(ctx);
  return async (row: Dispatch) => {
    const id = customerIdOf(row.to);
    return {
      id: row._id,
      number: row.number,
      leftAt: row.sentAt,
      customer: id ? await customer(id) : null,
      /** A name that somebody typed, when it is no customer we know. */
      name: row.to?.name ?? null,
      pallets: row.pallets.length,
      carrier: row.carrier?.name ?? null,
      expectedAt: row.expectedAt ?? null,
      deliveredAt: row.deliveredAt ?? null,
    };
  };
}

/** The customers of one truck, also those who said what arrived. */
export async function truckOnTheRoad(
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
  const rows = (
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
  const read = rowReader(ctx);
  return {
    number: load.number,
    leftAt: rows.at(-1)?.sentAt ?? null,
    sendings: await Promise.all(
      rows.map(async (row) => ({
        ...(await read(row)),
        said: (await arrivalView(ctx, floor, row)).said,
      })),
    ),
  };
}

/** One sending: who drives it, whether it is there, and what arrived of it. */
export async function sendingOnTheRoad(
  ctx: TenantFunctionContext,
  args: { readonly warehouseId: Warehouse; readonly dispatchId: string },
) {
  const row = await sentTo(ctx, args);
  if (!row) return null;
  const { carriers } = await trucksOf(ctx, args.warehouseId);
  const { carrier, trackingNumber, deliveredAt, deliveredByUserId } = row;
  const page = carriers.find(({ id }) => id === carrier?.id)?.page;
  return {
    ...(await rowReader(ctx)(row)),
    pieces: roundPieces(
      row.pallets.reduce((sum, { pieces }) => sum + pieces, 0),
    ),
    ...(await arrivalView(ctx, floorReader(ctx, args.warehouseId), row)),
    carrier: carrier ?? null,
    trackingNumber: trackingNumber ?? null,
    /** The company's own page about it. The app itself never opens it. */
    page: carrierPage(page, trackingNumber),
    /** It has a page, which needs the number first. */
    needsNumber: page !== undefined && !carrierPage(page, trackingNumber),
    deliveredBy:
      deliveredAt !== undefined && deliveredByUserId
        ? await peopleReader(ctx)(deliveredByUserId)
        : null,
    /** Whether they are asked in LINE. Only who handles goods hears of it. */
    asked: (await mayAlso(ctx, CODE.stock.handleGoods))
      ? await questionView(ctx, row)
      : null,
    /** Who else could drive it, and how long each usually takes. */
    carriers: carriers.map(({ id, name, hours = null }) => ({
      id,
      name,
      hours,
    })),
    pallets: await Promise.all(
      row.pallets.map(palletReader(ctx, args.warehouseId)),
    ),
  };
}
