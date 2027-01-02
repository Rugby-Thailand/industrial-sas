/**
 * Takes one change back, as long as nothing touched the same records since.
 * Records the change made are ended rather than removed, so their numbers and
 * labels stay known.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  TENANT_TABLE_NAMES,
  type TenantOwnedDocument,
  type TenantTableName,
} from "../lib/tenantDb";
import {
  palletRetirementPatch,
  palletStatusPatch,
  unplacedStatus,
} from "../model/finishedGoods/palletLifecycle";
import { seatProblem } from "../model/stock/assemble";
import { isStaging } from "../model/stock/fit";
import { lotKey } from "../model/stock/receiving";
import {
  fieldsBefore,
  fieldsChanged,
  untouchedSince,
  type Fields,
} from "../model/stock/undo";
import {
  addToDays,
  followBatches,
  inStock,
  refuseCountedPlaces,
  tellPlans,
} from "./command";
import { followCodes } from "./driverEnding";
import { followJobs, orderAsBefore, ordersOf } from "./followJobs";
import { buildingWith, lotDate } from "./handlingPallets";
import { lotsHeldSince } from "./lotsReading";
import { bringSheetsBack, madeTogether } from "./oldSheets";
import { arrivalsNotAsked } from "./ordersTold";
import {
  activeCountLines,
  isTooBig,
  keptStill,
  openPlaces,
  placeIdOf,
} from "./places";
import { isRecount } from "./palletJobs";
import { followPlans, isFollowed, plansAmong } from "./plansFollowing";
import { followRoad } from "./question";
import { recordWrites, changesOf } from "./recorder";
import { goneByTruck, openWhileFilled, unbook } from "./shipmentsBooking";
import { rollBack } from "./shared";

type History = Doc<"stockHistory">;
type Pallet = Doc<"finishedGoodsPallets">;
type Placement = Doc<"finishedGoodsPlacements">;
type Lot = Doc<"stockLots">;
type Booking = Doc<"stockShipmentPallets">;

export interface UndoProblem {
  readonly code:
    | "UNDONE_ALREADY"
    | "TOO_LONG_AGO"
    /** A plan followed its job. Undoing the change of the job undoes it too. */
    | "FOLLOWED"
    /** Something later touched the same thing. */
    | "CHANGED_SINCE"
    /** A customer's order decided it, or counts on it by now. */
    | "BY_ORDER"
    /** Of its truck somebody said what arrived. That is taken back first. */
    | "ARRIVAL_SAID"
    /** Of its truck somebody said that it was delivered. */
    | "DELIVERY_SAID"
    /** Pieces of it are on a truck, so it was a pallet after all. */
    | "PARTLY_LEFT"
    /** A cancelled block is released instead. */
    | "RELEASE_WITH_REASON";
  /** The later change, when it is in the book. */
  readonly later?: Pick<History, "_id" | "text" | "at" | "buildingId">;
}

export interface StoredRecord {
  readonly table: TenantTableName;
  readonly id: string;
  readonly was: "CREATED" | "CHANGED";
  readonly before: string;
  readonly digest: string;
}

export async function recordsOf(
  ctx: TenantFunctionContext,
  entry: History,
): Promise<readonly StoredRecord[] | null> {
  const row =
    entry.undoId &&
    (await ctx.tenantDb.get<Doc<"stockHistoryUndo">>(
      "stockHistoryUndo",
      entry.undoId,
    ));
  if (!row) return null;
  return row.records.filter((record): record is typeof record & StoredRecord =>
    TENANT_TABLE_NAMES.has(record.table as TenantTableName),
  );
}

/** The next change in the book about one of these things, of `kind` if given. */
export async function laterChange(
  ctx: TenantFunctionContext,
  entry: History,
  subjects: readonly string[],
  kind?: History["kind"],
) {
  for (const subject of subjects) {
    const rows = await ctx.tenantDb
      .byIndex<Doc<"stockHistorySubjects">>(
        "stockHistorySubjects",
        "by_orgId_subject_at",
        [{ field: "subject", value: subject }],
        { field: "at", lower: { value: entry.at, inclusive: true } },
      )
      .take(10);
    for (const { historyId } of rows) {
      if (historyId === entry._id) continue;
      const other = await ctx.tenantDb.get<History>("stockHistory", historyId);
      if (!other || other.undoneAt !== undefined) continue;
      if (other._creationTime < entry._creationTime) continue;
      if (kind && other.kind !== kind) continue;
      const { _id, text, at, buildingId } = other;
      return { _id, text, at, buildingId };
    }
  }
  return undefined;
}

