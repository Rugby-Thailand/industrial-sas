/** An approved count corrects the stock: what is missing and what was found. */
import type { Doc, Id } from "../_generated/dataModel";
import { created, stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  palletRetirementPatch,
  palletStatusPatch,
  unplacedStatus,
} from "../model/finishedGoods/palletLifecycle";
import { joinReasons } from "../model/stock/counting";
import { allAbove, freeSeats } from "../model/stock/fit";
import type { StockEvent } from "./command";
import type { Count, CountLine } from "./countsReads";
import { backInStock, buildingWith } from "./handlingPallets";
import {
  activeLinesIn,
  activeMove,
  placeIdOf,
  placeSettingsRow,
  type OpenPlace,
  type Places,
} from "./places";
import { seating, type Seating } from "./seating";
import { bookingOf, unbook } from "./shipmentsBooking";

type Pallet = Doc<"finishedGoodsPallets">;
type Placement = Doc<"finishedGoodsPlacements">;
type Differences = Pick<
  CountLine,
  "countId" | "locationId" | "missing" | "found" | "countedAt" | "order"
>;

/** The day a place was counted, for the list of places that are due. */
export async function markCounted(
  ctx: TenantFunctionContext,
  line: Pick<
    CountLine,
    "warehouseId" | "buildingId" | "locationId" | "countedByUserId"
  >,
  countedAt: number,
) {
  const row = await placeSettingsRow(ctx, line.locationId);
  const counted = {
    countedAt,
    countedByUserId: line.countedByUserId,
    ...stamp(ctx),
  };
  if (!row)
    await ctx.tenantDb.insert("stockPlaceSettings", {
      warehouseId: line.warehouseId,
      buildingId: line.buildingId,
      locationId: line.locationId,
      ...created(ctx),
      ...counted,
    });
  else if ((row.countedAt ?? 0) < countedAt)
    await ctx.tenantDb.patch("stockPlaceSettings", row._id, counted);
}

const standsIn = (open: OpenPlace, palletId: string) =>
  open.seats.find(
    (seat) => seat.state === "stored" && seat.pallet.id === palletId,
  );

/** What was counted in a building and still waits for its approval. */
export const countedLines = async (
  ctx: TenantFunctionContext,
  buildingId: string,
) =>
  (await activeLinesIn(ctx, buildingId)).filter(
    ({ status }) => status === "COUNTED",
  );

/** How many lines back the one that settled a place is looked for. */
const LAST_LINES = 10;

/** Did another count see this pallet on its place after this one? */
async function seenThereSince(
  ctx: TenantFunctionContext,
  counted: readonly CountLine[],
  line: Differences,
  locationId: Id<"locations">,
  palletId: Id<"finishedGoodsPallets">,
) {
  const settled = (await placeSettingsRow(ctx, locationId))?.countedAt;
  const ended =
    settled === undefined
      ? []
      : await ctx.tenantDb
          .byIndex<CountLine>("stockCountLines", "by_orgId_locationId_active", [
            { field: "locationId", value: locationId },
            { field: "active", value: false },
          ])
          .take(LAST_LINES, "desc");
  const [last] = [
    ...counted.filter((one) => one.locationId === locationId),
    ...ended.filter((one) => one.countedAt === settled),
  ]
    .filter((one) => one.countId !== line.countId)
    .sort((a, b) => (b.countedAt ?? 0) - (a.countedAt ?? 0));
  return (
    last !== undefined &&
    (last.countedAt ?? 0) > (line.countedAt ?? 0) &&
    last.expected.includes(palletId) &&
    !last.missing.includes(palletId)
  );
}

/**
 * What a counted place still says about today. A pallet that moved, left or
 * came after the count is not changed by its approval, and nothing is when
 * somebody counted the place again since. `counted` is what the building's
 * counts say that still wait: a pallet that is missing here may stand in
 * `seen`, where one of them found it.
 */
