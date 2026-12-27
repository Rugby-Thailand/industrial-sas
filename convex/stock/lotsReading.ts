/** What the pages about lots read. */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { IsoDate } from "../model/hr/calendar";
import { lotKey } from "../model/stock/receiving";
import { isExpired, roundPieces } from "../model/stock/shipping";
import { lotByCode } from "./lotsShared";
import { placeIdOf } from "./places";
import { livePallets, type LivePallet } from "./productsLevels";
import { buildingReader, labelReader } from "./productsShared";
import { rowOf } from "./shared";
import { maySeeCosts, peopleReader } from "./people";

type Lot = Doc<"stockLots">;

const MAX_ENTRIES = 100;

const lotView = async (
  lot: Lot,
  label: ReturnType<typeof labelReader>,
  costs: boolean,
) => ({
  id: lot._id,
  code: lot.code,
  product: await label(lot.productId),
  receivedOn: lot.receivedOn,
  expiresOn: lot.expiresOn ?? null,
  supplierName: lot.supplierName ?? null,
  supplierLot: lot.supplierLot ?? null,
  ...(costs ? { unitCost: lot.unitCost ?? null } : {}),
});

/** Of the product, to find those of the lot. */
const MAX_TO_SEARCH = 4_000;
/**
 * A change of a whole lot has to see all of it. Each pallet costs a read, and
 * Convex allows 4,096 of them, with those of the pallets that change.
 */
const MAX_OF_LOT = 2_000;
/** Pallets the page lists: each costs up to three reads. */
const MAX_LISTED = 1_000;

/** The live pallets of a lot, also the ones on the way. */
export async function palletsOfLot(
  ctx: TenantFunctionContext,
  lot: Pick<Lot, "_id" | "warehouseId" | "productId" | "code">,
  listed = MAX_OF_LOT,
): Promise<{ readonly items: LivePallet[]; readonly more: boolean }> {
  return livePallets(ctx, lot.warehouseId, lot.productId, {
    only: (pallet) =>
      pallet.lotId
        ? pallet.lotId === lot._id
        : lotKey(pallet.lot ?? "") === lotKey(lot.code),
    most: MAX_TO_SEARCH,
    listed,
  });
}

/** How the book calls a lot that is put on hold, and the end of that. */
export const LOT_HELD = "flows.lotHeld";
export const LOT_RELEASED = "flows.lotReleased";

/** Holds in one building since a truck left. */
const MAX_HOLDS = 500;

/**
 * The lots that were put on hold in a building since then, by their key, with
 * the reason. The hold of a lot is on each of its pallets, so for those that
 * were away only the book can tell.
 */
export async function lotsHeldSince(
  ctx: TenantFunctionContext,
  buildingId: Id<"storageBuildings">,
  at: number,
): Promise<ReadonlyMap<string, string>> {
  const { rows } = await ctx.tenantDb
    .byIndex<Doc<"stockHistory">>(
      "stockHistory",
      "by_orgId_buildingId_kind_at",
      [
        { field: "buildingId", value: buildingId },
        { field: "kind", value: "HOLD" },
      ],
      { field: "at", lower: { value: at, inclusive: true } },
    )
    .upTo(MAX_HOLDS);
  const held = new Map<string, string>();
  for (const { text, reason, undoneAt } of rows) {
    if (undoneAt !== undefined) continue;
    const lot = lotKey(String(text.values.lot ?? ""));
    if (text.key === LOT_HELD) held.set(lot, reason ?? "");
    else if (text.key === LOT_RELEASED) held.delete(lot);
  }
  return held;
}

export async function readLot(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly lotId?: Id<"stockLots"> | undefined;
    readonly code?: string | undefined;
  },
  today: IsoDate,
) {
  const { warehouseId } = args;
  const lot = args.lotId
    ? await rowOf<Lot>(ctx, "stockLots", warehouseId, args.lotId)
    : await lotByCode(ctx, warehouseId, args.code ?? "");
  if (!lot) return null;
  const building = buildingReader(ctx);
  const costs = await maySeeCosts(ctx);
  const { items, more } = await palletsOfLot(ctx, lot, MAX_LISTED);
  const pallets = await Promise.all(
    items.map(async ({ pallet, placement, buildingId }) => {
      const locationId = placement && (await placeIdOf(ctx, placement));
      const place =
        locationId &&
        (await ctx.tenantDb.get<Doc<"locations">>("locations", locationId));
      return {
        id: pallet._id,
        code: pallet.code,
        pieces: pallet.quantity,
        expiresOn: pallet.expiresOn ?? null,
        building: buildingId && (await building(buildingId)),
        onTheWay: pallet.transferId !== undefined,
        /** Reserved places have the pallet on the way to them. */
        stored: pallet.status === "STORED",
        locationId,
        place: place ? place.code : null,
        hold: pallet.holdReason ?? null,
        shipmentId: pallet.shipmentId ?? null,
      };
    }),
  );
  const left = roundPieces(pallets.reduce((sum, p) => sum + p.pieces, 0));
  return {
    ...(await lotView(lot, labelReader(ctx, warehouseId), costs)),
    expired: isExpired({ expires: lot.expiresOn }, today),
    pallets,
    left,
    /** There are more pallets than one answer can look through. */
    more,
    ...(costs
      ? {
          value:
            lot.unitCost === undefined
              ? null
              : Math.round(left * lot.unitCost * 100) / 100,
        }
      : {}),
    ...(await goneOf(ctx, lot)),
    by: await peopleReader(ctx)(lot.createdByUserId),
    /** What happened to it: `stockHistorySubjects.subject`. */
    subject: lot._id,
  };
}

/** Pieces that left stock, by kind of change, from the lot's history. */
async function goneOf(ctx: TenantFunctionContext, lot: Lot) {
  const db = ctx.tenantDb;
  const subjects = await db
    .byIndex<Doc<"stockHistorySubjects">>(
      "stockHistorySubjects",
      "by_orgId_subject_at",
      [{ field: "subject", value: lot._id }],
    )
    .take(MAX_ENTRIES, "desc");
  const gone = new Map<string, number>();
  for (const entry of await Promise.all(
    subjects.map(({ historyId }) =>
      db.get<Doc<"stockHistory">>("stockHistory", historyId),
    ),
  )) {
    if (!entry || entry.undoneAt !== undefined) continue;
    for (const line of entry.lines)
      if (
        lotKey(line.lot ?? "") === lotKey(lot.code) &&
        line.productId === lot.productId &&
        line.pieces < 0
      )
        gone.set(
          entry.kind,
          roundPieces((gone.get(entry.kind) ?? 0) - line.pieces),
        );
  }
  return {
    gone: [...gone].map(([kind, pieces]) => ({ kind, pieces })),
    /** There is more history than these sums went through. */
    goneMore: subjects.length === MAX_ENTRIES,
  };
}
