/** Who may take a change back, and what its own records do not show. */
import type { Doc } from "../_generated/dataModel";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import type { HistoryKind } from "./command";
import { isStaging } from "../model/stock/fit";
import { fieldsBefore, fieldsChanged, placesPallet } from "../model/stock/undo";
import { CANCELLED_BLOCK } from "../model/stock/reasons";
import { asksForLess, shortOf } from "../model/stock/shipping";
import { isTruck } from "../model/stock/truckPlan";
import { mayEndJobs } from "./followJobs";
import { buildingWith } from "./handlingPallets";
import { palletsOfLot } from "./lotsReading";
import { builtOnJob, madeTogether } from "./oldSheets";
import {
  isRecount,
  jobLinesOf,
  MACHINED,
  MACHINED_COUNTED,
  RECOUNTED,
  RECOUNTED_SHARED,
  wasPacked,
} from "./palletJobs";
import { activeMove, openPlaces } from "./places";
import { plannedSince } from "./plansFollowing";
import { lastSending } from "./sendings";
import { MAX_PALLETS } from "./shared";
import {
  activeBookings,
  bookedNow,
  bookingOf,
  bookingsOf,
  countsAs,
  mostFor,
} from "./shipmentsBooking";
import {
  laterChange,
  recordsOf,
  undoProblem,
  type StoredRecord,
  type UndoProblem,
} from "./undoing";

type History = Doc<"stockHistory">;
type Pallet = Doc<"finishedGoodsPallets">;
type Shipment = Doc<"stockShipments">;
type Booking = Doc<"stockShipmentPallets">;
type Placement = Doc<"finishedGoodsPlacements">;
type Move = Doc<"finishedGoodsMoves">;

const {
  movePallets,
  handleGoods,
  countStock,
  planWork,
  approveStock,
  changePlaces,
  seeCosts,
} = CODE.stock;
/** More trucks than one pallet was ever on. */
const MAX_TRUCKS = 100;

/** Any of these lets somebody report a problem. */
export const WORK_RIGHTS = [
  movePallets,
  handleGoods,
  countStock,
  planWork,
  approveStock,
  changePlaces,
] as const;

/** Taking a change back needs the right that making it needed. */
const RIGHT_BY_KIND: Readonly<Record<HistoryKind, string>> = {
  RECEIVED: handleGoods,
  SHIPPED: handleGoods,
  SENT_TO_BUILDING: handleGoods,
  CAME_FROM_BUILDING: handleGoods,
  CUSTOMER_RETURN: handleGoods,
  ARRIVED: handleGoods,
  PUT_AWAY: movePallets,
  MOVED: movePallets,
  FOUND: movePallets,
  PLANNED: planWork,
  SUPPLIER_RETURN: approveStock,
  USED: approveStock,
  WRITTEN_OFF: approveStock,
  COUNTED: approveStock,
  HOLD: approveStock,
  CORRECTED: approveStock,
  SETTINGS: changePlaces,
};
/** Messages whose change needed another right than its kind says. */
const RIGHT_BY_KEY: Readonly<Record<string, readonly string[]>> = {
  "flows.broughtOut": [movePallets],
  "flows.kept": [approveStock],
  "flows.lost": [approveStock],
  "flows.lostWithNote": [approveStock],
  "pallets.reported": WORK_RIGHTS,
  "pallets.settled": [approveStock],
  "pallets.measured": [movePallets],
  "pallets.split": [movePallets],
  "pallets.merged": [movePallets],
  [RECOUNTED]: [handleGoods],
  [RECOUNTED_SHARED]: [handleGoods],
  [MACHINED]: [handleGoods],
  [MACHINED_COUNTED]: [handleGoods],
};

/** The rights that let somebody take this back; one of them is enough. */
export function rightsToUndo({
  kind,
  text: { key },
}: Pick<History, "kind" | "text">): readonly string[] {
  const own = RIGHT_BY_KEY[key];
  if (own) return own;
  if (kind === "PLANNED" && key.startsWith("pallets.")) return [movePallets];
  if (kind === "PLANNED" && key.startsWith("counts.")) return [countStock];
  // Opening stock comes in with the import, which needs approval.
  if (kind === "RECEIVED" && key.startsWith("counts.")) return [approveStock];
  return [RIGHT_BY_KIND[kind]];
}

export const holdsOneOf = async (
  ctx: TenantFunctionContext,
  codes: readonly string[],
) => (await grantedPermissionsAmong(ctx, codes)).length > 0;