export async function differencesNow(
  ctx: TenantFunctionContext,
  places: Places,
  line: Differences,
  counted: readonly CountLine[],
  /** Of the same count, also what is corrected already. */
  own: readonly CountLine[],
) {
  const db = ctx.tenantDb;
  const countedAt = line.countedAt ?? 0;
  const seen = new Map<Id<"finishedGoodsPallets">, Id<"locations">>();
  const changed: Id<"finishedGoodsPallets">[] = [];
  const missing: Pallet[] = [];
  const found: Pallet[] = [];
  const open = await places.open(line.locationId);
  // The newer count may still wait for its approval.
  const settled = await placeSettingsRow(ctx, line.locationId);
  const elsewhere = counted.filter(
    (one) => one.locationId !== line.locationId && one.countId !== line.countId,
  );
  const again = [
    settled?.countedAt,
    ...counted.map((one) =>
      one.locationId === line.locationId ? one.countedAt : undefined,
    ),
  ];
  if (again.some((at) => at !== undefined && at > countedAt))
    return {
      open,
      missing,
      found,
      changed: [...line.missing, ...line.found],
      seen,
    };
  // Not `createdAt`: a place that is kept free keeps its row when the pallet
  // is put there. Older rows only know their last write, which an undo renews.
  const placedLater = (placement: Placement | null, than = countedAt) =>
    placement !== null &&
    (("seatedAt" in placement ? placement.seatedAt : undefined) ??
      placement.updatedAt) > than;

  for (const id of line.missing) {
    const seat = open && standsIn(open, id);
    const placement =
      seat && (await db.get<Placement>("finishedGoodsPlacements", seat.holdId));
    if (
      !seat ||
      !placement ||
      seat.move === "moving" ||
      placedLater(placement)
    ) {
      changed.push(id);
      continue;
    }
    const pallet = await db.getX<Pallet>("finishedGoodsPallets", id);
    // It is on the truck already, and leaves with its shipment.
    if (pallet.shipmentId && (await bookingOf(ctx, id))?.loadedAt) {
      changed.push(id);
      continue;
    }
    missing.push(pallet);
    const other = elsewhere.find(
      (one) =>
        one.found.includes(id) && !placedLater(placement, one.countedAt ?? 0),
    );
    if (other) seen.set(id, other.locationId);
  }
  for (const id of line.found) {
    const pallet = await db.getX<Pallet>("finishedGoodsPallets", id);
    const gone =
      (pallet.retiredAt !== undefined && pallet.retirementKind !== "MISSING") ||
      pallet.transferId !== undefined ||
      (await activeMove(ctx, id)) !== null;
    const placement =
      pallet.retiredAt === undefined && pallet.placementId
        ? await db.get<Placement>("finishedGoodsPlacements", pallet.placementId)
        : null;
    const building =
      pallet.retiredAt === undefined && buildingWith({ pallet, placement });
    const away = building && open && building !== open.zone.buildingId;
    // Also in another place of the same count: it stands in one of them.
    const foundLater = [...counted, ...own].some(
      (one) =>
        one.status === "COUNTED" &&
        one.locationId !== line.locationId &&
        one.found.includes(id) &&
        ((one.countedAt ?? 0) - countedAt || one.order - line.order) > 0,
    );
    if (gone || away || foundLater || placedLater(placement)) {
      changed.push(id);
      continue;
    }
    if (placement?.status === "STORED") {
      const from = await places.openFor(placement);
      const seat = from && standsIn(from, id);
      const placeId = await placeIdOf(ctx, placement);
      if (
        placeId === line.locationId ||
        (from && seat && allAbove(from, seat).length) ||
        (placeId && (await seenThereSince(ctx, counted, line, placeId, id)))
      ) {
        changed.push(id);
        continue;
      }
    }
    found.push(pallet);
  }
  return { open, missing, found, changed, seen };
}

/** Not in the building any more, as far as anybody knows. */
async function goMissing(
  ctx: TenantFunctionContext,
  seats: Seating,
  line: CountLine,
  pallets: readonly Pallet[],
) {
  await unbook(
    ctx,
    pallets.map(({ _id }) => _id),
    seats,
  );
  for (const pallet of pallets) {
    await seats.letGo(pallet);
    const now = Date.now();
    await ctx.tenantDb.patch("finishedGoodsPallets", pallet._id, {
      placementId: undefined,
      missingFromLocationId: line.locationId,
      waitingBuildingId: line.buildingId,
      ...palletStatusPatch(unplacedStatus(pallet), now, pallet),
      ...palletRetirementPatch("MISSING", now),
      ...stamp(ctx),
    });
  }
}

/** Stands on this place from now on. */
async function standHere(
  ctx: TenantFunctionContext,
  seats: Seating,
  open: OpenPlace,
  id: Id<"finishedGoodsPallets">,
) {
  const pallet = await ctx.tenantDb.getX<Pallet>("finishedGoodsPallets", id);
  const kept = open.seats.find(
    (seat) => seat.state === "reserved" && seat.pallet.id === id,
  );
  // Its place was kept free here, and somebody put it there.
  if (kept) {
    await seats.confirm([pallet]);
    open.seats = open.seats.map((seat) =>
      seat === kept ? { ...seat, state: "stored" as const } : seat,
    );
    return true;
  }
  if (!freeSeats(open).length) return false;
  await seats.store(
    [pallet.retiredAt === undefined ? pallet : await backInStock(ctx, pallet)],
    open,
  );
  await seats.settle();
  return true;
}

export interface Posted {
  readonly missing: number;
  readonly found: number;
  /** Changed after the count: left as they are. */
  readonly skipped: number;
  /** Found where there is no free position: they wait for another place. */
  readonly waiting: number;
}