/**
 * Pieces only go back in the building they were taken from: its numbers say
 * so, and somebody else received the rest by now.
 */
async function wentElsewhere(
  ctx: TenantFunctionContext,
  entry: History,
  record: StoredRecord,
  now: TenantOwnedDocument,
) {
  if (
    record.table !== "finishedGoodsPallets" ||
    record.was !== "CHANGED" ||
    !fieldsChanged(record).includes("quantity")
  )
    return false;
  const pallet = now as Pallet;
  const placement = pallet.placementId
    ? await ctx.tenantDb.get<Placement>(
        "finishedGoodsPlacements",
        pallet.placementId,
      )
    : null;
  const buildingId = buildingWith({ pallet, placement });
  return buildingId !== undefined && buildingId !== entry.buildingId;
}

/** A truck was at the customer, so it did leave. */
async function arrivedSince(
  ctx: TenantFunctionContext,
  entry: History,
  records: readonly StoredRecord[],
): Promise<UndoProblem | null> {
  for (const { table, was, id } of records) {
    if (table !== "stockDispatches" || was !== "CREATED") continue;
    const sent = await ctx.tenantDb.get<Doc<"stockDispatches">>(table, id);
    if (!sent?.arrival) {
      if (sent?.deliveredAt === undefined) continue;
      return { code: "DELIVERY_SAID" };
    }
    const later = await laterChange(ctx, entry, [id]);
    return { code: "ARRIVAL_SAID", ...(later ? { later } : {}) };
  }
  return null;
}

/** Why a change cannot be undone any more, or null when it can. */
export async function undoProblem(
  ctx: TenantFunctionContext,
  entry: History,
): Promise<UndoProblem | null> {
  if (entry.undoneAt !== undefined) return { code: "UNDONE_ALREADY" };
  const records = await recordsOf(ctx, entry);
  if (!records)
    return { code: isFollowed(entry) ? "FOLLOWED" : "TOO_LONG_AGO" };
  const arrived = await arrivedSince(ctx, entry, records);
  if (arrived) return arrived;
  for (const record of records) {
    const now = await ctx.tenantDb.get<TenantOwnedDocument>(
      record.table,
      record.id,
    );
    if (
      now &&
      untouchedSince(record, now as unknown as Fields) &&
      !(await wentElsewhere(ctx, entry, record, now))
    )
      continue;
    // A placement or a move belongs to a pallet, a pallet to a product.
    const palletId = (now as Partial<Placement> | null)?.palletId;
    const later = await laterChange(ctx, entry, [
      record.id,
      ...(palletId ? [palletId] : []),
    ]);
    return { code: "CHANGED_SINCE", ...(later ? { later } : {}) };
  }
  return null;
}