/**
 * Would another cost come back? A new lot takes the usual cost by itself, so
 * whoever received it can take it back.
 */
async function changesCost(
  ctx: TenantFunctionContext,
  records: readonly StoredRecord[],
) {
  for (const record of records) {
    if (record.table !== "stockProducts" && record.table !== "stockLots")
      continue;
    if (record.was === "CHANGED") {
      if (fieldsChanged(record).includes("unitCost")) return true;
    } else if (
      record.table === "stockProducts" &&
      (await ctx.tenantDb.get<Doc<"stockProducts">>(record.table, record.id))
        ?.unitCost !== undefined
    )
      return true;
  }
  return false;
}

type WhyNot = UndoProblem | { readonly code: "NOT_ALLOWED" } | null;

/** Why this change cannot be taken back now, or null when it can. */
export async function whyNotUndo(
  ctx: TenantFunctionContext,
  entry: History,
): Promise<WhyNot> {
  const together = await madeTogether(ctx, entry);
  for (const one of together) {
    const problem = await whyNotOne(ctx, one);
    if (problem) return problem;
  }
  if (!entry.fromSheets) return null;
  // It also brings the paper sheets back.
  if (!(await holdsOneOf(ctx, [CODE.scanRecords.update])))
    return { code: "NOT_ALLOWED" };
  const subject = await builtOnJob(ctx, entry.fromSheets, together);
  return subject === null ? null : changedSince(ctx, entry, subject);
}

async function changedSince(
  ctx: TenantFunctionContext,
  entry: History,
  subject: string,
): Promise<UndoProblem> {
  const later = await laterChange(ctx, entry, [subject]);
  return { code: "CHANGED_SINCE", ...(later ? { later } : {}) };
}

async function whyNotOne(
  ctx: TenantFunctionContext,
  entry: History,
): Promise<WhyNot> {
  if (
    !(await holdsOneOf(ctx, rightsToUndo(entry))) ||
    (entry.endedJob && !(await mayEndJobs(ctx)))
  )
    return { code: "NOT_ALLOWED" };
  if (entry.byOrder) return { code: "BY_ORDER" };
  const problem = await undoProblem(ctx, entry);
  if (problem) return problem;
  const records = (await recordsOf(ctx, entry)) ?? [];
  if (await orderWantsLess(ctx, records)) return { code: "BY_ORDER" };
  if (await endsBlock(ctx, records)) return { code: "RELEASE_WITH_REASON" };
  if ((await changesCost(ctx, records)) && !(await holdsOneOf(ctx, [seeCosts])))
    return { code: "NOT_ALLOWED" };
  const packed = await packedSince(ctx, entry, records);
  if (packed) return packed;
  const back = await cameBackSince(ctx, entry, records);
  if (back) return back;
  const subject =
    (await movedOn(ctx, entry, records)) ??
    (await bookedOn(ctx, entry, records)) ??
    (await plannedSince(ctx, entry.warehouseId, records)) ??
    (await takesMore(ctx, records)) ??
    (await datedOn(ctx, records));
  return subject === null ? null : changedSince(ctx, entry, subject);
}

/**
 * A planned shipment of a customer's order comes back with more than the order
 * has in it since: it was changed or cancelled here, and then the order was
 * changed and booked or made other boxes instead. These would go to nobody.
 */
async function orderWantsLess(
  ctx: TenantFunctionContext,
  records: readonly StoredRecord[],
) {
  const { load } = loadsAfter(ctx, records);
  for (const { table, id, was } of records) {
    if (table !== "stockShipments" || was !== "CHANGED") continue;
    const shipment = await load(id);
    if (!shipment?.orderId || shipment.status !== "PLANNED") continue;
    const own = await ctx.tenantDb
      .byIndex<Doc<"salesOrderShipments">>(
        "salesOrderShipments",
        "by_orgId_shipmentId",
        [{ field: "shipmentId", value: id }],
      )
      .unique();
    const asked = shipment.lines.find(
      ({ productId }) => productId === own?.productId,
    );
    if (!own || (asked && asked.quantity > own.pieces)) return true;
  }
  return false;
}

/** Whoever ends a cancelled block says why, which undoing does not ask for. */
async function endsBlock(
  ctx: TenantFunctionContext,
  records: readonly StoredRecord[],
) {
  for (const record of records) {
    if (
      record.table !== "finishedGoodsPallets" ||
      !fieldsChanged(record).includes("holdReason") ||
      fieldsBefore(record).holdReason === CANCELLED_BLOCK
    )
      continue;
    const pallet = await ctx.tenantDb.get<Pallet>(record.table, record.id);
    if (pallet?.holdReason === CANCELLED_BLOCK) return true;
  }
  return false;
}

