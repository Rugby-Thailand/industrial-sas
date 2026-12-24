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
import { palletReturnPatch } from "./countsFound";
import type { Count, CountLine } from "./countsReads";
import {
  activeMove,
  placeIdOf,
  placeSettingsRow,
  type OpenPlace,
  type Places,
} from "./places";
import { seating, type Seating } from "./seating";

type Pallet = Doc<"finishedGoodsPallets">;
type Placement = Doc<"finishedGoodsPlacements">;
type Differences = Pick<
  CountLine,
  "locationId" | "missing" | "found" | "countedAt"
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

/**
 * Takes pallets off their shipments before the count writes them.
 * `shipmentsBooking.ts` has the full version, which also corrects what the
 * shipment asks for; use that one as soon as it is on this branch.
 */
async function unbook(
  ctx: TenantFunctionContext,
  palletIds: readonly Id<"finishedGoodsPallets">[],
) {
  for (const palletId of palletIds) {
    const row = await ctx.tenantDb
      .byIndex<Doc<"stockShipmentPallets">>(
        "stockShipmentPallets",
        "by_orgId_palletId_active",
        [
          { field: "palletId", value: palletId },
          { field: "active", value: true },
        ],
      )
      .first();
    if (!row) continue;
    await ctx.tenantDb.patch("stockShipmentPallets", row._id, {
      active: false,
    });
    await ctx.tenantDb.patch("finishedGoodsPallets", palletId, {
      shipmentId: undefined,
      ...stamp(ctx),
    });
  }
}

const standsIn = (open: OpenPlace, palletId: string) =>
  open.seats.find(
    (seat) => seat.state === "stored" && seat.pallet.id === palletId,
  );

/**
 * What a counted place still says about today. A pallet that moved, left or
 * came after the count is not changed by its approval.
 */
export async function differencesNow(
  ctx: TenantFunctionContext,
  places: Places,
  line: Differences,
) {
  const db = ctx.tenantDb;
  const countedAt = line.countedAt ?? 0;
  const changed: Id<"finishedGoodsPallets">[] = [];
  const missing: Pallet[] = [];
  const found: Pallet[] = [];
  const open = await places.open(line.locationId);
  const placedLater = (placement: Placement | null) =>
    placement !== null && placement.createdAt > countedAt;

  for (const id of line.missing) {
    const seat = open && standsIn(open, id);
    const later =
      !seat ||
      seat.move === "moving" ||
      placedLater(
        await db.get<Placement>("finishedGoodsPlacements", seat.holdId),
      );
    if (later) changed.push(id);
    else missing.push(await db.getX<Pallet>("finishedGoodsPallets", id));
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
    if (gone || placedLater(placement)) {
      changed.push(id);
      continue;
    }
    if (placement?.status === "STORED") {
      const from = await places.openFor(placement);
      const seat = from && standsIn(from, id);
      if (
        (await placeIdOf(ctx, placement)) === line.locationId ||
        (from && seat && allAbove(from, seat).length)
      ) {
        changed.push(id);
        continue;
      }
    }
    found.push(pallet);
  }
  return { open, missing, found, changed };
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
  const db = ctx.tenantDb;
  const pallet = await db.getX<Pallet>("finishedGoodsPallets", id);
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
  if (pallet.retiredAt !== undefined)
    await db.patch("finishedGoodsPallets", id, {
      missingFromLocationId: undefined,
      ...palletStatusPatch(unplacedStatus(pallet), Date.now(), pallet),
      ...palletReturnPatch(),
      ...stamp(ctx),
    });
  await seats.store([await db.getX<Pallet>("finishedGoodsPallets", id)], open);
  await seats.settle();
  return true;
}

export interface Posted {
  readonly missing: number;
  readonly found: number;
  /** Changed after the count, or without a free position: left as they are. */
  readonly skipped: number;
}

/**
 * Corrects the stock of these counted places. A pallet that is missing in one
 * of them and was found in another one moves there and keeps its shipment.
 */
export async function postLines(
  ctx: TenantFunctionContext,
  count: Count,
  lines: readonly CountLine[],
  reasonOf: (line: CountLine) => string,
): Promise<Posted> {
  const seats = seating(ctx, count.warehouseId);
  const plans = [];
  for (const line of lines)
    plans.push({
      line,
      ...(await differencesNow(ctx, seats.places, line)),
    });
  const seen = new Set(
    plans.flatMap(({ found }) => found.map(({ _id }) => _id)),
  );
  let missing = 0;
  let found = 0;
  let skipped = plans.reduce((sum, { changed }) => sum + changed.length, 0);

  for (const plan of plans) {
    const gone = plan.missing.filter(({ _id }) => !seen.has(_id));
    await goMissing(ctx, seats, plan.line, gone);
    await seats.unplace(
      plan.missing.filter(({ _id }) => seen.has(_id)),
      count.buildingId,
    );
    missing += gone.length;
  }
  await seats.settle();
  for (const plan of plans)
    for (const { _id } of plan.found)
      if (plan.open && (await standHere(ctx, seats, plan.open, _id))) found++;
      else skipped++;

  for (const { line } of plans) {
    await ctx.tenantDb.patch("stockCountLines", line._id, {
      active: false,
      reason: reasonOf(line),
    });
    await markCounted(ctx, line, line.countedAt ?? Date.now());
  }
  return { missing, found, skipped };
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