/** What ends a record that the change made. Null: it may stay. */
async function endCreated(ctx: TenantFunctionContext, record: StoredRecord) {
  const { tenantDb: db } = ctx;
  const { table, id } = record;
  switch (table) {
    case "finishedGoodsPallets": {
      const pallet = await db.getX<Pallet>("finishedGoodsPallets", id);
      const now = Date.now();
      return db.patch("finishedGoodsPallets", id, {
        placementId: undefined,
        waitingBuildingId: undefined,
        transferId: undefined,
        ...palletStatusPatch(unplacedStatus(pallet), now, pallet),
        ...palletRetirementPatch("UNDONE", now),
        ...stamp(ctx),
      });
    }
    case "finishedGoodsPlacements":
      return db.patch(table, id, { status: "RELEASED", ...stamp(ctx) });
    case "finishedGoodsMoves":
    case "stockShipments":
    case "stockTransfers":
    case "stockDeliveries":
    case "stockKeptApart":
    case "stockCounts":
    case "stockProblems":
      return db.patch(table, id, { status: "CANCELLED", ...stamp(ctx) });
    case "stockShipmentPallets":
    case "stockCountLines":
      return db.patch(table, id, { active: false });
    case "stockDispatches":
      // Nobody is asked what arrived of a truck that did not leave.
      return db.patch(table, id, { undoneAt: Date.now(), awaits: undefined });
    case "stockReceipts":
      return db.patch(table, id, { undoneAt: Date.now() });
    case "stockSettings": {
      // A row that goes is not among the recorded changes.
      const row = await db.getX<Doc<"stockSettings">>(table, id);
      if (row.flow?.arrive === "must") await arrivalsNotAsked(ctx);
      return db.delete(table, id);
    }
    case "stockPlaceSettings":
    case "stockProducts":
    case "stockMinimums":
    case "dashboardSettings":
      // Without a row the defaults or the plan apply again.
      return ctx.tenantDb.delete(table, id);
    // `endLots` looks whether other goods have it by now.
    case "stockLots":
      return undefined;
    default:
      throw new Error(`No way to undo a new record in ${table}`);
  }
}

/**
 * Writes the records back. Call it only when `undoProblem` found nothing. It
 * throws, and so rolls back, when a pallet would end up without its position.
 * What was made in one tap is taken back as one.
 */
export async function undoChange(ctx: TenantFunctionContext, entry: History) {
  for (const one of await madeTogether(ctx, entry)) await takeBack(ctx, one);
}

async function takeBack(ctx: TenantFunctionContext, entry: History) {
  const records = (await recordsOf(ctx, entry)) ?? [];
  const recorder = recordWrites(ctx.tenantDb);
  const recorded = { ...ctx, tenantDb: recorder.db };
  // The limits of a place are its own again, so its stacks have to fit them.
  const limited: Id<"locations">[] = [];
  for (const record of [...records].reverse()) {
    if (record.table === "stockPlaceSettings") {
      const row = await ctx.tenantDb.getX<Doc<"stockPlaceSettings">>(
        "stockPlaceSettings",
        record.id,
      );
      limited.push(row.locationId);
    }
    if (record.was === "CREATED") {
      // Settings rows really go, which only the plain database allows.
      const removes = record.table.endsWith("Settings");
      await endCreated(
        removes ||
          record.table === "stockProducts" ||
          record.table === "stockMinimums"
          ? ctx
          : recorded,
        record,
      );
      continue;
    }
    const now = await ctx.tenantDb.getX(record.table, record.id);
    const fields = fieldsBefore(record);
    await recorder.db.patch(record.table, record.id, {
      ...fields,
      ...("status" in fields && "statusChangedAt" in now
        ? { statusChangedAt: Date.now() }
        : {}),
      ...("updatedAt" in now ? stamp(ctx) : {}),
    });
  }
  const pallets = changesOf<Pallet>(recorder.changes(), "finishedGoodsPallets");
  for (const { before, after } of pallets)
    if (before?.retiredAt !== undefined && after.retiredAt === undefined)
      await recorder.db.patch("finishedGoodsPallets", after._id, {
        expiresOn: await lotDate(ctx, after),
      });
  const withLot = await holdWithLot(
    recorded,
    entry,
    pallets.flatMap(({ before, after }) =>
      !inStock(before) && inStock(after) ? [after] : [],
    ),
  );
  const bookings = changesOf<Booking>(
    recorder.changes(),
    "stockShipmentPallets",
  );
  for (const id of new Set(bookings.map(({ after }) => after.shipmentId)))
    await openWhileFilled(recorded, id);
  const changes = recorder.changes();
  await followBatches(ctx, changes);
  const orders = ordersOf(entry);
  for (const order of orders) await orderAsBefore(ctx, order);
  const turned = await followJobs(ctx, changes, {
    kind: entry.kind,
    undone: true,
    orders,
  });
  if (entry.fromSheets) await bringSheetsBack(ctx, entry.fromSheets, entry);
  const plans = await followPlans(ctx, entry.warehouseId, {
    jobIds: [...turned, ...(entry.fromSheets ? [entry.fromSheets] : [])],
    planIds: plansAmong(changes),
  });
  await followCodes(ctx, entry.warehouseId, changes, {
    plans: plans.length > 0,
    // Settings that go away are not among the changes.
    rules: records.some(({ table }) => table === "stockSettings"),
  });
  await followRoad(ctx, changes);
  // Its place counts on what stands there, as for `handling.correct`.
  if (isRecount(entry.text.key))
    await refuseCountedPlaces(ctx, await standingOn(ctx, pallets));
  const resized: Placement[] = [];
  for (const { before, after } of pallets)
    if (
      after.placementId &&
      SIDES.some((side) => before?.[side] !== after[side])
    )
      resized.push(
        await ctx.tenantDb.getX<Placement>(
          "finishedGoodsPlacements",
          after.placementId,
        ),
      );
  const written = changesOf<Placement>(changes, "finishedGoodsPlacements");
  await checkPlaces(ctx, entry, {
    limited,
    written: written.map(({ after }) => after),
    returned: new Map(
      written.flatMap(({ id, before, after }) =>
        before?.status === "RELEASED" && after.status !== "RELEASED"
          ? [[id, before.tooBig ?? false]]
          : [],
      ),
    ),
    resized,
    withLot,
    byTruck: await goneByTruck(ctx, changes),
  });
  await endLots(ctx, entry, records);
  await tellPlans(ctx, entry.warehouseId, plans);
  await addToDays(ctx, entry, -1);
  await ctx.tenantDb.patch("stockHistory", entry._id, {
    undoneAt: Date.now(),
    undoneByUserId: ctx.tenant.actor._id,
  });
}