/**
 * What was packed or counted at the bay went on from there. On a spot its
 * pieces are only corrected by who may approve that. And a pallet that partly
 * left on a truck did exist, even with as many pieces on it again, and also
 * when nothing of it is at the customer now.
 */
async function packedSince(
  ctx: TenantFunctionContext,
  { text: { key } }: History,
  records: readonly StoredRecord[],
) {
  for (const { table, id, was } of records) {
    if (table !== "finishedGoodsPallets") continue;
    const pallet = await ctx.tenantDb.get<Pallet>(table, id);
    if (!pallet || !wasPacked(pallet)) continue;
    if (was === "CREATED" && (await wasOut(ctx, pallet)))
      return { code: "PARTLY_LEFT" } as const;
    if (
      isRecount(key) &&
      pallet.status === "STORED" &&
      !(await holdsOneOf(ctx, [approveStock]))
    )
      return { code: "NOT_ALLOWED" } as const;
  }
  return null;
}

/** Did any of it leave, whatever became of that? */
const wasOut = async (ctx: TenantFunctionContext, pallet: Pallet) =>
  pallet.cameBackAt !== undefined ||
  (await jobLinesOf(ctx, pallet._id)).some(({ left }) => left) ||
  (await lastSending(ctx, pallet._id, MAX_TRUCKS)) !== null;

/** What says how many pieces a pallet has, and of which jobs. */
const PIECES: ReadonlySet<string> = new Set([
  "quantity",
  "jobs",
  "noJob",
  "retiredAt",
]);

/**
 * A pallet that comes back weeks later is of no job any more. Pieces of an
 * older change that go on or off it now would be of none either, although a
 * job counts them. So the return is taken back first.
 */
async function cameBackSince(
  ctx: TenantFunctionContext,
  entry: History,
  records: readonly StoredRecord[],
): Promise<UndoProblem | null> {
  for (const record of records) {
    if (record.table !== "finishedGoodsPallets") continue;
    const fields = fieldsChanged(record);
    // The return itself, or a change of it.
    if (fields.includes("cameBackAt")) continue;
    if (record.was === "CHANGED" && !fields.some((key) => PIECES.has(key)))
      continue;
    const pallet = await ctx.tenantDb.get<Pallet>(record.table, record.id);
    const at = pallet?.cameBackAt;
    if (at === undefined || at < entry.at) continue;
    const later = await laterChange(
      ctx,
      { ...entry, at },
      [record.id],
      "CUSTOMER_RETURN",
    );
    if (later || at > entry.at)
      return { code: "CHANGED_SINCE", ...(later ? { later } : {}) };
  }
  return null;
}

/*
 * What was built on a change without touching its own records. Each answers
 * with the record that stands in the way, or null.
 */

/** A pallet as it is once these records are back as they were. */
async function palletAfter(
  ctx: TenantFunctionContext,
  records: readonly StoredRecord[],
  id: string,
) {
  const pallet = await ctx.tenantDb.get<Pallet>("finishedGoodsPallets", id);
  const own = records.find((one) => one.id === id && one.was === "CHANGED");
  return pallet && own
    ? ({ ...pallet, ...fieldsBefore(own) } as Pallet)
    : pallet;
}

/**
 * A pallet got a move since: going back would leave it in two places. Or it
 * left, or stands somewhere else: a place or a move would come back for a
 * pallet that is not there.
 */