/**
 * Corrects the stock of these counted places. A pallet that is missing in one
 * of them and was found in another one moves there and keeps its shipment. If
 * that other place comes in another part of the count, or in another count
 * that nobody approved yet, it waits.
 */
export async function postLines(
  ctx: TenantFunctionContext,
  count: Count,
  lines: readonly CountLine[],
  reasonOf: (line: CountLine) => string,
  /** Of the whole count, also what is corrected already. */
  all: readonly CountLine[],
): Promise<Posted> {
  const seats = seating(ctx, count.warehouseId);
  const counted = await countedLines(ctx, count.buildingId);
  const plans = [];
  for (const line of lines)
    plans.push({
      line,
      ...(await differencesNow(ctx, seats.places, line, counted, all)),
    });
  // Somebody saw it, also when it could not be put on that place by itself.
  const seen = new Map([
    ...plans.flatMap((plan) => [...plan.seen]),
    ...[...all]
      .sort((a, b) => (a.countedAt ?? 0) - (b.countedAt ?? 0))
      .flatMap((line) =>
        line.found.map((id) => [id, line.locationId] as const),
      ),
  ]);
  const handled = new Set(
    plans.flatMap((plan) => [
      ...plan.found.map(({ _id }) => _id),
      ...plan.changed,
    ]),
  );
  let missing = 0;
  const found = new Set<string>();
  // One pallet can be on the lists of several places.
  const waiting = new Set<string>();
  /** Found in a part that is still to come: that one says what became of it. */
  const later = new Set<string>(
    all
      .filter(
        (line) => line.active && !lines.some(({ _id }) => _id === line._id),
      )
      .flatMap((line) => line.found),
  );
  const skipped = new Set<string>();

  for (const plan of plans) {
    const gone = plan.missing.filter(({ _id }) => !seen.has(_id));
    const here = plan.missing.filter(({ _id }) => seen.has(_id));
    await goMissing(ctx, seats, plan.line, gone);
    await seats.unplace(here, count.buildingId);
    missing += gone.length;
    for (const { _id } of here)
      if (!handled.has(_id) && !later.has(_id)) waiting.add(_id);
  }
  await seats.settle();
  for (const plan of plans)
    for (const { _id } of plan.found)
      if (
        // A layout that came since may have taken the place away.
        plan.open?.active &&
        (await standHere(ctx, seats, plan.open, _id))
      )
        found.add(_id);
      else if (later.has(_id)) continue;
      else if (await waits(ctx, _id)) waiting.add(_id);
      else skipped.add(_id);
  for (const id of new Set(plans.flatMap(({ changed }) => changed))) {
    if (found.has(id) || waiting.has(id) || later.has(id)) continue;
    if (seen.has(id) && (await waits(ctx, id))) waiting.add(id);
    // It stands where the count found it, so there is nothing to look after.
    else if (!(await standsAt(ctx, id, seen.get(id)))) skipped.add(id);
  }

  for (const { line } of plans) {
    await ctx.tenantDb.patch("stockCountLines", line._id, {
      active: false,
      reason: reasonOf(line),
    });
    await markCounted(ctx, line, line.countedAt ?? Date.now());
  }
  return {
    missing,
    found: found.size,
    skipped: skipped.size,
    waiting: waiting.size,
  };
}

async function waits(
  ctx: TenantFunctionContext,
  id: Id<"finishedGoodsPallets">,
) {
  const { retiredAt, placementId } = await ctx.tenantDb.getX<Pallet>(
    "finishedGoodsPallets",
    id,
  );
  return retiredAt === undefined && !placementId;
}

async function standsAt(
  ctx: TenantFunctionContext,
  id: Id<"finishedGoodsPallets">,
  locationId: Id<"locations"> | undefined,
) {
  const { retiredAt, placementId } = await ctx.tenantDb.getX<Pallet>(
    "finishedGoodsPallets",
    id,
  );
  if (!locationId || retiredAt !== undefined || !placementId) return false;
  const placement = await ctx.tenantDb.get<Placement>(
    "finishedGoodsPlacements",
    placementId,
  );
  return (
    placement?.status === "STORED" &&
    (await placeIdOf(ctx, placement)) === locationId
  );
}

/** The entry in the book about counted places that were corrected. */
export function countedEvent(
  count: Count,
  key: "placeCorrected" | "approved" | "approvedOwn",
  lines: readonly { readonly reason: string }[],
  posted: Posted,
): StockEvent {
  const reason = joinReasons(lines.map((line) => line.reason));
  return {
    buildingId: count.buildingId,
    kind: "COUNTED",
    key: `counts.${key}`,
    values: {
      number: count.number,
      place: count.scope.name ?? "",
      places: lines.length,
      missing: posted.missing,
      found: posted.found,
    },
    ...(reason ? { reason } : {}),
  };
}