/**
 * Goods of a lot that was put on hold while they were away come back on hold.
 * Returns them.
 */
async function holdWithLot(
  ctx: TenantFunctionContext,
  { buildingId, at }: History,
  pallets: readonly Pallet[],
): Promise<ReadonlySet<string>> {
  const ofLot = pallets.filter(
    ({ lot, holdReason }) => lot && holdReason === undefined,
  );
  if (!ofLot.length) return new Set();
  const lots = await lotsHeldSince(ctx, buildingId, at);
  const held = ofLot.flatMap(({ _id, lot }) => {
    const holdReason = lots.get(lotKey(lot!));
    return holdReason === undefined ? [] : [{ _id, holdReason }];
  });
  // As with any hold, a plan is short by them, and a truck stops for them.
  await unbook(
    ctx,
    held.map(({ _id }) => _id),
    undefined,
    { held: true },
  );
  for (const { _id, holdReason } of held)
    await ctx.tenantDb.patch("finishedGoodsPallets", _id, { holdReason });
  return new Set(held.map(({ _id }) => _id));
}

/** The places these pallets stand on by now. */
async function standingOn(
  ctx: TenantFunctionContext,
  pallets: readonly { readonly after: Pallet }[],
) {
  const places = new Map<Id<"locations">, boolean>();
  for (const { after } of pallets)
    if (after.status === "STORED" && after.placementId)
      places.set(
        await placeIdOf(
          ctx,
          await ctx.tenantDb.getX<Placement>(
            "finishedGoodsPlacements",
            after.placementId,
          ),
        ),
        true,
      );
  return places;
}

/** More pallets of one product since then: the lot stays. */
const MAX_SINCE = 300;

/**
 * A lot that the change made goes with it, so that somebody who typed the
 * wrong date can enter it again. It stays when other goods got it since.
 */