async function movedOn(
  ctx: TenantFunctionContext,
  entry: History,
  records: readonly StoredRecord[],
) {
  const db = ctx.tenantDb;
  const own = new Set(records.map(({ id }) => id));
  const pallets = new Set<string>();
  /** Pallets that are not booked any more afterwards. */
  const freed = new Set<string>();
  for (const record of records)
    if (record.table === "finishedGoodsPallets") {
      if (placesPallet(record)) pallets.add(record.id);
      else if (
        fieldsChanged(record).includes("shipmentId") &&
        fieldsBefore(record).shipmentId === undefined
      )
        freed.add(record.id);
    } else if (record.table === "finishedGoodsPlacements") {
      const row = await db.get<Placement>(record.table, record.id);
      // One that went up or down in its stack, or only stands on another
      // pallet now, is still in that place.
      const left =
        row?.status === "RELEASED" && fieldsChanged(record).includes("slot");
      if (row && (placesPallet(record) || left)) pallets.add(row.palletId);
    } else if (record.table === "finishedGoodsMoves") {
      const row = await db.get<Move>(record.table, record.id);
      if (!row) continue;
      const { palletId, sourcePlacementId } = row;
      pallets.add(palletId);
      const { status } = { ...row, ...fieldsBefore(record) };
      if (
        record.was === "CHANGED" &&
        (status === "RESERVED" || status === "IN_TRANSIT") &&
        (await palletAfter(ctx, records, palletId))?.placementId !==
          sourcePlacementId
      )
        return palletId;
    }
  for (const id of pallets) {
    const move = await activeMove(ctx, id);
    if (move && !own.has(move._id)) return id;
    // Of one that the change wrote itself, the record says enough.
    if (own.has(id)) continue;
    const pallet = await db.get<Pallet>("finishedGoodsPallets", id);
    if (pallet?.retiredAt !== undefined || pallet?.transferId !== undefined)
      return id;
  }
  for (const id of freed) {
    const move = await activeMove(ctx, id);
    if (move && !own.has(move._id) && (await goesOut(ctx, entry, move)))
      return id;
  }
  return null;
}

/** Only goods that leave may stand in the waiting area. */
async function goesOut(
  ctx: TenantFunctionContext,
  { warehouseId }: History,
  { targetPlacementId }: Move,
) {
  const target = await openPlaces(ctx, warehouseId).openFor(
    await ctx.tenantDb.getX<Placement>(
      "finishedGoodsPlacements",
      targetPlacementId,
    ),
  );
  return target !== null && isStaging(target.place);
}

/**
 * A pallet that was taken off a shipment goes back onto it only while it
 * stands in that building and the shipment still waits for it: it has not
 * left, still asks for that much, and nobody booked another pallet instead.
 * And what a shipment asks for only goes back while nothing was booked for it
 * since.
 *
 * A truck of the loading page asks for nothing. Its pallets go back onto it while they are in its building, on a spot or not, and while the
 * truck is still being filled. What was put on it since does not matter.
 */
async function bookedOn(
  ctx: TenantFunctionContext,
  entry: History,
  records: readonly StoredRecord[],
) {
  const db = ctx.tenantDb;
  const changed = new Set(records.map(({ id }) => id));
  const { isFilled, load } = loadsAfter(ctx, records);
  const shipments = new Set<string>();
  const back = new Map<string, Coming[]>();
  for (const record of records)
    if (record.table === "stockShipments") {
      const fields = fieldsChanged(record);
      if (
        record.was === "CREATED" ||
        fields.includes("lines") ||
        fields.includes("status")
      )
        shipments.add(record.id);
    } else if (
      record.table === "stockShipmentPallets" &&
      record.was === "CHANGED"
    ) {
      const booking = await db.get<Booking>("stockShipmentPallets", record.id);
      if (!booking || booking.active) continue;
      const { shipmentId, palletId, buildingId } = booking;
      const pallet = await palletAfter(ctx, records, palletId);
      const placement = pallet?.placementId
        ? await db.get<Placement>("finishedGoodsPlacements", pallet.placementId)
        : null;
      // A plan needs it on its spot. A truck takes it from anywhere in the
      // building, also while a spot is only kept for it.
      const ready = pallet?.status === "STORED" || (await isFilled(shipmentId));
      if (
        !pallet ||
        !ready ||
        buildingWith({ pallet, placement }) !== buildingId
      )
        return palletId;
      shipments.add(shipmentId);
      back.set(shipmentId, [
        ...(back.get(shipmentId) ?? []),
        { booking, pallet },
      ]);
    }
  for (const id of shipments) {
    if (await isFilled(id)) {
      const coming = (back.get(id) ?? []).length;
      const on = (await activeBookings(ctx, id)).length;
      if (on + coming > MAX_PALLETS) return id;
      continue;
    }
    const after = await load(id);
    if (after && isTruck(after)) return id;
    // Of one that the change wrote itself, the record says enough.
    if (!changed.has(id)) {
      const shipment = await db.get<Shipment>("stockShipments", id);
      if (
        shipment?.status !== "PLANNED" ||
        !(await stillMisses(ctx, shipment, back.get(id) ?? []))
      )
        return id;
    }
    const { rows, truncated } = await db
      .byIndex<Booking>("stockShipmentPallets", "by_orgId_shipmentId_active", [
        { field: "shipmentId", value: id },
        { field: "active", value: true },
      ])
      .upTo(500);
    if (truncated || rows.some(({ createdAt }) => createdAt > entry.at))
      return id;
    if (await grewSince(ctx, records, id, rows, back.get(id) ?? [])) return id;
  }
  return null;
}