async function endLots(
  ctx: TenantFunctionContext,
  entry: History,
  records: readonly StoredRecord[],
) {
  const own = new Set(records.map(({ id }) => id));
  const made = new Map<string, Lot[]>();
  for (const { table, was, id } of records) {
    if (table !== "stockLots" || was !== "CREATED") continue;
    const lot = await ctx.tenantDb.getX<Lot>("stockLots", id);
    made.set(lot.productId, [...(made.get(lot.productId) ?? []), lot]);
  }
  for (const [productId, lots] of made) {
    // Whatever got the lot was written after the lot was made.
    const since = Math.min(...lots.map(({ createdAt }) => createdAt));
    const { rows, truncated } = await ctx.tenantDb
      .byIndex<Pallet>(
        "finishedGoodsPallets",
        "by_orgId_warehouseId_productId_updatedAt",
        [
          { field: "warehouseId", value: lots[0]!.warehouseId },
          { field: "productId", value: productId },
        ],
        { field: "updatedAt", lower: { value: since, inclusive: true } },
      )
      .upTo(MAX_SINCE);
    if (truncated) continue;
    const goods = rows.filter((p) => p.retirementKind !== "UNDONE");
    for (const { _id, codeKey } of lots) {
      const used = goods.some(({ _id: palletId, lotId, lot }) =>
        // The older pages only write the text. This change found its own
        // pallets with that text when there was no such record yet.
        lotId
          ? lotId === _id
          : !own.has(palletId) && lotKey(lot ?? "") === codeKey,
      );
      if (!used && !(await laterChange(ctx, entry, [_id])))
        await ctx.tenantDb.delete("stockLots", _id);
    }
  }
}

const SIDES = ["widthMm", "lengthMm", "heightMm"] as const;

async function checkPlaces(
  ctx: TenantFunctionContext,
  { warehouseId, _creationTime: since }: History,
  {
    limited,
    written,
    returned,
    resized,
    withLot,
    byTruck,
  }: {
    /** Places whose limits are as before again. */
    readonly limited: readonly Id<"locations">[];
    readonly written: readonly Placement[];
    /** The placements that count again. True: it was too big there before. */
    readonly returned: ReadonlyMap<string, boolean>;
    /** Their pallets have another size again, on the same position. */
    readonly resized: readonly Placement[];
    /** Pallets that are on hold with their lot now, so nothing books them. */
    readonly withLot: ReadonlySet<string>;
    /** Pallets that are on a truck again. Their spots only know of them. */
    readonly byTruck: ReadonlySet<string>;
  },
) {
  const places = openPlaces(ctx, warehouseId, {
    direct: true,
    moves: false,
  });
  const ids = new Set(limited);
  const held = new Set<Id<"locations">>();
  const left = new Set<Id<"locations">>();
  const changed = new Set<string>(written.map(({ _id }) => _id));
  const sized = new Set<string>(resized.map(({ _id }) => _id));
  for (const placement of [...written, ...resized]) {
    const id = await placeIdOf(ctx, placement);
    ids.add(id);
    if (placement.status !== "RELEASED") held.add(id);
    if (byTruck.has(placement.palletId)) left.add(id);
  }
  /** It got this place because of the limits or the size taken back now. */
  const cameSince = async (holdId: string) =>
    (await ctx.tenantDb.getX<Placement>("finishedGoodsPlacements", holdId))
      ._creationTime > since;
  for (const id of ids) {
    const open = await places.open(id);
    if (!open) continue;
    // Its place was taken out of the layout since.
    if (held.has(id) && !open.active)
      rollBack("PLACE_NOT_IN_USE", { place: open.place.code });
    if (!left.has(id) && (await activeCountLines(ctx, id)).some(keptStill))
      rollBack("PLACE_BEING_COUNTED", { place: open.place.code });
    const place = open.place.code;
    const problem = seatProblem(open, changed);
    if (problem) rollBack(`UNDO_${problem.code}`, { place });
    for (const { holdId, pallet } of open.seats) {
      const wasTooBig = returned.get(holdId);
      const back = wasTooBig !== undefined;
      // It was unbooked since, and only goods that leave may go there.
      if (
        back &&
        isStaging(open.place) &&
        !pallet.shipmentId &&
        !pallet.fetched &&
        !withLot.has(pallet.id)
      )
        rollBack("PLACE_FOR_BOOKED", { place });
      if (!back && !limited.includes(id) && !sized.has(holdId)) continue;
      if (
        isTooBig(open, pallet) &&
        (back ? !wasTooBig : await cameSince(holdId))
      )
        rollBack("UNDO_NO_LONGER_FITS", { place });
    }
  }
}