/**
 * A truck takes more pieces of a pallet than there would be on it again, or of
 * a job that shares it.
 */
async function takesMore(
  ctx: TenantFunctionContext,
  records: readonly StoredRecord[],
) {
  for (const record of records) {
    if (record.table !== "finishedGoodsPallets") continue;
    const fields = fieldsBefore(record);
    if (!("quantity" in fields || "jobs" in fields)) continue;
    const booking = await bookingOf(ctx, record.id);
    if (booking?.pieces === undefined) continue;
    const pallet = await palletAfter(ctx, records, record.id);
    if (pallet && booking.pieces > mostFor(booking, pallet)) return record.id;
  }
  return null;
}

/** The trucks these records are about, as they are afterwards. */
function loadsAfter(
  ctx: TenantFunctionContext,
  records: readonly StoredRecord[],
) {
  const load = async (id: string) => {
    const row = await ctx.tenantDb.get<Shipment>("stockShipments", id);
    const own = records.find((one) => one.id === id && one.was === "CHANGED");
    return row && own ? ({ ...row, ...fieldsBefore(own) } as Shipment) : row;
  };
  return {
    load,
    /**
     * Also one without a plan that is over, as nothing is on it now: it goes on
     * then. One with stops is only over when somebody cancelled it.
     */
    isFilled: async (id: string) => {
      const row = await load(id);
      return (
        row !== null &&
        isTruck(row) &&
        row.status !== "SENT" &&
        !(row.stops && row.status === "CANCELLED")
      );
    },
  };
}

/**
 * A booking can also get more pieces from what a shipment asks for since. Then
 * it cannot ask for less again.
 */
async function grewSince(
  ctx: TenantFunctionContext,
  records: readonly StoredRecord[],
  shipmentId: string,
  active: readonly Booking[],
  coming: readonly Coming[],
) {
  const own = records.find(({ id }) => id === shipmentId);
  const lines =
    own?.was === "CHANGED" &&
    (fieldsBefore(own).lines as Shipment["lines"] | undefined);
  if (!lines) return false;
  const booked = coming.map(({ booking, pallet }) =>
    countsAs(bookedNow(booking, pallet)),
  );
  for (const row of active) {
    const record = records.find(({ id }) => id === row._id);
    // One that the change made goes away with it.
    if (record?.was === "CREATED") continue;
    const booking = { ...row, ...(record ? fieldsBefore(record) : {}) };
    const pallet = await palletAfter(ctx, records, row.palletId);
    if (pallet && booking.active)
      booked.push(countsAs(bookedNow(booking, pallet)));
  }
  return asksForLess(lines, booked);
}

/** A booking that would come back, with its pallet as it is then. */
interface Coming {
  readonly booking: Booking;
  readonly pallet: Pallet;
}

/** Would these fit in what the shipment still asks for? */
async function stillMisses(
  ctx: TenantFunctionContext,
  { _id, lines }: Shipment,
  coming: readonly Coming[],
) {
  let short = shortOf(lines, (await bookingsOf(ctx, _id)).map(countsAs));
  for (const { booking, pallet } of coming) {
    // Somebody chose this one, whatever the lines ask for.
    if (booking.byHand) continue;
    const { productId, pieces } = countsAs(bookedNow(booking, pallet));
    const line = short.find((one) => one.productId === productId);
    if (!line || (line.unit === "PIECES" && pieces > line.quantity))
      return false;
    short = shortOf(short, [{ productId, pieces, byHand: false }]);
  }
  return true;
}

/**
 * A lot of many pallets gets its new date in parts. The date of the lot goes
 * back last, or the pallets of the other parts would keep the new one.
 */
async function datedOn(
  ctx: TenantFunctionContext,
  records: readonly StoredRecord[],
) {
  const own = new Set(records.map(({ id }) => id));
  for (const record of records) {
    if (
      record.table !== "stockLots" ||
      record.was === "CREATED" ||
      !fieldsChanged(record).includes("expiresOn")
    )
      continue;
    const lot = await ctx.tenantDb.get<Doc<"stockLots">>(
      "stockLots",
      record.id,
    );
    if (!lot) continue;
    const { items } = await palletsOfLot(ctx, lot);
    if (
      items.some(
        ({ pallet }) =>
          !own.has(pallet._id) && pallet.expiresOn === lot.expiresOn,
      )
    )
      return lot._id;
  }
  return null;
}
